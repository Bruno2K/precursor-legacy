'use strict';
const { query, transaction } = require('../../platform/database');
const { fail } = require('../../platform/errors');
const { allowsAccess, modelScope } = require('./decision');
const { prerequisite } = require('./profile-catalog');

const operationId = 'local-deployment';
const selectSubjects = `SELECT s.user_id AS id,s.profile_id AS profileId,s.profile_revision AS revision,
  s.delegations,s.denials,s.label,r.base_role AS modelRole,r.grants
  FROM app_access_subjects s LEFT JOIN app_access_profile_revisions r
  ON r.profile_id=s.profile_id AND r.revision=s.profile_revision`;

function subject(row) {
  return {
    ...row,
    grants: row.grants === null ? null : JSON.parse(row.grants),
    delegations: JSON.parse(row.delegations),
    denials: JSON.parse(row.denials),
  };
}

async function subjects(db, ids) {
  if (ids && !ids.length) return new Map();
  const rows = await query(
    db,
    selectSubjects + (ids ? ' WHERE s.user_id IN (?)' : '') + ' ORDER BY s.user_id',
    ids ? [ids] : [],
  );
  return new Map(rows.map((row) => [row.id, subject(row)]));
}

async function getEffective(db, id) {
  return (await subjects(db, [id])).get(id);
}

function permits(actor, action, state, resource = {}) {
  if (!allowsAccess(actor, action)) return false;
  const scope = modelScope(actor.perfil, action);
  if (!state || !scope) return true;
  const required = prerequisite(action);
  if (required && !permits(actor, required, state, resource)) return false;
  const teamId = scope === 'team' ? (resource.teamId ?? null) : null;
  if (state.denials.some((entry) => entry.action === action && entry.teamId === teamId))
    return false;
  if (
    scope === 'team' &&
    teamId &&
    resource.member &&
    resource.acceptsConversations &&
    action === 'work.queue' &&
    state.delegations.includes(teamId)
  )
    return true;
  if (!state.profileId) return true;
  if (!state.grants || Number(state.modelRole) !== Number(actor.perfil)) return false;
  return allowsAccess({ ...actor, operationId }, action, {
    model: { operationId, grants: state.grants },
    resource: { operationId, ...resource },
  });
}

function requireEffective(actor, action, state, resource, message) {
  if (!permits(actor, action, state, resource)) throw fail('FORBIDDEN', message);
}

async function checkEffective(db, actor, action, resource, message) {
  return requireEffective(actor, action, await getEffective(db, actor.id), resource, message);
}

async function policyRevision(db, lock = false) {
  const [state] = await query(
    db,
    'SELECT revision FROM app_access_policy_state WHERE singleton=1' + (lock ? ' FOR UPDATE' : ''),
  );
  return state.revision;
}

function atPolicyRevision(db, expected, emit) {
  return transaction(db, async (conn) => {
    if (expected !== (await policyRevision(conn, true)))
      throw fail('CONFLICT', 'O acesso mudou. Atualize a visualização.');
    emit();
  });
}

module.exports = {
  subjects,
  getEffective,
  permits,
  requireEffective,
  checkEffective,
  policyRevision,
  atPolicyRevision,
};
