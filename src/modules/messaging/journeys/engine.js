'use strict';
const { query, transaction } = require('../../../platform/database');
const { evaluate, read: readAvailability } = require('../availability');
const { parseTimestamp } = require('../../../platform/dates');
const { selection } = require('./graph');
const { progress } = require('./progress');
const {
  digest,
  channelScope,
  nowMs,
  channel,
  version,
  metric,
  sectorReady,
  recordAudit,
} = require('./repository');

const { mappedQueueStatus, mappedArrival, journeyArrival } = require('../conversations/coverage');

const automationQueueStatus = 8;
const mode = () =>
  process.env.LOCAL_TEST_MODE === 'true' && process.env.ENABLE_PROVIDER_SENDS === 'false'
    ? 'simulated'
    : 'blocked';
const requestReason = (reason, intent) =>
  reason === 'off_hours'
    ? 'off_hours'
    : intent === 'human_handoff' || intent === 'question'
      ? 'human_handoff'
      : 'identity_unconfirmed';

async function handoff(
  conn,
  row,
  { reason, intent = 'human_handoff', sector = null, route, option, graph, online = () => [] },
) {
  const mapped =
    (route && (await mappedArrival(conn, row, route, online))) ||
    (graph?.triage && !sector && (await journeyArrival(conn, row, null, online)));
  if (graph?.triage && mapped && mapped.kind !== 'original' && route) reason = 'sector_unavailable';
  if (!mapped && sector && !(await sectorReady(conn, row.scope, sector))) {
    sector = null;
    reason = 'sector_unavailable';
  } else if (reason === 'routed') {
    await metric(conn, row, 'completed', intent);
  }
  if (reason === 'timeout') await metric(conn, row, 'abandoned', reason);
  if (!['routed', 'human_requested', 'human_takeover'].includes(reason))
    await metric(conn, row, 'fallback', reason);
  await metric(conn, row, 'handoff', reason);
  await query(
    conn,
    `UPDATE app_journey_sessions SET state='human',node_key=NULL,due_ms=NULL,
    intent=?,reason=?,sector=?,selected_option=? WHERE queue_id=?`,
    [intent, reason, sector, option ?? null, row.queue_id],
  );
  await query(
    conn,
    `UPDATE tab_filain SET status=IF(status=?, ?,status),intent=?,optValue=?
    WHERE sessionBotCcs=?`,
    [
      automationQueueStatus,
      mapped ? mappedQueueStatus : 1,
      intent,
      (graph?.triage ? mapped?.name?.slice(0, 50) : null) ?? sector ?? 'Recepção geral',
      row.queue_id,
    ],
  );
  return { handled: true, queueChanged: true, reason, intent, sector };
}

async function closed(conn, now) {
  const config = await readAvailability(conn);
  if (config?.configured) return evaluate(config, new Date(now)).closed;
  const [legacy] = await query(
    conn,
    `SELECT 1 FROM DUAL WHERE
    EXISTS (SELECT 1 FROM tab_treinamento WHERE id='c102ba05-422c-11ea-8db1-000c290cc03d' AND training='true')
    OR EXISTS (SELECT 1 FROM tab_data_fechado d JOIN tab_msg_fechado m ON m.id=d.fk_msg
      WHERE d.data=CURRENT_DATE() AND d.status=1 AND m.status=1)`,
  );
  return !!legacy;
}

function eventTime(value) {
  if (typeof value !== 'string') return null;
  if (/^\d{10}$/.test(value)) return Number(value) * 1000;
  if (/^\d{13}$/.test(value)) return Number(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value))
    return Date.parse(value) || null;
  return value.length === 19 ? parseTimestamp(value) : null;
}

