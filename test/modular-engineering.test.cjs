'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { createAccounts } = require('../src/modules/identity');
const { createMediaService, createReadModel, conversations } = require('../src/modules/messaging');
const { parseTimestamp } = require('../src/platform/dates');
const { dates } = require('../src/modules/reporting');
const { inspectArchitecture } = require('../scripts/check-architecture.cjs');
const manager = { id: 'manager', nome: 'Gestor', perfil: 1 },
  operator = { id: 'operator', nome: 'Atendente', perfil: 3 };
function transactional(handler) {
  let rollbacks = 0,
    commits = 0;
  const connection = {
    query(sql, params, callback) {
      try {
        callback(null, handler(sql, params, connection));
      } catch (error) {
        callback(error);
      }
    },
    beginTransaction: (cb) => cb(),
    commit(cb) {
      commits++;
      cb();
    },
    rollback(cb) {
      rollbacks++;
      cb();
    },
    release() {},
  };
  return {
    pool: { getConnection: (cb) => cb(null, connection) },
    connection,
    rollbacks: () => rollbacks,
    commits: () => commits,
  };
}
test('the source graph has no cycles, legacy imports, private cross-module imports or SQL in adapters', () => {
  const result = inspectArchitecture();
  assert.ok(result.files > 50);
  assert.deepEqual(result.violations, []);
});
test('account use cases enforce manager access independently of Socket.IO', async () => {
  let writes = 0;
  const accounts = createAccounts({
    repository: { create: () => writes++ },
    hashPassword: async () => 'encoded',
  });
  await assert.rejects(
    accounts.create(operator, { perfil: 3, nome: 'Pessoa', usuario: 'pessoa', senha: 'senha' }),
    { code: 'FORBIDDEN' },
  );
  await assert.rejects(
    accounts.create(manager, { perfil: 9, nome: 'Pessoa', usuario: 'pessoa', senha: 'senha' }),
    { code: 'VALIDATION' },
  );
  assert.equal(writes, 0);
});
test('account edit and session revocation use the same transaction and roll back on failure', async () => {
  const statements = [];
  const database = transactional((sql) => {
    statements.push(sql);
    if (sql.startsWith('SELECT')) return [{ id: 'target' }];
    if (sql.startsWith('DELETE')) throw Error('SESSION_REVOKE_FAILED');
    return { affectedRows: 1 };
  });
  const accounts = createAccounts({ database: database.pool });
  await assert.rejects(
    accounts.update(manager, {
      id: 'target',
      pwd: false,
      perfil: 3,
      nome: 'Pessoa',
      usuario: 'pessoa',
      userLock: 1,
    }),
    /SESSION_REVOKE_FAILED/,
  );
  assert.equal(database.rollbacks(), 1);
  assert.equal(database.commits(), 0);
  assert.ok(statements.some((sql) => sql.includes('FOR UPDATE')));
});
test('media authorization is checked under the row lock and never queues an unauthorized message', async () => {
  let sends = 0;
  const database = transactional(() => [{ sessionid: 'session', fkto: 'someone-else' }]);
  const send = createMediaService({
    database: database.pool,
    cdn: 'https://example.test/',
    channel: { infraMobile: '5500000000000' },
    enqueue: async () => {
      sends++;
    },
  });
  await assert.rejects(
    send(operator, {
      mobile: '5500000000001',
      type: 'document',
      hashfile: 'sample.PDF',
      clientMessageId: 'command-media-000001',
    }),
    { code: 'FORBIDDEN' },
  );
  assert.equal(sends, 0);
  assert.equal(database.rollbacks(), 1);
});
test('media send intent and history share one connection and fail atomically', async () => {
  const database = transactional((sql) => {
    if (sql.includes('FROM tab_logs')) return [];
    if (sql.startsWith('SELECT'))
      return [{ sessionid: 'session', fkto: operator.id, fkname: operator.nome, name: 'Contato' }];
    throw Error('HISTORY_FAILED');
  });
  let caption;
  const send = createMediaService({
    database: database.pool,
    cdn: 'https://example.test/',
    channel: { infraMobile: '5500000000000' },
    enqueue: async (connection, request, key) => {
      assert.equal(connection, database.connection);
      assert.equal(key.length, 64);
      caption = request.body.messages[0].file.caption;
      return { body: JSON.stringify([{ message_id: 'media-id' }]) };
    },
  });
  await assert.rejects(
    send(operator, {
      mobile: '5500000000001',
      type: 'document',
      hashfile: 'sample.PDF',
      descfile: 'Legenda',
      clientMessageId: 'command-media-000001',
    }),
    /HISTORY_FAILED/,
  );
  assert.equal(caption, 'Legenda');
  assert.equal(database.rollbacks(), 1);
  assert.equal(database.commits(), 0);
});
test('history uses placeholders even for untrusted legacy session identifiers', async () => {
  const calls = [],
    session = "session' OR 1=1 --";
  const reads = createReadModel({
    query(sql, params, callback) {
      calls.push({ sql, params });
      callback(
        null,
        sql.startsWith('SELECT sessionid,dtin')
          ? [{ sessionid: session, sessionBot: 'bot-session', sessionBotCcs: null }]
          : [],
      );
    },
  });
  await reads.history(manager, 'valid-session');
  const history = calls.find((call) => call.sql.includes('FROM tab_logs'));
  assert.ok(history.sql.includes('IN (?,?)'));
  assert.ok(!history.sql.includes(session));
  assert.deepEqual(history.params, [session, 'bot-session']);
});
test('supervisor conversation flags cannot bypass the domain permission check', async () => {
  await assert.rejects(conversations.close(null, operator, {}, true), { code: 'FORBIDDEN' });
  await assert.rejects(conversations.transfer(null, operator, { targetId: 'target' }, true), {
    code: 'FORBIDDEN',
  });
});
test('dates reject impossible days, rollover times and reversed ranges', () => {
  for (const value of [
    '2026-02-29',
    '2024-02-30',
    '2026-04-31',
    '2026-10-27 24:01:00',
    '2026-10-27 12:60:00',
  ])
    assert.equal(parseTimestamp(value), null, value);
  assert.notEqual(parseTimestamp('2024-02-29'), null);
  assert.equal(dates('2024-02-29', '2024-02-29').length, 2);
  assert.throws(() => dates('2026-02-31', '2026-03-01'), { code: 'INVALID_DATES' });
  assert.throws(() => dates('2026-10-28', '2026-10-27'), { code: 'INVALID_DATES' });
});
test('frontend transport returns one socket for multiple controllers and reconnections', () => {
  const dom = new JSDOM('', { runScripts: 'outside-only' }),
    window = dom.window;
  let connections = 0;
  const socket = { connected: true };
  window.io = {
    connect() {
      connections++;
      return socket;
    },
  };
  require('./helpers/browser.cjs').installTransport(window);
  assert.equal(window.LMTransport.getSocket(), socket);
  socket.connected = false;
  assert.equal(window.LMTransport.getSocket(), socket);
  socket.connected = true;
  assert.equal(window.LMTransport.getSocket(), socket);
  assert.equal(connections, 1);
  window.close();
});

