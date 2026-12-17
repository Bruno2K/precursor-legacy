'use strict';
const { randomUUID } = require('node:crypto');
const { query, transaction } = require('../../../platform/database');
const { fail, mobile } = require('../../../platform/security');
const { requireDestination } = require('../../teams');
const {
  requireLegacyAccess,
  getEffective,
  subjects,
  permits,
  checkEffective,
  policyRevision,
} = require('../../access');
const { intakeScope, intakeKey } = require('./intake');
const { claim, promoteIntake } = require('./index');
const coverageControl = require('./coverage-control');
const {
  available,
  operatorScope,
  mappedQueueStatus,
  placement,
  coveredTeams,
  saveCoverage,
} = require('./coverage');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const operatorRequired = 'A fila por equipe exige acesso de atendente.';
const queueTeamScope = `${operatorScope} AND t.receives_conversations=1 AND t.retired_at IS NULL`;
const queueTeamJoin = `FROM app_team_members m JOIN app_teams t ON t.id=m.team_id
  JOIN tab_usuarios u ON u.id=m.user_id`;

function teamResource(teamId) {
  return { teamId, member: true, acceptsConversations: true };
}

async function queueSubscribers(conn, teamId, userIds, action = 'work.queue') {
  const rows = await query(
    conn,
    `SELECT u.id ${queueTeamJoin} WHERE t.id=? AND u.id IN (?) AND ${queueTeamScope} FOR UPDATE`,
    [teamId, userIds],
  );
  const policies = await subjects(
    conn,
    rows.map(({ id }) => id),
  );
  return rows.filter(({ id }) =>
    permits({ id, perfil: 3 }, action, policies.get(id), teamResource(teamId)),
  );
}

async function intakeNotice(db, sessionId) {
  const [entry] = await query(
    db,
    `SELECT q.status,c.team_id AS teamId FROM tab_filain q
     LEFT JOIN app_work_coverage c ON c.kind='intake' AND c.work_id=q.sessionBotCcs
     WHERE q.sessionBotCcs=?`,
    [sessionId],
  );
  if (entry?.status === mappedQueueStatus) return { mapped: true, teamId: entry.teamId };
  return entry?.status === 1 ? { mapped: false } : null;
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
    'SELECT u.id,u.nome,u.userLock,u.work_absent FROM tab_usuarios u WHERE u.id=? AND ' +
      operatorScope +
      ' FOR UPDATE',
    [actor.id],
  );
  if (!user || (taking && (!Number(user.userLock) || user.work_absent)))
    throw fail('FORBIDDEN', 'A conta está indisponível para esta ação.');
  return user;
}

function searchPattern(search) {
  if (search === undefined) return '%';
  if (typeof search !== 'string' || search.length > 100)
    throw fail('VALIDATION', 'Informe até 100 caracteres para buscar na fila.');
  return '%' + search.trim().replace(/[!%_]/g, '!$&') + '%';
}

function teamQueue(conn, teamId, pattern = '%', entry) {
  return query(
    conn,
    `SELECT work.*,COUNT(*) OVER () AS total FROM (
            SELECT a.sessionid AS id,'handoff' AS kind,a.name,a.protocolo AS protocol,
              a.work_revision AS revision,COALESCE(c.entered_ms,UNIX_TIMESTAMP(a.dtin)*1000) AS entered,c.reason,t.name AS originalTeam,NULL AS journeyVersion,NULL AS intent,NULL AS selectedOption
            FROM tab_atendein a LEFT JOIN app_work_coverage c ON c.kind='handoff' AND c.work_id=a.sessionid
            LEFT JOIN app_teams t ON t.id=COALESCE(c.original_team_id,a.work_team_id)
            WHERE a.work_team_id=? AND a.fkto=''
            UNION ALL
            SELECT c.work_id,'intake',q.name,q.protocolo,c.revision,c.entered_ms,c.reason,t.name,j.version,j.intent,j.selected_option
            FROM app_work_coverage c JOIN tab_filain q ON q.sessionBotCcs=c.work_id AND q.status=?
            LEFT JOIN app_teams t ON t.id=c.original_team_id
            LEFT JOIN app_journey_sessions j ON j.queue_id=c.work_id
            WHERE c.kind='intake' AND c.state='ready' AND c.team_id=?
           ) AS work
           WHERE (COALESCE(name,'') LIKE ? ESCAPE '!' OR COALESCE(protocol,'') LIKE ? ESCAPE '!')
           AND (? IS NULL OR id=?)
           ORDER BY entered,id LIMIT 50`,
    [teamId, mappedQueueStatus, teamId, pattern, pattern, entry ?? null, entry ?? null],
  );
}