async function simulatedReply(conn, enqueueReply, message) {
  await query(conn, 'SAVEPOINT journey_reply');
  try {
    const result = await enqueueReply(conn, message);
    await query(conn, 'RELEASE SAVEPOINT journey_reply');
    return result;
  } catch (error) {
    // A deadlock, lost connection or timed out lock still belongs to the worker's retry path.
    if (error.fatal || ['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code))
      throw error;
    await query(conn, 'ROLLBACK TO SAVEPOINT journey_reply');
    await query(conn, 'RELEASE SAVEPOINT journey_reply');
    return 'failed';
  }
}

function createEngine({
  enqueueReply,
  classifyReminder,
  channelNumber,
  agendaLookup,
  online = () => [],
}) {
  async function respond(conn, { msg, active, sessionid, created, number }) {
    const account = msg.uid;
    if (typeof account !== 'string' || !account) return null;
    const scope = channelScope(account);
    const settings = await channel(conn, scope);
    if (!settings?.published_version) return null;
    // A human assignment always wins, including a reply which quotes a reminder.
    if (active) return { handled: true, queueChanged: false };

    const [existing] = await query(
      conn,
      'SELECT * FROM app_journey_sessions WHERE queue_id=? FOR UPDATE',
      [sessionid],
    );
    if (!created && !existing) return { handled: true, queueChanged: false };
    if (existing && existing.state !== 'automation') return { handled: true, queueChanged: false };
    const [clock] = await query(conn, `SELECT ${nowMs} AS now_ms`);
    const now = Number(clock.now_ms);

    const addressKey = digest([scope, number]);
    const deliveryMode = mode();
    const row = existing || {
      queue_id: sessionid,
      scope,
      version: settings.published_version,
      mode: deliveryMode,
      attempts: 0,
      steps: 0,
    };
    if (row.scope !== scope) return { handled: true, queueChanged: false };

    if (created) {
      await query(
        conn,
        `INSERT INTO app_journey_sessions (queue_id,scope,address_key,version,mode,state)
        VALUES (?,?,?,?,?,'automation')`,
        [sessionid, scope, addressKey, row.version, row.mode],
      );
      await metric(conn, row, 'entered', 'new_contact');
    }
    const graph = await version(conn, scope, row.version);
    const sendToHuman = (result) => handoff(conn, row, { ...result, graph, online });
    const [inbox] = await query(
      conn,
      'SELECT payload, UNIX_TIMESTAMP(created_at)*1000 AS receipt_ms FROM app_inbox WHERE id=?',
      [msg.id],
    );
    if (!inbox) return sendToHuman({ reason: 'manual_review' });
    const received = Number(inbox.receipt_ms);
    const occurrence = eventTime(msg.message_dtm) ?? received;
    const replyTo = JSON.parse(inbox.payload).replyTo;
    if (replyTo) {
      // Correlation is isolated from booking authority. Even a known reply goes to human review.
      const reason =
        deliveryMode === 'simulated'
          ? await classifyReminder(conn, {
              clinic: channelNumber(),
              reference: replyTo,
              sender: number,
            })
          : 'reply_reference';
      const intentByAnswer = {
        cancelar: 'cancellation',
        desmarcar: 'cancellation',
        remarcar: 'reschedule',
        reagendar: 'reschedule',
      };
      const intent =
        reason === 'reminder_reply' && typeof msg.body_text === 'string'
          ? intentByAnswer[selection(msg.body_text)]
          : undefined;
      return sendToHuman({ reason, intent });
    }
    if (settings.paused) return sendToHuman({ reason: 'paused' });
    if (created) {
      const [hold] = await query(
        conn,
        `SELECT 1 FROM app_journey_sessions
        WHERE address_key=? AND state='human' LIMIT 1`,
        [addressKey],
      );
      if (hold) return sendToHuman({ reason: 'human_hold' });
    }
    if (await closed(conn, now)) return sendToHuman({ reason: 'off_hours' });
    if (existing && Number(row.due_ms) <= received) return sendToHuman({ reason: 'timeout' });
    if (occurrence > now + 1000 || (existing && occurrence < Number(row.last_ms))) {
      await metric(conn, row, 'out_of_order', 'stale_event');
      return created
        ? sendToHuman({ reason: 'stale_event' })
        : { handled: true, queueChanged: false };
    }

    if (!graph) return sendToHuman({ reason: 'configuration_unavailable' });
    let next;
    if (created) {
      if (msg.message_type !== 'chat' || (!graph.triage && !selection(msg.body_text)))
        return sendToHuman({ reason: graph.triage ? 'media' : 'manual_review' });
      next = await progress(conn, graph, null, null, now, { agendaLookup });
    } else {
      if (graph.triage && msg.message_type !== 'chat') return sendToHuman({ reason: 'media' });
      const state = row.draft_variables
        ? { ...row, variables: JSON.parse(row.draft_variables) }
        : row;
      next = await progress(
        conn,
        graph,
        state,
        msg.message_type === 'chat' ? msg.body_text : null,
        now,
        { agendaLookup },
      );
    }
    const outbound = next.text || next.messages?.join('\n');
    if (!outbound) return sendToHuman(next);
    const result = await simulatedReply(conn, enqueueReply, {
      text: outbound,
      key: 'journey:' + msg.id,
      mode: deliveryMode,
    });
    if (result !== 'simulated')
      return sendToHuman({ reason: result === 'blocked' ? 'send_blocked' : 'send_failed' });
    if (!next.text) return sendToHuman(next);
    if (graph.schemaVersion >= 2 && next.variables)
      await query(conn, 'UPDATE app_journey_sessions SET draft_variables=? WHERE queue_id=?', [
        JSON.stringify(next.variables),
        sessionid,
      ]);
    await query(
      conn,
      `UPDATE app_journey_sessions SET node_key=?,attempts=?,steps=?,last_ms=?,due_ms=? WHERE queue_id=?`,
      [
        next.node,
        next.attempts,
        next.steps,
        occurrence,
        now + graph.idleMinutes * 60000,
        sessionid,
      ],
    );
    if (created)
      await query(conn, 'UPDATE tab_filain SET status=? WHERE sessionBotCcs=?', [
        automationQueueStatus,
        sessionid,
      ]);
    return { handled: true, queueChanged: false };
  }

  async function expire(db) {
    return transaction(db, async (conn) => {
      const rows = await query(
        conn,
        `SELECT j.* FROM app_journey_sessions j
        JOIN tab_filain q ON q.sessionBotCcs=j.queue_id
        WHERE j.state='automation' AND j.due_ms<=${nowMs}
        ORDER BY j.due_ms LIMIT 100 FOR UPDATE`,
      );
      for (const row of rows)
        await handoff(conn, row, {
          reason: 'timeout',
          graph: await version(conn, row.scope, row.version),
          online,
        });
      return rows.length;
    });
  }
  return { respond, expire };
}

async function release(conn, row, actor) {
  // Release all earlier holds for this inbox address. The assigned conversation still wins.
  await query(
    conn,
    "UPDATE app_journey_sessions SET state='released' WHERE address_key=? AND state='human'",
    [row.address_key],
  );
  await recordAudit(conn, actor.id, 'released', row.queue_id);
}

module.exports = { createEngine, handoff, release, requestReason, mode, closed };
