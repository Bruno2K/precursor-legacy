'use strict';
const { createHash } = require('node:crypto');
const { query, transaction } = require('../../platform/database');
const { fail } = require('../../platform/errors');
const { allowsAccess, requireLegacyAccess } = require('./decision');
const { actions, roles } = require('./profile-catalog');

const referenceId = 'recepcao';
const operationId = 'local-deployment';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fields =
  'id,name,base_role AS baseRole,grants,revision,source_id AS sourceId,source_revision AS sourceRevision';

function manager(actor) {
  requireLegacyAccess(actor, 'profiles.drafts', 'A gestão de perfis exige acesso de gestor.');
}

async function lockManager(conn, actor) {
  // The same account and session rows are changed by role updates and revocation.
  const [current] = await query(
    conn,
    `SELECT u.id,u.perfil FROM tab_usuarios u JOIN app_sessions s ON s.user_id=u.id
     WHERE u.id=? AND s.token_hash=? AND s.expires_at>UTC_TIMESTAMP() AND u.status=1
       AND LOWER(u.bloqueado)<>'sim' FOR UPDATE`,
    [actor.id, actor.token_hash],
  );
  if (!current) throw fail('UNAUTHENTICATED', 'Entre novamente para continuar.');
  manager(current);
}

function draftId(value) {
  if (typeof value !== 'string' || !uuid.test(value))
    throw fail('VALIDATION', 'Rascunho inválido.');
  return value;
}

function nameOf(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 100 || /[\x00-\x1f\x7f]/.test(name))
    throw fail('VALIDATION', 'Informe um nome de até 100 caracteres.');
  return name;
}

async function eligibleTeams(conn, lock = false) {
  return query(
    conn,
    'SELECT id,name FROM app_teams WHERE retired_at IS NULL AND receives_conversations=1 ORDER BY name,id' +
      (lock ? ' FOR UPDATE' : ''),
  );
}

function reference(teams) {
  return {
    id: referenceId,
    name: 'Recepção',
    baseRole: 3,
    revision: 1,
    status: 'reference',
    grants: actions(3)
      .filter(({ id }) => id !== 'journey.correct')
      .flatMap(({ id, scope }) =>
        scope === 'team'
          ? teams.length
            ? [{ action: id, scope, teamIds: teams.map((team) => team.id) }]
            : []
          : [{ action: id, scope }],
      ),
  };
}

function record({ id, name, baseRole, grants, revision, sourceId, sourceRevision }) {
  return {
    id,
    name,
    baseRole,
    grants: JSON.parse(grants),
    revision,
    sourceId,
    sourceRevision,
    status: 'draft',
  };
}

async function find(conn, id, lock = false) {
  const [row] = await query(
    conn,
    'SELECT ' + fields + ' FROM app_access_profile_drafts WHERE id=?' + (lock ? ' FOR UPDATE' : ''),
    [draftId(id)],
  );
  if (!row) throw fail('NOT_FOUND', 'Rascunho não encontrado.');
  return record(row);
}

function checkRevision(current, revision) {
  if (!Number.isSafeInteger(revision) || revision < 1)
    throw fail('VALIDATION', 'Revisão inválida.');
  if (current.revision !== revision) {
    const error = fail(
      'CONFLICT',
      'Outra aba salvou uma versão mais recente. Compare antes de gravar.',
    );
    error.current = current;
    throw error;
  }
}