test('a password change or account deactivation during login prevents session creation', async () => {
  const { createSession } = require('../src/modules/identity/session-repository');
  for (const changed of [
    { senha: 'new-hash', status: 1 },
    { senha: 'old-hash', status: 0 },
    { senha: 'old-hash', status: 1, bloqueado: 'sim' },
  ]) {
    let writes = 0;
    const database = transactional((sql) => {
      if (sql.startsWith('SELECT')) return [{ id: 'operator', perfil: 3, ...changed }];
      writes++;
      return {};
    });
    await assert.rejects(
      createSession(database.pool, {
        verifiedUser: { id: 'operator', senha: 'old-hash' },
        application: 3,
        tokenHash: 'token',
        expiresAt: new Date(),
      }),
      { code: 'UNAUTHENTICATED' },
    );
    assert.equal(writes, 0);
    assert.equal(database.rollbacks(), 1);
  }
});

test('auth rate limits isolate account failures while retaining a separate IP ceiling', () => {
  const auth = require('../src/modules/identity').createAuth({});
  for (let attempt = 0; attempt < 10; attempt++) auth.rateLimit('account:ip:first');
  assert.throws(() => auth.rateLimit('account:ip:first'), { code: 'RATE_LIMIT' });
  assert.doesNotThrow(() => auth.rateLimit('account:ip:second'));
  for (let attempt = 0; attempt < 100; attempt++) auth.rateLimit('ip:ip', 100);
  assert.throws(() => auth.rateLimit('ip:ip', 100), { code: 'RATE_LIMIT' });
});
