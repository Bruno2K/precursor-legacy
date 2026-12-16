'use strict';
const { randomUUID } = require('node:crypto');
const { query, transaction } = require('../../../platform/database');
const { fail, mobile } = require('../../../platform/security');
const { requireDestination } = require('../../teams');
const { intakeScope, intakeKey } = require('./intake');
const { claim } = require('./index');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const operatorScope = "u.perfil=3 AND u.status=1 AND LOWER(u.bloqueado)<>'sim'";
const available = operatorScope + ' AND u.userLock=1';

function operator(actor) {
  if (!actor?.id || Number(actor.perfil) !== 3)
    throw fail('FORBIDDEN', 'A fila por equipe exige acesso de atendente.');
}

function id(value) {
  if (typeof value !== 'string' || !uuid.test(value))
    throw fail('VALIDATION', 'Identificador inválido.');
  return value;
}

function validateRevision(value) {
  if (!Number.isInteger(value) || value < 0)
    throw fail('VALIDATION', 'Atualize o atendimento antes de continuar.');
  return value;
}

async function lockOperator(conn, actor, taking = false) {
  const [user] = await query(
    conn,
    'SELECT u.id,u.nome,u.userLock FROM tab_usuarios u WHERE u.id=? AND ' +
      operatorScope +
      ' FOR UPDATE',
    [actor.id],
  );
  if (!user || (taking && !Number(user.userLock)))
    throw fail('FORBIDDEN', 'A conta está indisponível para esta ação.');
  return user;
}

async function queue(db, actor, teamId) {
  operator(actor);
  if (teamId !== undefined) id(teamId);
  return transaction(
    db,
    async (conn) => {
      const teams = await query(
        conn,
        `SELECT t.id,t.name FROM app_team_members m JOIN app_teams t ON t.id=m.team_id
       JOIN tab_usuarios u ON u.id=m.user_id
       WHERE m.user_id=? AND ${operatorScope} AND t.receives_conversations=1 ORDER BY t.name,t.id`,
        [actor.id],
      );
      const team = teams.find(({ id }) => id === teamId);
      if (teamId && !team)
        throw fail('FORBIDDEN', 'Esta equipe saiu do seu acesso. Selecione outra fila.');
      if (team) {
        const entries = await query(
          conn,
          `SELECT a.sessionid AS id,a.name,a.protocolo AS protocol,a.work_revision AS revision
         FROM tab_atendein a WHERE a.work_team_id=? AND a.fkto=''
         ORDER BY a.dtin,a.sessionid LIMIT 50`,
          [team.id],
        );
        return { teams, entries };
      }
      const rows = await query(
        conn,
        `SELECT q.mobile,q.dtin,q.sessionBotCcs,q.protocolo,q.name FROM tab_filain q
       WHERE q.status=1 AND ${intakeScope} AND EXISTS (
         SELECT 1 FROM tab_usuarios u WHERE u.id=? AND ${available}
       ) ORDER BY q.dtin,q.mobile LIMIT 50`,
        [actor.id, Number(process.env.MAX_ACTIVE_CONVERSATIONS || 40), actor.id],
      );
      return {
        teams,
        entries: rows.map((row) => ({
          key: intakeKey(row),
          mobile: String(row.mobile),
          name: row.name,
          protocol: row.protocolo,
        })),
      };
    },
    { repeatableRead: true },
  );
}

async function record(conn, { actor, operation, session, action, from, to, revision }) {
  await query(
    conn,
    `INSERT INTO app_team_work_events
     (actor_id,operation_id,session_id,action,from_team_id,to_team_id,expected_revision)
     VALUES (?,?,?,?,?,?,?)`,
    [actor, operation, session, action, from, to, revision],
  );
}

async function claimEntry(db, actor, input) {
  operator(actor);
  if (!input?.teamId) {
    if (typeof input?.key !== 'string' || !/^[0-9a-f]{64}$/.test(input.key))
      throw fail('VALIDATION', 'Selecione uma entrada da fila.');
    const result = await claim(db, actor, false, { key: input.key, mobile: mobile(input.mobile) });
    if (result.limit)
      throw fail('CONFLICT', 'Encerre um atendimento antes de assumir outra entrada.');
    return { ...result, notify: [] };
  }
  const teamId = id(input.teamId);
  const session = id(input.id);
  const revision = validateRevision(input.revision);
  return transaction(db, async (conn) => {
    const user = await lockOperator(conn, actor, true);
    await requireDestination(conn, 'conversation', teamId);
    const [membership] = await query(
      conn,
      'SELECT 1 FROM app_team_members WHERE team_id=? AND user_id=? FOR UPDATE',
      [teamId, actor.id],
    );
    if (!membership) throw fail('FORBIDDEN', 'Você não tem acesso a esta fila.');
    const [row] = await query(
      conn,
      'SELECT mobile,name,protocolo,work_team_id,work_revision,fkto FROM tab_atendein WHERE sessionid=? FOR UPDATE',
      [session],
    );
    if (!row || row.fkto || row.work_team_id !== teamId || row.work_revision !== revision)
      throw fail('CONFLICT', 'Esta entrada já foi assumida ou saiu da fila.');
    await query(
      conn,
      'UPDATE tab_atendein SET fkto=?,fkname=?,work_revision=work_revision+1 WHERE sessionid=?',
      [user.id, user.nome, session],
    );
    await record(conn, {
      actor: actor.id,
      operation: randomUUID(),
      session,
      action: 'claim',
      from: teamId,
      to: teamId,
      revision,
    });
    return {
      sessionid: session,
      mobile: String(row.mobile),
      name: row.name,
      protocol: row.protocolo,
      notify: await members(conn, teamId),
    };
  });
}

