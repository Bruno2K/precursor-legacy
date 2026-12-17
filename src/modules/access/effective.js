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

function delegatedTeams(actor, state) {
  const entries = state?.delegations ?? [];
  if (Number(actor.perfil) === 3) return entries.filter((entry) => typeof entry === 'string');
  if (Number(actor.perfil) !== 4 || !actor.professional_id) return [];
  return entries
    .filter((entry) => entry?.professionalId === actor.professional_id)
    .map(({ teamId }) => teamId);
}

function delegationFor(actor, teamIds) {
  return Number(actor.perfil) === 4
    ? teamIds.map((teamId) => ({ teamId, professionalId: actor.professional_id }))
    : teamIds;
}

function clearDelegation(conn, userId) {
  return query(conn, "UPDATE app_access_subjects SET delegations='[]' WHERE user_id=?", [userId]);
}

function permits(actor, action, state, resource = {}) {
  const role = Number(actor?.perfil);
  const delegated =
    actor?.id &&
    (role === 3 || role === 4) &&
    action === 'work.queue' &&
    resource.teamId &&
    resource.member === true &&
    resource.acceptsConversations === true &&
    delegatedTeams(actor, state).includes(resource.teamId);
  const explicitCorrection =
    action === 'journey.correct' &&
    !!state?.profileId &&
    modelScope(actor?.perfil, action) === 'team';
  if (!allowsAccess(actor, action) && !delegated && !explicitCorrection) return false;
  const scope = delegated ? 'team' : modelScope(actor.perfil, action);
  if (!state || !scope) return true;
  const required = prerequisite(action);
  if (required && !permits(actor, required, state, resource)) return false;
  const teamId = scope === 'team' ? (resource.teamId ?? null) : null;
  if (state.denials.some((entry) => entry.action === action && entry.teamId === teamId))
    return false;
  if (delegated) return true;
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
  delegatedTeams,
  delegationFor,
  clearDelegation,
  getEffective,
  permits,
  requireEffective,
  checkEffective,
  policyRevision,
  atPolicyRevision,
};
