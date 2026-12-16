'use strict';
const { query, transaction } = require('../../../platform/database');
const { requireLegacyAccess, checkEffective, policyRevision } = require('../../access');
const { fail } = require('../../../platform/security');
const { requireDestination, auditWork } = require('../../teams');
const { createReadModel } = require('./read-model');
const { contingency, coveredTeam, coveredTeams, mappedQueueStatus } = require('./coverage');

const managerRequired = 'A recuperação de cobertura exige acesso de gestor.';

async function overview(db, actor, online) {
  requireLegacyAccess(actor, 'coverage.read', managerRequired);
  await checkEffective(db, actor, 'coverage.read', {}, managerRequired);
  const connected = online();
  return transaction(
    db,
    async (conn) => {
      const [settings] = await query(
        conn,
        'SELECT team_id AS teamId,revision FROM app_work_contingency WHERE singleton=1',
      );
      const eligible = await query(
        conn,
        'SELECT id,name FROM app_teams WHERE receives_conversations=1 ORDER BY name,id',
      );
      const covered = await coveredTeams(conn, connected);
      const teams = eligible.map((team) => ({ ...team, covered: Number(covered.has(team.id)) }));
      const waiting = await query(
        conn,
        `SELECT c.kind,c.work_id AS id,c.revision,c.entered_ms AS entered,c.reason,
        c.original_team_id AS originalTeamId,c.team_id AS plannedTeamId,t.name AS originalTeam,
        COALESCE(q.protocolo,a.protocolo) AS protocol,COALESCE(q.name,a.name) AS name
       FROM app_work_coverage c LEFT JOIN app_teams t ON t.id=c.original_team_id
       LEFT JOIN tab_filain q ON c.kind='intake' AND q.sessionBotCcs=c.work_id AND q.status=?
       LEFT JOIN tab_atendein a ON c.kind='handoff' AND a.sessionid=c.work_id AND a.fkto=''
       WHERE c.state='waiting' AND (q.mobile IS NOT NULL OR a.sessionid IS NOT NULL)
       ORDER BY c.entered_ms,c.work_id LIMIT 50`,
        [mappedQueueStatus],
      );
      return { ...settings, teams, waiting };
    },
    { repeatableRead: true },
  );
}

async function save(db, actor, { teamId, revision } = {}) {
  requireLegacyAccess(actor, 'coverage.configure', managerRequired);
  return transaction(db, async (conn) => {
    await policyRevision(conn, true);
    await checkEffective(conn, actor, 'coverage.configure', {}, managerRequired);
    const current = await contingency(conn);
    if (revision !== current.revision)
      throw fail('CONFLICT', 'A contingência mudou. Atualize antes de salvar.');
    const team = teamId === null ? null : await requireDestination(conn, 'conversation', teamId);
    if (current.teamId === (team?.id ?? null)) return { revision };
    await query(
      conn,
      'UPDATE app_work_contingency SET team_id=?,revision=revision+1 WHERE singleton=1',
      [team?.id ?? null],
    );
    await query(
      conn,
      "INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,'work.contingency_changed',?)",
      [actor.id, team?.id ?? 'contingency'],
    );
    return { revision: revision + 1 };
  });
}

async function recover(db, actor, { kind, id, teamId, revision } = {}, online) {
  requireLegacyAccess(actor, 'coverage.recover', managerRequired);
  if (
    !['intake', 'handoff'].includes(kind) ||
    typeof id !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(id)
  )
    throw fail('VALIDATION', 'Escolha uma entrada em espera.');
  return transaction(db, async (conn) => {
    await policyRevision(conn, true);
    await checkEffective(conn, actor, 'coverage.recover', {}, managerRequired);
    const [entry] = await query(
      conn,
      'SELECT * FROM app_work_coverage WHERE kind=? AND work_id=? FOR UPDATE',
      [kind, id],
    );
    if (!entry || entry.state !== 'waiting' || entry.revision !== revision)
      throw fail('CONFLICT', 'A fila mudou. Atualize antes de recuperar.');
    const settings = await contingency(conn);
    if (
      !teamId ||
      (entry.original_team_id &&
        ![entry.original_team_id, entry.team_id, settings.teamId].includes(teamId))
    )
      throw fail('CONFLICT', 'Escolha um dos destinos autorizados para a recuperação.');
    if (!(await coveredTeam(conn, teamId, online)))
      throw fail('CONFLICT', 'A equipe escolhida continua sem cobertura.');
    if (kind === 'handoff') {
      const result = await query(
        conn,
        "UPDATE tab_atendein SET work_team_id=?,work_revision=work_revision+1 WHERE sessionid=? AND fkto='' AND work_team_id IS NULL",
        [teamId, id],
      );
      if (!result.affectedRows) throw fail('CONFLICT', 'O atendimento saiu da espera.');
    } else {
      const [row] = await query(
        conn,
        'SELECT mobile FROM tab_filain WHERE sessionBotCcs=? AND status=? FOR UPDATE',
        [id, mappedQueueStatus],
      );
      if (!row) throw fail('CONFLICT', 'A entrada saiu da espera.');
    }
    await query(
      conn,
      "UPDATE app_work_coverage SET state='ready',team_id=?,revision=revision+1 WHERE kind=? AND work_id=?",
      [teamId, kind, id],
    );
    await auditWork(conn, actor, 'work.coverage_recovered', id, {
      from: entry.original_team_id,
      to: teamId,
    });
    return { recovered: true };
  });
}

async function details(db, actor, session) {
  requireLegacyAccess(actor, 'coverage.readHandoff', managerRequired);
  await checkEffective(db, actor, 'coverage.readHandoff', {}, managerRequired);
  if (typeof session !== 'string' || !/^[a-f0-9-]{36}$/.test(session))
    throw fail('VALIDATION', 'Escolha um atendimento em espera.');
  const [row] = await query(
    db,
    `SELECT a.protocolo AS protocol,a.name FROM tab_atendein a JOIN app_work_coverage c
     ON c.kind='handoff' AND c.work_id=a.sessionid
     WHERE a.sessionid=? AND a.fkto='' AND c.state='waiting'`,
    [session],
  );
  if (!row) throw fail('CONFLICT', 'O atendimento saiu da espera.');
  const { logs } = await createReadModel(db).history(actor, session, { live: true });
  const audit = await query(
    db,
    `SELECT u.nome AS actor,r.action,r.created_at AS at,previous.nome AS previousOwner
     FROM app_audit r LEFT JOIN tab_usuarios u ON u.id=r.actor_id COLLATE utf8mb4_general_ci
     LEFT JOIN tab_usuarios previous ON previous.id=CAST(JSON_UNQUOTE(JSON_EXTRACT(r.details,'$.previousOwner')) AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_general_ci
     WHERE r.resource_id=? AND r.action IN ('work.owner_revoked','work.team_retired','work.coverage_recovered')
     ORDER BY r.id`,
    [session],
  );
  return { ...row, logs, audit };
}

module.exports = { overview, save, recover, details };
