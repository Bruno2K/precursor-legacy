'use strict';
const { createHash } = require('node:crypto');
const { query, transaction } = require('../../platform/database');
const { requireLegacyAccess, checkEffective, policyRevision } = require('../access');
const { fail } = require('../../platform/security');

async function auditWork(conn, actor, action, resource, details) {
  await query(
    conn,
    'INSERT INTO app_audit (actor_id,action,resource_id,details) VALUES (?,?,?,?)',
    [actor.id, action, resource, JSON.stringify(details)],
  );
}

async function impact(conn, teamId, lock = false) {
  const fence = lock ? ' FOR UPDATE' : '';
  const [team] = await query(
    conn,
    'SELECT id,name,revision,retired_at FROM app_teams WHERE id=?' + fence,
    [teamId],
  );
  if (!team) throw fail('NOT_FOUND', 'Equipe não encontrada.');
  const members = await query(
    conn,
    `SELECT u.id,u.nome AS name,u.perfil AS role,u.status AS active FROM app_team_members m
     JOIN tab_usuarios u ON u.id=m.user_id WHERE m.team_id=? ORDER BY u.id` + fence,
    [teamId],
  );
  const mappings = await query(
    conn,
    `SELECT m.scope,m.journey_version AS version,m.node_id AS node,c.published_version AS publishedVersion,v.graph
     FROM app_team_journey_mappings m JOIN app_journey_channels c ON c.scope=m.scope
     JOIN app_journey_versions v ON v.scope=m.scope AND v.version=m.journey_version
     WHERE m.team_id=? ORDER BY m.scope,m.journey_version,m.node_id` + fence,
    [teamId],
  );
  const work = await query(
    conn,
    `SELECT a.sessionid AS id,a.protocolo AS protocol,a.name,a.fkto AS ownerId,u.nome AS owner,
       a.work_revision AS revision,COALESCE(UNIX_TIMESTAMP(a.dtin)*1000,0) AS entered,
       c.revision AS coverageRevision,c.state AS coverageState,c.original_team_id AS originalTeam
     FROM tab_atendein a LEFT JOIN tab_usuarios u ON u.id=a.fkto
     LEFT JOIN app_work_coverage c ON c.kind='handoff' AND c.work_id=a.sessionid
     WHERE a.work_team_id=? ORDER BY a.sessionid` + fence,
    [teamId],
  );
  const pending = await query(
    conn,
    `SELECT c.kind,c.work_id AS id,c.state,c.revision,c.team_id AS assignedTeam,
       c.original_team_id AS originalTeam,c.reason,c.entered_ms AS entered,
       COALESCE(q.name,a.name) AS name,COALESCE(q.protocolo,a.protocolo) AS protocol,
       a.work_revision AS workRevision
     FROM app_work_coverage c
     LEFT JOIN tab_filain q ON c.kind='intake' AND q.sessionBotCcs=c.work_id AND q.status=10
     LEFT JOIN tab_atendein a ON c.kind='handoff' AND a.sessionid=c.work_id AND a.fkto=''
     WHERE c.state IN ('ready','waiting') AND (c.team_id=? OR (c.team_id IS NULL AND c.original_team_id=?))
       AND (q.mobile IS NOT NULL OR (a.sessionid IS NOT NULL AND a.work_team_id IS NULL))
     ORDER BY c.kind,c.work_id` + fence,
    [teamId, teamId],
  );
  const [settings] = await query(
    conn,
    'SELECT team_id AS teamId,revision FROM app_work_contingency WHERE singleton=1' + fence,
  );
  const items = [
    ...work.map((row) => ({
      ...row,
      kind: 'conversation',
      key: 'conversation:' + row.id,
      state: row.ownerId ? 'active' : 'ready',
    })),
    ...pending.map((row) => ({ ...row, key: row.kind + ':' + row.id })),
    ...mappings.map(({ graph, ...row }) => ({
      ...row,
      name: JSON.parse(graph).nodes?.find(({ id }) => id === row.node)?.name || row.node,
      kind: 'mapping',
      key: ['mapping', row.scope, row.version, row.node].join(':'),
      state: row.version === row.publishedVersion ? 'published' : 'historical',
    })),
    ...(settings.teamId === teamId
      ? [
          {
            kind: 'contingency',
            key: 'contingency',
            state: 'contingency',
            revision: settings.revision,
          },
        ]
      : []),
  ];
  const counts = Object.fromEntries(
    ['active', 'ready', 'waiting', 'published', 'historical', 'contingency'].map((state) => [
      state,
      items.filter((item) => item.state === state).length,
    ]),
  );
  const revision = createHash('sha256')
    .update(JSON.stringify([team, members, items]))
    .digest('hex');
  const successors = await query(
    conn,
    `SELECT id,name FROM app_teams WHERE id<>? AND retired_at IS NULL AND receives_conversations=1 ORDER BY name,id`,
    [teamId],
  );
  return { team, members, items, counts, revision, successors };
}

const managerRequired = 'A desativação de equipes exige acesso de gestor.';

async function preview(db, actor, teamId) {
  requireLegacyAccess(actor, 'teams.previewRetirement', managerRequired);
  await checkEffective(db, actor, 'teams.previewRetirement', {}, managerRequired);
  return transaction(db, (conn) => impact(conn, teamId), { repeatableRead: true });
}

function conflict(current, message) {
  const error = fail('CONFLICT', message);
  error.impact = current;
  return error;
}

