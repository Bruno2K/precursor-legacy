'use strict';
const { query, transaction } = require('../../../platform/database');
const { fail } = require('../../../platform/security');
const { requireDestination } = require('../../teams');
const { available, contingency, coveredTeam, mappedQueueStatus } = require('./coverage');

function manager(actor) {
  if (!actor?.id || Number(actor.perfil) !== 1)
    throw fail('FORBIDDEN', 'A recuperação de cobertura exige acesso de gestor.');
}

async function overview(db, actor, online) {
  manager(actor);
  const connected = online();
  return transaction(
    db,
    async (conn) => {
      const [settings] = await query(
        conn,
        'SELECT team_id AS teamId,revision FROM app_work_contingency WHERE singleton=1',
      );
      const teams = await query(
        conn,
        `SELECT t.id,t.name,EXISTS (
      SELECT 1 FROM app_team_members m JOIN tab_usuarios u ON u.id=m.user_id
      WHERE m.team_id=t.id AND ${available} AND u.id IN (?)
    ) AS covered FROM app_teams t WHERE t.receives_conversations=1 ORDER BY t.name,t.id`,
        [connected.length ? connected : ['']],
      );
      const waiting = await query(
        conn,
        `SELECT c.kind,c.work_id AS id,c.revision,c.entered_ms AS entered,c.reason,
        c.original_team_id AS originalTeamId,t.name AS originalTeam,
        COALESCE(q.protocolo,a.protocolo) AS protocol,COALESCE(q.name,a.name) AS name
       FROM app_work_coverage c JOIN app_teams t ON t.id=c.original_team_id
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
  manager(actor);
  return transaction(db, async (conn) => {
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
  manager(actor);
  if (
    !['intake', 'handoff'].includes(kind) ||
    typeof id !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(id)
  )
    throw fail('VALIDATION', 'Escolha uma entrada em espera.');
  return transaction(db, async (conn) => {
    const [entry] = await query(
      conn,
      'SELECT * FROM app_work_coverage WHERE kind=? AND work_id=? FOR UPDATE',
      [kind, id],
    );
    if (!entry || entry.state !== 'waiting' || entry.revision !== revision)
      throw fail('CONFLICT', 'A fila mudou. Atualize antes de recuperar.');
    const settings = await contingency(conn);
    if (!teamId || ![entry.original_team_id, settings.teamId].includes(teamId))
      throw fail('CONFLICT', 'Escolha o destino original ou a contingência vigente.');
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
    await query(
      conn,
      "INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,'work.coverage_recovered',?)",
      [actor.id, id],
    );
    return { recovered: true };
  });
}

module.exports = { overview, save, recover };
