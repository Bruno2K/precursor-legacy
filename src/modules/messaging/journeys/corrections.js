'use strict';
const { query, transaction } = require('../../../platform/database');
const { fail } = require('../../../platform/security');
const { checkEffective, policyRevision } = require('../../access');
const { listDestinations } = require('../../teams');
const { auditWork } = require('../../teams');
const { coveredTeam, mappedQueueStatus } = require('../conversations/coverage');

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const reasons = {
  wrong_destination: 'Destino inadequado',
  ambiguous_option: 'Opção ambígua',
  other_administrative: 'Outro motivo administrativo',
};
const action = 'journey.correct';

async function authorize(conn, actor, teamId) {
  if (Number(actor.perfil) === 1) {
    await checkEffective(conn, actor, 'journey.metrics');
    return;
  }
  if (Number(actor.perfil) !== 3) throw fail('FORBIDDEN');
  const [team] = await query(
    conn,
    `SELECT 1 FROM app_team_members m JOIN app_teams t ON t.id=m.team_id
     JOIN tab_usuarios u ON u.id=m.user_id WHERE m.user_id=? AND t.id=?
     AND t.retired_at IS NULL AND t.receives_conversations=1 AND u.perfil=3 AND u.status=1
     AND LOWER(u.bloqueado)<>'sim'`,
    [actor.id, teamId],
  );
  await checkEffective(
    conn,
    actor,
    action,
    {
      teamId,
      member: !!team,
      acceptsConversations: !!team,
    },
    'Você não tem delegação para corrigir esta fila.',
  );
}

async function destinations(db, actor, teamId) {
  if (!uuid.test(teamId)) throw fail('VALIDATION', 'Selecione a fila de origem.');
  return transaction(
    db,
    async (conn) => {
      await authorize(conn, actor, teamId);
      return {
        teams: (await listDestinations(conn, 'conversation')).filter(({ id }) => id !== teamId),
        reasons,
      };
    },
    { repeatableRead: true },
  );
}

async function receipt(db, actor, scope, { operation, teamId }) {
  if (![operation, teamId].every((value) => typeof value === 'string' && uuid.test(value)))
    throw fail('VALIDATION', 'Confira o recibo e a fila de origem.');
  return transaction(
    db,
    async (conn) => {
      await authorize(conn, actor, teamId);
      const [row] = await query(
        conn,
        `SELECT 1 FROM app_journey_corrections e JOIN app_journey_sessions j ON j.queue_id=e.queue_id
       WHERE e.actor_id=? AND e.operation_id=? AND e.from_team_id=? AND j.scope=?`,
        [actor.id, operation, teamId, scope],
      );
      return { confirmed: !!row };
    },
    { repeatableRead: true },
  );
}

function matches(receipt, input) {
  return (
    receipt.queue_id === input.id &&
    receipt.from_team_id === input.from &&
    receipt.to_team_id === input.to &&
    receipt.expected_revision === input.revision &&
    receipt.reason === input.reason
  );
}

async function correct(db, actor, scope, input, online) {
  const { id, from, to, operation, revision, reason } = input;
  if (
    ![id, from, to, operation].every((value) => typeof value === 'string' && uuid.test(value)) ||
    from === to ||
    !Number.isInteger(revision) ||
    revision < 0 ||
    !Object.hasOwn(reasons, reason)
  )
    throw fail('VALIDATION', 'Selecione os destinos e um motivo para confirmar.');
  return transaction(db, async (conn) => {
    await policyRevision(conn, true);
    await authorize(conn, actor, from);
    const [receipt] = await query(
      conn,
      `SELECT c.* FROM app_journey_corrections c JOIN app_journey_sessions j ON j.queue_id=c.queue_id
       WHERE c.actor_id=? AND c.operation_id=? AND j.scope=?`,
      [actor.id, operation, scope],
    );
    if (receipt) {
      if (!matches(receipt, input))
        throw fail('CONFLICT', 'Este recibo pertence a outra correção.');
      return { ok: true, replayed: true };
    }
    const [entry] = await query(
      conn,
      "SELECT state,team_id,revision FROM app_work_coverage WHERE kind='intake' AND work_id=? FOR UPDATE",
      [id],
    );
    if (!entry || entry.state !== 'ready' || entry.team_id !== from || entry.revision !== revision)
      throw fail('CONFLICT', 'A entrada saiu desta fila. Atualize antes de tentar novamente.');
    const [row] = await query(
      conn,
      `SELECT j.version,q.protocolo AS protocol FROM tab_filain q
       JOIN app_journey_sessions j ON j.queue_id=q.sessionBotCcs
       WHERE j.queue_id=? AND j.scope=? AND j.state='human' AND q.status=? FOR UPDATE`,
      [id, scope, mappedQueueStatus],
    );
    if (!row)
      throw fail('CONFLICT', 'A entrada saiu desta fila. Atualize antes de tentar novamente.');
    const team = await coveredTeam(conn, to, online);
    if (!team)
      throw fail('NO_COVERAGE', 'O destino está sem cobertura. A entrada continua na fila atual.');
    await query(
      conn,
      "UPDATE app_work_coverage SET team_id=?,revision=revision+1 WHERE kind='intake' AND work_id=?",
      [to, id],
    );
    await query(conn, 'UPDATE tab_filain SET optValue=? WHERE sessionBotCcs=?', [
      team.name.slice(0, 50),
      id,
    ]);
    await query(
      conn,
      `INSERT INTO app_journey_corrections
       (actor_id,operation_id,queue_id,from_team_id,to_team_id,protocol,expected_revision,reason)
       VALUES (?,?,?,?,?,?,?,?)`,
      [actor.id, operation, id, from, to, row.protocol, revision, reason],
    );
    await auditWork(conn, actor, 'journey.destination_corrected', id, {
      from,
      to,
      reason,
      version: row.version,
      protocol: row.protocol,
      operation,
    });
    return { ok: true };
  });
}

module.exports = { destinations, correct, receipt };
