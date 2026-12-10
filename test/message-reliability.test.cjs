'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { createMediaService } = require('../src/modules/messaging/conversations/media');
const { enqueue } = require('../src/modules/messaging/delivery');
const { createMessageWorker } = require('../src/workers/message-worker');

function mediaFixture(t, { failHistory = false } = {}) {
  const previousUrl = process.env.OTIMA_MEDIA_URL;
  process.env.OTIMA_MEDIA_URL = 'https://provider.example/media';
  t.after(() => {
    if (previousUrl === undefined) delete process.env.OTIMA_MEDIA_URL;
    else process.env.OTIMA_MEDIA_URL = previousUrl;
  });
  const state = { outbox: {}, logs: {} };
  let snapshot;
  const connection = {
    beginTransaction(callback) {
      snapshot = structuredClone(state);
      callback();
    },
    commit: (callback) => callback(),
    rollback(callback) {
      Object.assign(state, snapshot);
      callback();
    },
    release() {},
    query(sql, parameters, callback) {
      try {
        let result;
        if (sql.startsWith('SELECT * FROM tab_atendein'))
          result = [{ sessionid: 'session', fkto: 'operator', fkname: 'Ana', name: 'Contato' }];
        else if (sql.startsWith('INSERT INTO app_outbox')) {
          state.outbox[parameters[1]] ??= {
            id: parameters[0],
            payload: parameters[3],
            payload_hash: parameters[4],
          };
          result = {};
        } else if (sql.startsWith('SELECT id,payload_hash')) result = [state.outbox[parameters[0]]];
        else if (sql.startsWith('SELECT sessionid,msgtype'))
          result = state.logs[parameters[0]] ? [state.logs[parameters[0]]] : [];
        else if (sql.startsWith('INSERT IGNORE INTO tab_logs')) {
          if (failHistory) throw Error('HISTORY_FAILED');
          state.logs[parameters[0]] ??= {
            sessionid: parameters[1],
            msgtype: parameters[6],
            msgurl: parameters[7],
            msgcaption: parameters[8],
          };
          result = {};
        } else throw Error('Consulta inesperada: ' + sql);
        callback(null, result);
      } catch (error) {
        callback(error);
      }
    },
  };
  const send = createMediaService({
    database: { getConnection: (callback) => callback(null, connection) },
    enqueue,
    cdn: 'https://cdn.example/',
    channel: { infraMobile: '5500000000000' },
  });
  const payload = {
    mobile: '5511999999999',
    type: 'image',
    hashfile: 'fixture.png',
    clientMessageId: 'media-command-00001',
  };
  return {
    state,
    send: (caption) => send({ id: 'operator', perfil: 3 }, { ...payload, descfile: caption }),
  };
}

test('media caption matches durable intent and history, including Unicode and omitted caption', async (t) => {
  const fixture = mediaFixture(t);
  for (const caption of ['Doação — ação\nSegunda linha', undefined]) {
    // Each case uses a separate transaction state but exercises the real enqueue function.
    fixture.state.outbox = {};
    fixture.state.logs = {};
    await fixture.send(caption);
    const [intent] = Object.values(fixture.state.outbox);
    const [log] = Object.values(fixture.state.logs);
    assert.equal(JSON.parse(intent.payload).messages[0].file.caption, caption || '');
    assert.equal(log.msgcaption, caption || '');
  }
});

test('media caption participates in idempotency and conflicting retry preserves original content', async (t) => {
  const fixture = mediaFixture(t);
  const first = await fixture.send('Original');
  assert.deepEqual(await fixture.send('Original'), first);
  const original = structuredClone(fixture.state);
  await assert.rejects(fixture.send('Alterada'), { code: 'CONFLICT' });
  assert.deepEqual(fixture.state, original);
  assert.equal(Object.keys(fixture.state.outbox).length, 1);
  assert.equal(Object.keys(fixture.state.logs).length, 1);
});

test('media history failure rolls back the real enqueue intent', async (t) => {
  const fixture = mediaFixture(t, { failHistory: true });
  await assert.rejects(fixture.send('Original'), /HISTORY_FAILED/);
  assert.deepEqual(fixture.state, { outbox: {}, logs: {} });
});

test('worker isolates persistent failures in every stage and reports original error and stage', async () => {
  const names = ['applyInbox', 'processIncoming', 'deliverOutbox'];
  for (const failed of names) {
    const calls = [],
      errors = [],
      failure = Error('persistent');
    const worker = createMessageWorker({
      ...Object.fromEntries(
        names.map((name) => [
          name,
          async () => {
            calls.push(name);
            if (name === failed) throw failure;
          },
        ]),
      ),
      onError: (error, stage) => errors.push({ error, stage }),
    });
    await worker.run();
    await worker.run();
    assert.deepEqual(calls, [...names, ...names]);
    assert.deepEqual(errors, [
      { error: failure, stage: failed },
      { error: failure, stage: failed },
    ]);
  }
});

test('worker continues through multiple failures and a failing error observer', async () => {
  for (const observerFails of [false, true]) {
    const calls = [],
      errors = [];
    const worker = createMessageWorker({
      applyInbox: async () => {
        calls.push('inbox');
        throw Error('inbox');
      },
      processIncoming: async () => {
        calls.push('incoming');
        throw Error('incoming');
      },
      deliverOutbox: async () => calls.push('outbox'),
      onError: (error, stage) => {
        errors.push([error.message, stage]);
        if (observerFails) throw Error('observer');
      },
    });
    await worker.run();
    await worker.run();
    assert.deepEqual(calls, ['inbox', 'incoming', 'outbox', 'inbox', 'incoming', 'outbox']);
    assert.deepEqual(errors.slice(0, 2), [
      ['inbox', 'applyInbox'],
      ['incoming', 'processIncoming'],
    ]);
    assert.equal(errors.length, 4);
  }
});

test('worker keeps mutex and waits for remaining stages after an earlier failure', async () => {
  let entered, release;
  const incoming = new Promise((resolve) => {
      entered = resolve;
    }),
    pending = new Promise((resolve) => {
      release = resolve;
    });
  const calls = [];
  const worker = createMessageWorker({
    applyInbox: async () => {
      calls.push('inbox');
      throw Error('failed');
    },
    processIncoming: async () => {
      calls.push('incoming');
      entered();
      await pending;
    },
    deliverOutbox: async () => calls.push('outbox'),
    onError() {},
  });
  const running = worker.run();
  await incoming;
  await worker.run();
  let stopped = false;
  const stopping = worker.stop().then(() => {
    stopped = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, false);
  assert.deepEqual(calls, ['inbox', 'incoming']);
  release();
  await running;
  await stopping;
  assert.deepEqual(calls, ['inbox', 'incoming', 'outbox']);
});
