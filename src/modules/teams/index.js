'use strict';
const { randomUUID } = require('node:crypto');
const { query, transaction } = require('../../platform/database');
const { requireLegacyAccess, checkEffective, policyRevision } = require('../access');
const { fail } = require('../../platform/security');
const { inventory, saveMapping } = require('./journey-mappings');
const { preview, retire, recoverRevoked, auditWork } = require('./retirement');

const capability = Object.freeze({
  conversation: 'receives_conversations',
  request: 'receives_requests',
});
const idPattern = /^[\w-]{1,36}$/;
const teamFields =
  'id,name,receives_conversations AS conversations,receives_requests AS requests,revision,retired_at AS retiredAt';

const managerRequired = 'A edição de equipes exige acesso de gestor.';

function destinationField(kind) {
  if (!Object.hasOwn(capability, kind)) throw fail('VALIDATION', 'Escolha o tipo de destino.');
  return capability[kind];
}

function listDestinations(conn, kind) {
  return query(
    conn,
    'SELECT id,name FROM app_teams WHERE ' + destinationField(kind) + '=1 ORDER BY name,id',
  );
}

// Use this with the caller's write transaction. Coverage and ownership are separate checks.
async function requireDestination(conn, kind, id) {
  const field = destinationField(kind);
  if (typeof id !== 'string' || !idPattern.test(id))
    throw fail('VALIDATION', 'Selecione uma equipe de destino.');
  const [team] = await query(
    conn,
    'SELECT id,name,' + field + ' AS eligible FROM app_teams WHERE id=? FOR UPDATE',
    [id],
  );
  if (!team?.eligible)
    throw fail('CONFLICT', 'A equipe selecionada não pode receber esse tipo de trabalho.');
  return { id: team.id, name: team.name };
}

async function overview(db, actor) {
  requireLegacyAccess(actor, 'teams.read', managerRequired);
  await checkEffective(db, actor, 'teams.read', {}, managerRequired);
  return transaction(
    db,
    async (conn) => {
      const teams = await query(conn, 'SELECT ' + teamFields + ' FROM app_teams ORDER BY name,id');
      const members = await query(
        conn,
        `SELECT m.team_id,u.id,u.nome AS name,u.usuario AS login,u.status=1 AS active
         FROM app_team_members m JOIN tab_usuarios u ON u.id=m.user_id ORDER BY u.nome,u.id`,
      );
      const people = await query(
        conn,
        'SELECT id,nome AS name,usuario AS login FROM tab_usuarios WHERE status=1 ORDER BY nome,id',
      );
      const byTeam = new Map(teams.map((team) => [team.id, []]));
      for (const { team_id, ...member } of members) byTeam.get(team_id).push(member);
      return {
        teams: teams.map((team) => ({ ...team, members: byTeam.get(team.id) })),
        people,
        journeys: await inventory(conn),
      };
    },
    { repeatableRead: true },
  );
}

function teamInput(input, editing) {
  const allowed = [
    'name',
    'conversations',
    'requests',
    'members',
    ...(editing ? ['revision'] : []),
  ];
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (
    !input ||
    Object.keys(input).some((key) => !allowed.includes(key)) ||
    !name ||
    name.length > 100 ||
    /[\u0000-\u001f]/.test(name) ||
    typeof input.conversations !== 'boolean' ||
    typeof input.requests !== 'boolean' ||
    !Array.isArray(input.members) ||
    input.members.some((id) => typeof id !== 'string' || !idPattern.test(id)) ||
    (editing && (!Number.isInteger(input.revision) || input.revision < 1))
  )
    throw fail('VALIDATION', 'Confira o nome, os integrantes e as capacidades da equipe.');
  return { ...input, name, members: [...new Set(input.members)] };
}