async function supervision(conn, actor, teamId) {
  if (Number(actor.perfil) !== 4 || !actor.professional_id)
    throw fail('FORBIDDEN', 'A supervisão exige um cadastro profissional vigente.');
  if (teamId !== undefined) id(teamId);
  const state = await getEffective(conn, actor.id);
  const groups = await query(
    conn,
    `SELECT t.id,t.name ${queueTeamJoin}
     WHERE m.user_id=? AND u.perfil=4 AND u.status=1 AND LOWER(u.bloqueado)<>'sim'
       AND t.receives_conversations=1 AND t.retired_at IS NULL ORDER BY t.name,t.id`,
    [actor.id],
  );
  const teams = groups.filter(({ id }) => permits(actor, 'work.queue', state, teamResource(id)));
  const team = teamId ? teams.find(({ id }) => id === teamId) : teams[0];
  if (teamId && !team) throw fail('FORBIDDEN', 'Esta equipe está fora da sua supervisão.');
  if (!team) return { teams, teamId: null, total: 0, entries: [] };
  const rows = await teamQueue(conn, team.id);
  return {
    teams,
    teamId: team.id,
    total: Number(rows[0]?.total ?? 0),
    entries: rows.map(({ protocol, entered }) => ({ protocol, entered })),
  };
}