async function parkConversation(conn, row, { original = null, successor = null, reason }) {
  await query(
    conn,
    `UPDATE tab_atendein SET fkto='',fkname='',work_team_id=NULL,work_revision=work_revision+1
     WHERE sessionid=?`,
    [row.id],
  );
  await query(
    conn,
    `INSERT INTO app_work_coverage (kind,work_id,state,original_team_id,team_id,reason,entered_ms)
     VALUES ('handoff',?,'waiting',?,?,?,?)
     ON DUPLICATE KEY UPDATE state='waiting',original_team_id=COALESCE(original_team_id,VALUES(original_team_id)),
       team_id=VALUES(team_id),reason=VALUES(reason),revision=revision+1`,
    [row.id, original, successor, reason, Number(row.entered) || Date.now()],
  );
}

async function apply(conn, actor, current, item, decision) {
  const successor = decision.teamId;
  if (item.kind === 'mapping') {
    await query(
      conn,
      'UPDATE app_team_journey_mappings SET team_id=? WHERE scope=? AND journey_version=? AND node_id=?',
      [successor, item.scope, item.version, item.node],
    );
  } else if (item.kind === 'contingency') {
    await query(
      conn,
      'UPDATE app_work_contingency SET team_id=?,revision=revision+1 WHERE singleton=1',
      [successor],
    );
  } else if (item.kind === 'conversation' && decision.mode === 'recover') {
    await parkConversation(conn, item, {
      original: current.team.id,
      successor,
      reason: 'team_retired',
    });
  } else if (item.kind === 'conversation') {
    await query(
      conn,
      'UPDATE tab_atendein SET work_team_id=?,work_revision=work_revision+1 WHERE sessionid=?',
      [successor, item.id],
    );
    await query(
      conn,
      "UPDATE app_work_coverage SET team_id=?,revision=revision+1 WHERE kind='handoff' AND work_id=?",
      [successor, item.id],
    );
  } else {
    await query(
      conn,
      'UPDATE app_work_coverage SET team_id=?,revision=revision+1 WHERE kind=? AND work_id=?',
      [successor, item.kind, item.id],
    );
  }
  await auditWork(conn, actor, 'work.team_retired', item.id ?? current.team.id, {
    key: item.key,
    from: current.team.id,
    to: successor,
    mode: decision.mode,
    previousOwner: item.ownerId || null,
  });
}

async function retire(db, actor, teamId, input, requireDestination) {
  requireLegacyAccess(actor, 'teams.retire', managerRequired);
  return transaction(
    db,
    async (conn) => {
      await policyRevision(conn, true);
      await checkEffective(conn, actor, 'teams.retire', {}, managerRequired);
      const current = await impact(conn, teamId, true);
      if (current.team.retired_at || current.revision !== input?.revision)
        throw conflict(current, 'O impacto mudou. Revise os itens atuais antes de confirmar.');
      if (!Array.isArray(input.plan) || input.plan.length !== current.items.length)
        throw conflict(current, 'Defina um tratamento para cada item afetado.');
      const decisions = new Map(input.plan.map((item) => [item?.key, item]));
      const targets = new Set(current.successors.map(({ id }) => id));
      for (const item of current.items) {
        const decision = decisions.get(item.key);
        const validMode = item.state === 'active' ? ['keep', 'recover'] : ['move'];
        if (!decision || !targets.has(decision.teamId) || !validMode.includes(decision.mode))
          throw conflict(current, 'Defina um destino válido e um tratamento para cada item.');
        try {
          await requireDestination(conn, 'conversation', decision.teamId);
        } catch (error) {
          if (error.code !== 'CONFLICT') throw error;
          throw conflict(await impact(conn, teamId, true), error.message);
        }
        if (decision.mode === 'keep') {
          const [owner] = await query(
            conn,
            `SELECT u.id FROM app_team_members m JOIN tab_usuarios u ON u.id=m.user_id
           WHERE m.team_id=? AND u.id=? AND u.status=1 AND u.perfil=3 AND LOWER(u.bloqueado)<>'sim' FOR UPDATE`,
            [decision.teamId, item.ownerId],
          );
          if (!owner)
            throw conflict(
              current,
              'O titular não tem autorização na equipe escolhida. Use recuperação ou outra equipe.',
            );
        }
      }
      for (const item of current.items)
        await apply(conn, actor, current, item, decisions.get(item.key));
      await query(
        conn,
        `UPDATE app_teams SET retired_at=UTC_TIMESTAMP(3),receives_conversations=0,
       receives_requests=0,revision=revision+1 WHERE id=?`,
        [teamId],
      );
      await auditWork(conn, actor, 'team.retired', teamId, {
        counts: current.counts,
        revision: current.revision,
      });
      return {
        retired: true,
        affectedUsers: current.members.map(({ id }) => id),
        destinationTeams: [...new Set([...decisions.values()].map(({ teamId }) => teamId))],
      };
    },
    { repeatableRead: true },
  );
}

async function recoverRevoked(conn, actor, accountId) {
  const rows = await query(
    conn,
    `SELECT a.sessionid AS id,a.work_team_id AS team,COALESCE(i.entered_ms,UNIX_TIMESTAMP(a.dtin)*1000,0) AS entered
     FROM tab_atendein a LEFT JOIN app_response_intakes i ON i.queue_id=a.sessionBotCcs
     WHERE a.fkto=? ORDER BY a.sessionid FOR UPDATE`,
    [accountId],
  );
  for (const row of rows) {
    await parkConversation(conn, row, {
      original: row.team,
      successor: row.team,
      reason: 'owner_revoked',
    });
    await auditWork(conn, actor, 'work.owner_revoked', row.id, {
      previousOwner: accountId,
      from: row.team,
    });
  }
  await auditWork(conn, actor, 'account.revoked', accountId, { conversations: rows.length });
}
module.exports = { preview, retire, recoverRevoked, auditWork };
