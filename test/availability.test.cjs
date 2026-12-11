'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const a = require('../lib/availability');
const configured = () => ({ configured: true, revision: 1, settings: a.defaults() });
function database() {
  let state = { rows: {}, outbox: {}, logs: {}, calendars: {}, legacy: 'true' },
    snapshot,
    breakLegacy = false;
  const conn = {
    query(sql, p, cb) {
      try {
        let result;
        if (sql.includes('GET_LOCK')) result = [{ acquired: 1 }];
        else if (sql.includes('RELEASE_LOCK')) result = [];
        else if (sql.startsWith('SELECT training FROM tab_treinamento'))
          result = state.rows[p[0]]
            ? [{ training: state.rows[p[0]] }]
            : p[0] !== a.CONFIG_ID
              ? [{ training: state.legacy }]
              : [];
        else if (sql.startsWith('SELECT d.data')) result = [];
        else if (sql.startsWith('INSERT INTO tab_treinamento')) {
          state.rows[p[0]] = p[1];
          result = { affectedRows: 1 };
        } else if (sql.startsWith('UPDATE tab_treinamento')) {
          if (p[1] === a.CONFIG_ID) state.rows[p[1]] = p[0];
          else {
            if (breakLegacy) throw Error('DB_FAILED');
            state.legacy = p[0];
          }
          result = { affectedRows: 1 };
        } else if (sql.startsWith('INSERT INTO app_response_calendars')) {
          state.calendars[p[0]] = p[1];
          result = { affectedRows: 1 };
        } else if (sql.startsWith('INSERT INTO app_outbox')) {
          state.outbox[p[1]] ??= { id: p[0], payload_hash: p[4] };
          result = { affectedRows: 1 };
        } else if (sql.startsWith('SELECT id,payload_hash')) result = [state.outbox[p[0]]];
        else if (sql.startsWith('INSERT IGNORE INTO tab_logs')) {
          const exists = !!state.logs[p[0]];
          state.logs[p[0]] = p;
          result = { affectedRows: exists ? 0 : 1 };
        } else throw Error('Unexpected SQL: ' + sql);
        cb(null, result);
      } catch (e) {
        cb(e);
      }
    },
    beginTransaction(cb) {
      snapshot = structuredClone(state);
      cb();
    },
    commit(cb) {
      cb();
    },
    rollback(cb) {
      state = snapshot;
      cb();
    },
    release() {},
  };
  const db = { ...conn, getConnection: (cb) => cb(null, conn) };
  return { db, state: () => state, failLegacy: () => (breakLegacy = true) };
}
test('absence remains disabled before configuration and respects explicit enablement', () => {
  assert.equal(a.evaluate(null).closed, false);
  assert.equal(a.evaluate({ configured: false }).closed, false);
  assert.equal(a.evaluate(configured(), new Date('2026-10-24T18:00:00Z')).closed, false);
});
test('manual absence takes priority over holiday and weekly rules', () => {
  const c = configured();
  c.settings.manual.enabled = true;
  c.settings.manual.message = 'Emergência no escritório';
  c.settings.schedule.enabled = true;
  c.settings.holidaysEnabled = true;
  c.settings.holidays = [{ date: '2026-10-26', name: 'Data especial', message: 'Feriado' }];
  assert.equal(a.evaluate(c, new Date('2026-10-26T15:00:00Z')).message, 'Emergência no escritório');
});
test('hours use the operation timezone with inclusive start and exclusive end', () => {
  const c = configured();
  c.settings.schedule.enabled = true;
  for (const [time, closed] of [
    ['2026-10-26T10:59:00Z', true],
    ['2026-10-26T11:00:00Z', false],
    ['2026-10-26T20:59:00Z', false],
    ['2026-10-26T21:00:00Z', true],
  ])
    assert.equal(a.evaluate(c, new Date(time)).closed, closed, time);
  assert.equal(a.evaluate(c, new Date('2026-10-24T15:00:00Z')).reason, 'weekend');
});
test('holidays work independently of weekly scheduling and override weekends', () => {
  const c = configured();
  c.settings.holidaysEnabled = true;
  c.settings.holidays = [
    { date: '2026-10-24', name: 'Data especial', message: 'Aviso específico' },
  ];
  const result = a.evaluate(c, new Date('2026-10-24T15:00:00Z'));
  assert.equal(result.reason, 'holiday:2026-10-24');
  assert.equal(result.message, 'Aviso específico');
});
test('invalid settings reject malformed days, dates, timezone and overnight intervals', () => {
  for (const change of [
    (c) => (c.schedule.week[0] = null),
    (c) => (c.schedule.week[1].end = '07:00'),
    (c) => (c.schedule.week[1].start = '25:00'),
    (c) => (c.timezone = 'Invalid/Zone'),
    (c) => (c.holidays = [{ date: '2026-02-30', name: 'Inválido' }]),
    (c) => (c.holidays = [null]),
    (c) => (c.manual.enabled = 'true'),
  ]) {
    const c = a.defaults();
    change(c);
    assert.throws(() => a.validate(c), { code: 'VALIDATION' });
  }
});
test('configuration is versioned and stale saves do not overwrite another user', async () => {
  const d = database(),
    settings = a.defaults();
  const saved = await a.save(d.db, settings, 0);
  assert.equal(saved.revision, 1);
  assert.equal(d.state().legacy, 'false');
  assert.deepEqual(d.state().calendars, { 1: null });
  assert.equal((await a.read(d.db)).configured, true);
  await assert.rejects(a.save(d.db, settings, 0), { code: 'CONFLICT' });
  assert.equal((await a.read(d.db)).revision, 1);
});
test('failure while replacing the legacy mode rolls back the entire configuration', async () => {
  const d = database();
  d.failLegacy();
  await assert.rejects(a.save(d.db, a.defaults(), 0), /DB_FAILED/);
  assert.equal(d.state().rows[a.CONFIG_ID], undefined);
  assert.equal(d.state().legacy, 'true');
});
test('automatic replies reuse the outbox and create one log per session, rule, day and revision', async (t) => {
  const previous = process.env.OTIMA_TEXT_URL;
  process.env.OTIMA_TEXT_URL = 'https://provider.example/text';
  t.after(() => {
    if (previous === undefined) delete process.env.OTIMA_TEXT_URL;
    else process.env.OTIMA_TEXT_URL = previous;
  });
  const d = database(),
    c = configured();
  c.settings.manual.enabled = true;
  const input = {
    sessionid: 'session-1',
    mobile: '5500000000001',
    name: 'Fictício',
    now: new Date('2026-10-26T15:00:00Z'),
  };
  const first = await a.respond(d.db, c, input),
    second = await a.respond(d.db, c, input);
  assert.equal(first.newReply, true);
  assert.equal(second.newReply, false);
  assert.equal(first.id, second.id);
  assert.equal(Object.keys(d.state().outbox).length, 1);
  assert.equal(Object.keys(d.state().logs).length, 1);
  await a.respond(d.db, c, { ...input, now: new Date('2026-10-27T15:00:00Z') });
  assert.equal(Object.keys(d.state().outbox).length, 2);
});
test('availability API requires supervisor authentication, same origin and a valid revision', async (t) => {
  const express = require('express'),
    app = express(),
    { mount } = require('../src/http/availability'),
    d = database();
  app.use(express.json());
  mount(app, {
    db: d.db,
    auth: {
      authenticate: async (headers) => {
        if (!headers['x-test-role']) throw Error('missing');
        return { perfil: Number(headers['x-test-role']) };
      },
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  const endpoint = url + '/api/operation-availability';
  const previousOrigins = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = url;
  t.after(() => {
    if (previousOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = previousOrigins;
  });
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, { headers: { 'x-test-role': '3' } })).status, 403);
  const headers = { 'x-test-role': '1', 'Content-Type': 'application/json', Origin: url };
  assert.equal(
    (
      await fetch(endpoint, {
        method: 'PUT',
        headers: { ...headers, Origin: 'https://evil.example' },
        body: '{}',
      })
    ).status,
    403,
  );
  const good = await fetch(endpoint, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ revision: 0, settings: a.defaults() }),
  });
  assert.equal(good.status, 200);
  assert.equal(good.headers.get('cache-control'), 'no-store');
  assert.equal((await good.json()).revision, 1);
  assert.equal(
    (
      await fetch(endpoint, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ revision: 0, settings: a.defaults() }),
      })
    ).status,
    409,
  );
});