async function queue(db, actor, teamId, { search, entry } = {}) {
  requireLegacyAccess(actor, 'work.queue', operatorRequired);
  if (teamId !== undefined) id(teamId);
  if (entry !== undefined) {
    if (!teamId) throw fail('VALIDATION', 'Selecione uma equipe para consultar a entrada.');
    id(entry);
  }
  const pattern = searchPattern(search);
  return transaction(
    db,
    async (conn) => {
      const accessRevision = await policyRevision(conn);
      const policy = await getEffective(conn, actor.id);
      const permitted = (action, resource) => permits(actor, action, policy, resource);
      const own = { ownerId: actor.id };
      const permissions = {
        intake: permitted('work.queue'),
        setAbsence: permitted('work.absence', own),
        previewHandoff: permitted('work.previewHandoff', own),
        handoff: permitted('work.handoff', own),
        receipt: permitted('work.handoffReceipt', own),
      };
      const groups = await query(
        conn,
        `SELECT t.id,t.name ${queueTeamJoin}
         WHERE m.user_id=? AND ${queueTeamScope} ORDER BY t.name,t.id`,
        [actor.id],
      );
      const teams = groups.filter(({ id }) => permitted('work.queue', teamResource(id)));
      const team = teams.find(({ id }) => id === teamId);
      if (teamId && !team)
        throw fail('FORBIDDEN', 'Esta equipe saiu do seu acesso. Selecione outra fila.');
      const [user] = await query(conn, 'SELECT work_absent FROM tab_usuarios WHERE id=?', [
        actor.id,
      ]);
      const absent = !!user?.work_absent;
      if (team) {
        const rows = await teamQueue(conn, team.id, pattern, entry);
        if (entry && rows.length !== 1) throw fail('FORBIDDEN', 'Entrada indisponível nesta fila.');
        return {
          accessRevision,
          permissions,
          canClaim: permitted('work.claim', teamResource(team.id)),
          canCorrect: permitted('journey.correct', teamResource(team.id)),
          teams,
          entries: rows.map(({ total: _total, ...item }) => item),
          absent,
          total: Number(rows[0]?.total ?? 0),
        };
      }
      const canClaim = permitted('work.claim');
      if (!permitted('work.queue'))
        return { accessRevision, permissions, canClaim, teams, absent, total: 0, entries: [] };
      const rows = await query(
        conn,
        `SELECT q.mobile,q.dtin,q.sessionBotCcs,q.protocolo,q.name,COUNT(*) OVER () AS total
       FROM tab_filain q
       WHERE q.status=1 AND ${intakeScope} AND EXISTS (
         SELECT 1 FROM tab_usuarios u WHERE u.id=? AND ${available}
       ) AND (COALESCE(q.name,'') LIKE ? ESCAPE '!' OR COALESCE(q.protocolo,'') LIKE ? ESCAPE '!')
       ORDER BY q.dtin,q.mobile LIMIT 50`,
        [actor.id, Number(process.env.MAX_ACTIVE_CONVERSATIONS || 40), actor.id, pattern, pattern],
      );
      return {
        accessRevision,
        permissions,
        canClaim,
        teams,
        absent,
        total: Number(rows[0]?.total ?? 0),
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

async function record(
  conn,
  { actor, operation, session, action, from, to, revision, requested, choice },
) {
  await query(
    conn,
    `INSERT INTO app_team_work_events
     (actor_id,operation_id,session_id,action,from_team_id,to_team_id,expected_revision,requested_team_id,coverage_choice)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [actor, operation, session, action, from, to, revision, requested ?? null, choice ?? null],
  );
}

async function claimEntry(db, actor, input) {
  requireLegacyAccess(actor, 'work.claim', operatorRequired);
  if (!input?.teamId) {
    if (typeof input?.key !== 'string' || !/^[0-9a-f]{64}$/.test(input.key))
      throw fail('VALIDATION', 'Selecione uma entrada da fila.');
    const result = await claim(db, actor, false, { key: input.key, mobile: mobile(input.mobile) });
    if (result.limit)
      throw fail('CONFLICT', 'Encerre um atendimento antes de assumir outra entrada.');
    return result;
  }
  if (input.kind !== undefined && !['intake', 'handoff'].includes(input.kind))
    throw fail('VALIDATION', 'Selecione uma entrada da fila.');
  const teamId = id(input.teamId);
  const session = id(input.id);
  const revision = validateRevision(input.revision);
  return transaction(db, async (conn) => {
    const user = await lockOperator(conn, actor, true);
    const [membership] = await queueSubscribers(conn, teamId, [actor.id], 'work.claim');
    if (!membership) throw fail('FORBIDDEN', 'Você não tem acesso a esta fila.');
    if (input.kind === 'intake') {
      const [entry] = await query(
        conn,
        "SELECT state,team_id,revision FROM app_work_coverage WHERE kind='intake' AND work_id=? FOR UPDATE",
        [session],
      );
      if (
        !entry ||
        entry.state !== 'ready' ||
        entry.team_id !== teamId ||
        entry.revision !== revision
      )
        throw fail('CONFLICT', 'Esta entrada já foi assumida ou saiu da fila.');
      const [incoming] = await query(
        conn,
        'SELECT * FROM tab_filain WHERE sessionBotCcs=? AND status=? FOR UPDATE',
        [session, mappedQueueStatus],
      );
      if (!incoming) throw fail('CONFLICT', 'Esta entrada saiu da fila.');
      const result = await promoteIntake(conn, user, incoming, true, teamId);
      await markClaimed(conn, 'intake', session);
      return { ...result, teamId };
    }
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
    await markClaimed(conn, 'handoff', session);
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
      teamId,
    };
  });
}

function markClaimed(conn, kind, workId) {
  return query(
    conn,
    "UPDATE app_work_coverage SET state='claimed',revision=revision+1 WHERE kind=? AND work_id=?",
    [kind, workId],
  );
}

async function setAbsence(db, actor, value) {
  requireLegacyAccess(actor, 'work.absence', operatorRequired);
  if (typeof value !== 'boolean') throw fail('VALIDATION', 'Informe a disponibilidade.');
  return transaction(db, async (conn) => {
    const user = await lockOperator(conn, actor);
    await checkEffective(conn, actor, 'work.absence', { ownerId: user.id });
    if (!!user.work_absent !== value) {
      await query(conn, 'UPDATE tab_usuarios SET work_absent=? WHERE id=?', [value, actor.id]);
      await query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
        actor.id,
        value ? 'work.absence_started' : 'work.absence_ended',
        actor.id,
      ]);
    }
    return { absent: value };
  });
}

async function preview(db, actor, session, online) {
  requireLegacyAccess(actor, 'work.previewHandoff', operatorRequired);
  const [row] = await query(db, 'SELECT fkto,work_revision FROM tab_atendein WHERE sessionid=?', [
    id(session),
  ]);
  if (!row || row.fkto !== actor.id)
    throw fail('CONFLICT', 'Você não é mais titular deste atendimento.');
  await checkEffective(db, actor, 'work.previewHandoff', { ownerId: row.fkto });
  const onlineIds = online().filter((id) => id !== actor.id);
  const eligible = await query(
    db,
    'SELECT id,name FROM app_teams WHERE receives_conversations=1 ORDER BY name,id',
  );
  const covered = await coveredTeams(db, onlineIds);
  const teams = eligible.map((team) => ({ ...team, covered: Number(covered.has(team.id)) }));
  return { revision: row.work_revision, teams };
}

async function receipt(conn, actor, operation) {
  const [row] = await query(
    conn,
    "SELECT session_id,to_team_id,expected_revision,requested_team_id,coverage_choice FROM app_team_work_events WHERE actor_id=? AND operation_id=? AND action='handoff'",
    [actor.id, operation],
  );
  return row;
}

async function handoffStatus(db, actor, operation) {
  requireLegacyAccess(actor, 'work.handoffReceipt', operatorRequired);
  await checkEffective(db, actor, 'work.handoffReceipt', { ownerId: actor.id });
  const row = await receipt(db, actor, id(operation));
  return {
    confirmed: !!row,
    ...(row && { sessionId: row.session_id, teamId: row.to_team_id, waiting: !row.to_team_id }),
  };
}

async function handoff(db, actor, session, input, online) {
  requireLegacyAccess(actor, 'work.handoff', operatorRequired);
  id(session);
  const teamId = id(input?.teamId);
  const operation = id(input?.operation);
  const revision = validateRevision(input?.revision);
  const proposed = input?.choice ?? { kind: 'original', teamId };
  if (
    !['original', 'contingency', 'waiting'].includes(proposed?.kind) ||
    (proposed.kind === 'waiting' ? proposed.teamId !== null : typeof proposed.teamId !== 'string')
  )
    throw fail('VALIDATION', 'Confirme o destino apresentado.');
  return transaction(db, async (conn) => {
    await lockOperator(conn, actor);
    await checkEffective(conn, actor, 'work.handoff', { ownerId: actor.id });
    const previous = await receipt(conn, actor, operation);
    if (previous) {
      if (
        previous.session_id !== session ||
        (previous.requested_team_id ?? previous.to_team_id) !== teamId ||
        previous.to_team_id !== proposed.teamId ||
        (previous.coverage_choice ?? 'original') !== proposed.kind ||
        previous.expected_revision !== revision
      )
        throw fail('CONFLICT', 'Esta confirmação já foi usada para outro encaminhamento.');
      return { confirmed: true, replayed: true, waiting: !previous.to_team_id };
    }
    const [row] = await query(conn, 'SELECT * FROM tab_atendein WHERE sessionid=? FOR UPDATE', [
      session,
    ]);
    if (!row || row.fkto !== actor.id || row.work_revision !== revision)
      throw fail('CONFLICT', 'A titularidade mudou. Atualize o atendimento.');
    await requireDestination(conn, 'conversation', teamId);
    const choice = await placement(conn, teamId, online, actor.id);
    if (choice.kind !== proposed.kind || choice.teamId !== proposed.teamId) {
      const error = fail(
        'CONFLICT',
        choice.kind === 'original'
          ? 'A cobertura mudou. O atendimento continua com você.'
          : 'A equipe ficou sem cobertura. O atendimento continua com você.',
      );
      error.alternative = choice;
      throw error;
    }
    await saveCoverage(conn, {
      kind: 'handoff',
      workId: session,
      original: teamId,
      choice,
      entered: row.dtin?.getTime() ?? Date.now(),
    });
    await query(
      conn,
      "UPDATE tab_atendein SET work_team_id=?,work_revision=work_revision+1,fkto='',fkname='',transfer=1 WHERE sessionid=?",
      [choice.teamId, session],
    );
    await record(conn, {
      actor: actor.id,
      operation,
      session,
      action: 'handoff',
      from: row.work_team_id,
      to: choice.teamId,
      revision,
      requested: teamId,
      choice: choice.kind,
    });
    return {
      confirmed: true,
      waiting: !choice.teamId,
      mobile: String(row.mobile),
      teamId: choice.teamId,
    };
  });
}

module.exports = {
  queue,
  supervision,
  queueSubscribers,
  intakeNotice,
  claimEntry,
  preview,
  handoffStatus,
  handoff,
  setAbsence,
  coverageControl,
};
