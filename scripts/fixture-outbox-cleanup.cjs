'use strict';
const { query, transaction } = require('../src/platform/database');

async function clearFixtureOutbox(db, { outboxIds = [], sessionIds = [], queueIds = [] }) {
  if (!outboxIds.length && !sessionIds.length && !queueIds.length) return;
  if (
    !(
      (process.env.DB_HOST === '127.0.0.1' && process.env.DB_PORT === '33087') ||
      (process.env.LOCAL_DOCKER === 'true' &&
        process.env.LOCAL_TEST_MODE === 'true' &&
        process.env.DB_HOST === 'database' &&
        process.env.DB_PORT === '3306')
    ) ||
    process.env.DB_DATABASE !== 'larmaria_local' ||
    process.env.ENABLE_PROVIDER_SENDS !== 'false'
  )
    throw Error('Limpeza exclusiva de fixtures do banco local isolado.');

  await transaction(db, async (conn) => {
    const intakes = [];
    if (sessionIds.length)
      intakes.push(
        ...(await query(conn, 'SELECT queue_id FROM app_response_intakes WHERE session_id IN (?)', [
          sessionIds,
        ])),
      );
    if (queueIds.length)
      intakes.push(
        ...(await query(conn, 'SELECT queue_id FROM app_response_intakes WHERE queue_id IN (?)', [
          queueIds,
        ])),
      );
    const keys = intakes.map(({ queue_id }) => queue_id);
    const jobs = new Set(outboxIds);
    if (sessionIds.length) {
      const logs = await query(
        conn,
        "SELECT id FROM tab_logs WHERE sessionid IN (?) AND msgdir='o'",
        [sessionIds],
      );
      for (const { id } of logs) jobs.add(id);
    }
    if (keys.length) {
      const observed = await query(
        conn,
        'SELECT outbox_id FROM app_response_messages WHERE queue_id IN (?)',
        [keys],
      );
      for (const { outbox_id } of observed) jobs.add(outbox_id);
    }
    if (jobs.size) {
      const ids = [...jobs];
      await query(conn, 'DELETE FROM app_response_messages WHERE outbox_id IN (?)', [ids]);
      await query(conn, 'DELETE FROM app_outbox WHERE id IN (?)', [ids]);
    }
    if (keys.length)
      await query(conn, 'DELETE FROM app_response_intakes WHERE queue_id IN (?)', [keys]);
  });
}

module.exports = { clearFixtureOutbox };