async function save(db, actor, input, id) {
  requireLegacyAccess(actor, 'teams.write', managerRequired);
  const editing = id !== undefined;
  if (editing && !idPattern.test(id)) throw fail('NOT_FOUND', 'Equipe não encontrada.');
  const next = teamInput(input, editing);
  const teamId = id ?? randomUUID();
  return transaction(db, async (conn) => {
    await policyRevision(conn, true);
    await checkEffective(conn, actor, 'teams.write', {}, managerRequired);
    if (editing) {
      const [team] = await query(
        conn,
        'SELECT ' + teamFields + ' FROM app_teams WHERE id=? FOR UPDATE',
        [teamId],
      );
      if (!team) throw fail('NOT_FOUND', 'Equipe não encontrada.');
      if (team.retiredAt) throw fail('CONFLICT', 'A equipe está desativada.');
      if (team.revision !== next.revision)
        throw fail('CONFLICT', 'Outra pessoa salvou esta equipe. Confira a versão atual.');
      if (team.conversations && !next.conversations) {
        const [configured] = await query(
          conn,
          'SELECT 1 FROM app_work_contingency WHERE team_id=?',
          [teamId],
        );
        if (configured)
          throw fail(
            'CONFLICT',
            'Escolha outra equipe de contingência antes de alterar a capacidade.',
          );
        const [pending] = await query(
          conn,
          "SELECT 1 FROM app_work_coverage WHERE state IN ('ready','waiting') AND (team_id=? OR original_team_id=?) LIMIT 1",
          [teamId, teamId],
        );
        if (pending)
          throw fail(
            'CONFLICT',
            'Resolva as entradas que dependem desta equipe antes de alterar a capacidade.',
          );

        const [waiting] = await query(
          conn,
          "SELECT 1 FROM tab_atendein WHERE work_team_id=? AND fkto='' LIMIT 1 FOR UPDATE",
          [teamId],
        );
        if (waiting)
          throw fail('CONFLICT', 'Resolva as conversas que aguardam atendimento nesta equipe.');
        const [mapping] = await query(
          conn,
          'SELECT 1 FROM app_team_journey_mappings WHERE team_id=? LIMIT 1 FOR UPDATE',
          [teamId],
        );
        if (mapping)
          throw fail('CONFLICT', 'Esta equipe tem referências preparadas para conversas.');
      }
    }
    const current = editing
      ? await query(conn, 'SELECT user_id FROM app_team_members WHERE team_id=?', [teamId])
      : [];
    const currentIds = new Set(current.map((row) => row.user_id));
    const additions = next.members.filter((member) => !currentIds.has(member));
    if (additions.length) {
      const eligible = await query(
        conn,
        'SELECT id FROM tab_usuarios WHERE id IN (?) AND status=1 ORDER BY id FOR UPDATE',
        [additions],
      );
      const activeIds = new Set(eligible.map(({ id }) => id));
      if (additions.some((member) => !activeIds.has(member)))
        throw fail(
          'CONFLICT',
          'Uma pessoa selecionada deixou de estar ativa. Confira os integrantes.',
        );
    }
    if (editing) {
      await query(
        conn,
        'UPDATE app_teams SET name=?,receives_conversations=?,receives_requests=?,revision=revision+1 WHERE id=?',
        [next.name, next.conversations, next.requests, teamId],
      );
      const nextIds = new Set(next.members);
      const removals = [...currentIds].filter((member) => !nextIds.has(member));
      if (removals.length)
        await query(conn, 'DELETE FROM app_team_members WHERE team_id=? AND user_id IN (?)', [
          teamId,
          removals,
        ]);
    } else {
      await query(
        conn,
        'INSERT INTO app_teams (id,name,receives_conversations,receives_requests) VALUES (?,?,?,?)',
        [teamId, next.name, next.conversations, next.requests],
      );
    }
    if (additions.length)
      await query(conn, 'INSERT INTO app_team_members (team_id,user_id) VALUES ?', [
        additions.map((member) => [teamId, member]),
      ]);
    await query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
      actor.id,
      editing ? 'team.updated' : 'team.created',
      teamId,
    ]);
    return {
      id: teamId,
      revision: editing ? next.revision + 1 : 1,
      affectedUsers: [...new Set([...currentIds, ...next.members])],
    };
  });
}

function destinations(db, actor, kind) {
  requireLegacyAccess(
    actor,
    'teams.listDestinations',
    'A consulta de destinos exige acesso de gestão ou atendimento.',
  );
  return listDestinations(db, kind);
}

async function mapJourney(db, actor, input) {
  requireLegacyAccess(actor, 'teams.mapJourney', managerRequired);
  return saveMapping(db, actor, input, requireDestination, async (conn) => {
    await policyRevision(conn, true);
    await checkEffective(conn, actor, 'teams.mapJourney', {}, managerRequired);
  });
}

module.exports = {
  overview,
  save,
  destinations,
  listDestinations,
  requireDestination,
  mapJourney,
  recoverRevoked,
  auditWork,
  retirementPreview: preview,
  retire: (db, actor, teamId, plan) => retire(db, actor, teamId, plan, requireDestination),
};