function proposal(input, teams, fixedRole) {
  const name = nameOf(input?.name);
  const baseRole = input?.baseRole;
  if (!roles.some(({ id }) => id === baseRole) || (fixedRole && baseRole !== fixedRole))
    throw fail('FORBIDDEN', 'O perfil-base não é compatível com este rascunho.');
  const catalog = new Map(actions(baseRole).map((action) => [action.id, action]));
  if (!Array.isArray(input.grants) || input.grants.length > catalog.size)
    throw fail('VALIDATION', 'Confira as permissões escolhidas.');
  const teamsById = new Map(teams.map((team) => [team.id, team.name]));
  const selected = new Map();
  for (const grant of input.grants) {
    const action = catalog.get(grant?.action);
    if (!action || grant.scope !== action.scope)
      throw fail('FORBIDDEN', 'A ação ou o escopo não está disponível para este perfil.');
    if (selected.has(grant.action))
      throw fail('VALIDATION', 'Selecione cada ação somente uma vez.');
    const teamIds = grant.teamIds;
    if (grant.scope === 'team') {
      if (!Array.isArray(teamIds) || !teamIds.length || new Set(teamIds).size !== teamIds.length)
        throw issue(
          action.id,
          'Escolha pelo menos uma equipe para ' + action.label.toLowerCase() + '.',
        );
      if (teamIds.some((id) => !teamsById.has(id)))
        throw fail('FORBIDDEN', 'Uma equipe do escopo está indisponível para este modelo.');
    } else if (teamIds !== undefined) {
      throw fail('FORBIDDEN', 'Esta ação não recebe escopo de equipe.');
    }
    selected.set(grant.action, {
      action: grant.action,
      scope: grant.scope,
      ...(teamIds && { teamIds: [...teamIds].sort() }),
    });
  }
  for (const { id, label, requires } of catalog.values()) {
    const grant = selected.get(id);
    if (!grant || !requires) continue;
    const prerequisite = selected.get(requires);
    const missing =
      grant.teamIds?.filter((teamId) => !prerequisite?.teamIds?.includes(teamId)) ?? [];
    if (!prerequisite || missing.length)
      throw issue(
        id,
        label +
          ' depende de ' +
          catalog.get(requires).label.toLowerCase() +
          (missing.length
            ? ' em ' + missing.map((teamId) => teamsById.get(teamId)).join(', ')
            : '') +
          '.',
        requires,
      );
  }
  return {
    name,
    baseRole,
    grants: [...catalog.keys()].filter((id) => selected.has(id)).map((id) => selected.get(id)),
  };
}

function issue(action, message, requires) {
  const error = fail('VALIDATION', message);
  error.issue = { action, ...(requires && { requires }) };
  return error;
}

async function overview(db, actor) {
  manager(actor);
  return transaction(
    db,
    async (conn) => {
      const teams = await eligibleTeams(conn);
      const drafts = (
        await query(conn, 'SELECT ' + fields + ' FROM app_access_profile_drafts ORDER BY name,id')
      ).map(record);
      return {
        roles: roles.map((role) => ({ ...role, actions: actions(role.id) })),
        teams,
        models: [reference(teams), ...drafts],
      };
    },
    { repeatableRead: true },
  );
}

async function create(db, actor, input, sourceId) {
  manager(actor);
  const id = draftId(input?.id);
  const signature = createHash('sha256')
    .update(
      JSON.stringify([
        actor.id,
        sourceId ?? null,
        input.sourceRevision ?? null,
        input.name,
        input.baseRole,
        input.grants,
      ]),
    )
    .digest('hex');
  const replay = (row) => {
    if (row.creation_hash !== signature) {
      const error = fail('CONFLICT', 'Este pedido já criou um rascunho. Compare a versão salva.');
      error.current = record(row);
      throw error;
    }
    return record(row);
  };
  return transaction(db, async (conn) => {
    await lockManager(conn, actor);
    const [existing] = await query(
      conn,
      'SELECT ' + fields + ',creation_hash FROM app_access_profile_drafts WHERE id=?',
      [id],
    );
    if (existing) return replay(existing);
    const teams = await eligibleTeams(conn, true);
    const source =
      sourceId === referenceId
        ? reference(teams)
        : sourceId
          ? await find(conn, sourceId, true)
          : null;
    if (source) checkRevision(source, input.sourceRevision);
    const value = proposal(
      source ? { ...source, name: input.name, grants: input.grants ?? source.grants } : input,
      teams,
    );
    try {
      await query(
        conn,
        'INSERT INTO app_access_profile_drafts (id,name,base_role,grants,source_id,source_revision,creation_hash,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,?)',
        [
          id,
          value.name,
          value.baseRole,
          JSON.stringify(value.grants),
          source?.id ?? null,
          source?.revision ?? null,
          signature,
          actor.id,
          actor.id,
        ],
      );
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      const [current] = await query(
        conn,
        'SELECT ' + fields + ',creation_hash FROM app_access_profile_drafts WHERE id=? FOR UPDATE',
        [id],
      );
      return replay(current);
    }
    return find(conn, id);
  });
}

