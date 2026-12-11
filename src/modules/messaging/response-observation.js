'use strict';
const { query } = require('../../platform/database');

function snapshotCalendar(config) {
  if (!config?.configured) return null;
  const { timezone, schedule, holidays, holidaysEnabled, manual } = config.settings;
  if (!schedule.enabled && !manual.enabled) return null;
  const minute = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  return JSON.stringify({
    zone: timezone,
    closed: manual.enabled,
    hours: schedule.week
      .filter((day) => day.enabled)
      .map((day) => ({
        weekday: day.day || 7,
        startMinute: minute(day.start),
        endMinute: minute(day.end),
      })),
    holidays: holidaysEnabled ? holidays.map(({ date }) => date) : [],
  });
}

async function observeIntake(conn, queueId, enteredMs, config) {
  const [recorded] = await query(
    conn,
    `SELECT calendar FROM app_response_calendars WHERE effective_ms<=?
      ORDER BY effective_ms DESC,revision DESC LIMIT 1`,
    [enteredMs],
  );
  // A logged first change after intake cannot describe the time before it. The batch may
  // already have read that newer policy, so use it only when its effective time is known.
  const [later] =
    !recorded && config?.configured
      ? await query(conn, 'SELECT effective_ms FROM app_response_calendars WHERE revision=?', [
          config.revision,
        ])
      : [];
  const calendar = recorded ? recorded.calendar : later ? null : snapshotCalendar(config);
  return query(
    conn,
    'INSERT INTO app_response_intakes (queue_id,entered_ms,work_calendar) VALUES (?,?,?)',
    [queueId, enteredMs, calendar],
  );
}

function observeCalendar(conn, next) {
  return query(
    conn,
    `INSERT INTO app_response_calendars (revision,effective_ms,calendar)
    VALUES (?,TIMESTAMPDIFF(MICROSECOND,'1970-01-01',UTC_TIMESTAMP(3)) DIV 1000,?)`,
    [next.revision, snapshotCalendar({ configured: true, ...next })],
  );
}

function claimIntake(conn, queueId, sessionId) {
  return query(
    conn,
    'UPDATE app_response_intakes SET session_id=? WHERE queue_id=? AND session_id IS NULL',
    [sessionId, queueId],
  );
}

function observeMessage(conn, conversationKey, outboxId, origin, queued = false) {
  const column = queued ? 'queue_id' : 'session_id';
  return query(
    conn,
    `INSERT INTO app_response_messages (outbox_id,queue_id,origin)
     SELECT ?,i.queue_id,? FROM app_response_intakes i WHERE i.${column}=?
     ON DUPLICATE KEY UPDATE outbox_id=app_response_messages.outbox_id`,
    [outboxId, origin, conversationKey],
  );
}

module.exports = { observeIntake, claimIntake, observeMessage, observeCalendar };