async function members(conn, teamId) {
  const rows = await query(
    conn,
    `SELECT u.id FROM app_team_members m JOIN tab_usuarios u ON u.id=m.user_id
     WHERE m.team_id=? AND ${operatorScope}`,
    [teamId],
  );
  return rows.map(({ id }) => id);
}

async function preview(db, actor, session, online) {
  operator(actor);
  const [row] = await query(db, 'SELECT fkto,work_revision FROM tab_atendein WHERE sessionid=?', [
    id(session),
  ]);
  if (!row || row.fkto !== actor.id)
    throw fail('CONFLICT', 'Você não é mais titular deste atendimento.');
  const onlineIds = online().filter((id) => id !== actor.id);
  const teams = await query(
    db,
    `SELECT t.id,t.name,EXISTS (
      SELECT 1 FROM app_team_members m JOIN tab_usuarios u ON u.id=m.user_id
      WHERE m.team_id=t.id AND ${available} AND u.id IN (?)
     ) AS covered FROM app_teams t WHERE t.receives_conversations=1 ORDER BY t.name,t.id`,
    [onlineIds.length ? onlineIds : ['']],
  );
  return { revision: row.work_revision, teams };
}

async function receipt(conn, actor, operation) {
  const [row] = await query(
    conn,
    "SELECT session_id,to_team_id,expected_revision FROM app_team_work_events WHERE actor_id=? AND operation_id=? AND action='handoff'",
    [actor.id, operation],
  );
  return row;
}

async function handoffStatus(db, actor, operation) {
  operator(actor);
  const row = await receipt(db, actor, id(operation));
  return { confirmed: !!row, ...(row && { sessionId: row.session_id, teamId: row.to_team_id }) };
}

async function handoff(db, actor, session, input, online) {
  operator(actor);
  id(session);
  const teamId = id(input?.teamId);
  const operation = id(input?.operation);
  const revision = validateRevision(input?.revision);
  return transaction(db, async (conn) => {
    await lockOperator(conn, actor);
    const previous = await receipt(conn, actor, operation);
    if (previous) {
      if (
        previous.session_id !== session ||
        previous.to_team_id !== teamId ||
        previous.expected_revision !== revision
      )
        throw fail('CONFLICT', 'Esta confirmação já foi usada para outro encaminhamento.');
      return { confirmed: true, replayed: true };
    }
    const [row] = await query(conn, 'SELECT * FROM tab_atendein WHERE sessionid=? FOR UPDATE', [
      session,
    ]);
    if (!row || row.fkto !== actor.id || row.work_revision !== revision)
      throw fail('CONFLICT', 'A titularidade mudou. Atualize o atendimento.');
    await requireDestination(conn, 'conversation', teamId);
    const candidates = await query(
      conn,
      `SELECT u.id FROM app_team_members m JOIN tab_usuarios u ON u.id=m.user_id
       WHERE m.team_id=? AND ${available} AND u.id<>? ORDER BY u.id FOR UPDATE`,
      [teamId, actor.id],
    );
    const connected = new Set(online());
    if (!candidates.some(({ id }) => connected.has(id)))
      throw fail('CONFLICT', 'A equipe ficou sem cobertura. O atendimento continua com você.');
    await query(
      conn,
      "UPDATE tab_atendein SET work_team_id=?,work_revision=work_revision+1,fkto='',fkname='',transfer=1 WHERE sessionid=?",
      [teamId, session],
    );
    await record(conn, {
      actor: actor.id,
      operation,
      session,
      action: 'handoff',
      from: row.work_team_id,
      to: teamId,
      revision,
    });
    return { confirmed: true, mobile: String(row.mobile), notify: await members(conn, teamId) };
  });
}

module.exports = { queue, claimEntry, preview, handoffStatus, handoff };