async function save(db, actor, id, input) {
  manager(actor);
  return transaction(db, async (conn) => {
    await lockManager(conn, actor);
    const teams = await eligibleTeams(conn, true);
    const current = await find(conn, id, true);
    checkRevision(current, input?.revision);
    const value = proposal(input, teams, current.baseRole);
    await query(
      conn,
      'UPDATE app_access_profile_drafts SET name=?,grants=?,revision=revision+1,updated_by=?,updated_at=UTC_TIMESTAMP(3) WHERE id=?',
      [value.name, JSON.stringify(value.grants), actor.id, current.id],
    );
    return find(conn, id);
  });
}

async function preview(db, actor, input, id) {
  manager(actor);
  return transaction(
    db,
    async (conn) => {
      const teams = await eligibleTeams(conn);
      const current = id ? await find(conn, id) : null;
      if (current) checkRevision(current, input?.revision);
      const value = proposal(input, teams, current?.baseRole);
      const users = await query(
        conn,
        "SELECT id,perfil,userLock,work_absent FROM tab_usuarios WHERE perfil=? AND status=1 AND LOWER(bloqueado)<>'sim'",
        [value.baseRole],
      );
      const memberships = await query(
        conn,
        "SELECT m.user_id,m.team_id FROM app_team_members m JOIN tab_usuarios u ON u.id=m.user_id WHERE u.perfil=? AND u.status=1 AND LOWER(u.bloqueado)<>'sim'",
        [value.baseRole],
      );
      return project(value, teams, users, memberships);
    },
    { repeatableRead: true },
  );
}

function project(value, teams, users, memberships) {
  const byTeam = new Map(teams.map(({ id }) => [id, new Set()]));
  for (const { user_id, team_id } of memberships) byTeam.get(team_id)?.add(user_id);
  const model = { operationId, grants: value.grants };
  const changes = [];
  const affected = new Set();
  const gains = new Set();
  const losses = new Set();
  for (const { id, scope, label, module } of actions(value.baseRole)) {
    for (const team of scope === 'team' ? teams : [null]) {
      let gained = 0;
      let lost = 0;
      for (const user of users) {
        const subject = { id: user.id, perfil: user.perfil, operationId };
        const resource = {
          operationId,
          ownerId: user.id,
          ...(team && {
            teamId: team.id,
            member: byTeam.get(team.id).has(user.id),
            acceptsConversations: true,
          }),
        };
        if (team && !resource.member) continue;
        if (id === 'work.claim' && (!Number(user.userLock) || user.work_absent)) continue;
        const before = allowsAccess(subject, id);
        const after = allowsAccess(subject, id, { model, resource });
        if (before === after) continue;
        affected.add(user.id);
        if (after) {
          gained++;
          gains.add(user.id);
        } else {
          lost++;
          losses.add(user.id);
        }
      }
      if (gained || lost) changes.push({ action: id, label, module, scope, team, gained, lost });
    }
  }
  return {
    accounts: users.length,
    affected: affected.size,
    gained: gains.size,
    lost: losses.size,
    changes,
  };
}

module.exports = { overview, create, save, preview, validateDraft: proposal };
