'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const express = require('express');
const { loadConfig } = require('../src/config');
const { requestContext, errorHandler, apiNotFound } = require('../src/http/errors');
const { createMessageWorker } = require('../src/workers/message-worker');

test('configuração recusa limites inválidos e envio externo em ambiente de teste', () => {
  assert.equal(loadConfig({ PORT: '8085', REQUEST_BODY_LIMIT: '2mb' }).socketLimit, 2 * 1024 ** 2);
  for (const env of [
    { PORT: 'x' },
    { REQUEST_BODY_LIMIT: 'infinite' },
    { SOCKET_MAX_HTTP_BUFFER: '999999999' },
    { LOCAL_TEST_MODE: 'true', ENABLE_PROVIDER_SENDS: 'true' },
  ])
    assert.throws(() => loadConfig(env));
});

test('API retorna erros JSON rastreáveis sem expor stack, corpo ou credenciais', async (t) => {
  const app = express();
  app.use(requestContext);
  app.use(express.json({ limit: '100b' }));
  app.post('/echo', (req, res) => res.json(req.body));
  app.get('/failure', () => {
    throw Error('password=must-not-leak');
  });
  app.use('/api', apiNotFound);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  for (const [url, options, status, code] of [
    [
      '/echo',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' },
      400,
      'INVALID_JSON',
    ],
    [
      '/echo',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'x'.repeat(200) }),
      },
      413,
      'PAYLOAD_TOO_LARGE',
    ],
    ['/failure', {}, 500, 'INTERNAL_ERROR'],
    ['/api/missing', {}, 404, 'NOT_FOUND'],
  ]) {
    const response = await fetch(base + url, options),
      data = await response.json();
    assert.equal(response.status, status);
    assert.equal(data.error, code);
    assert.match(data.requestId, /^[a-f0-9-]{36}$/);
    assert.equal(response.headers.get('x-request-id'), data.requestId);
    assert.ok(!JSON.stringify(data).includes('password'));
  }
});

test('worker impede sobreposição, preserva ordem e aguarda operação em andamento ao parar', async () => {
  const calls = [];
  let release;
  const worker = createMessageWorker({
    applyInbox: () => {
      calls.push('inbox');
      return new Promise((resolve) => {
        release = resolve;
      });
    },
    processIncoming: async () => calls.push('incoming'),
    deliverOutbox: async () => calls.push('outbox'),
    onError: () => assert.fail('erro inesperado'),
  });
  const running = worker.run();
  await worker.run();
  assert.deepEqual(calls, ['inbox']);
  let stopped = false;
  const stopping = worker.stop().then(() => {
    stopped = true;
  });
  assert.equal(stopped, false);
  release();
  await running;
  await stopping;
  assert.deepEqual(calls, ['inbox', 'incoming', 'outbox']);
});

test('worker retoma após erro sem bloquear novos ciclos', async () => {
  let attempts = 0;
  const errors = [];
  const worker = createMessageWorker({
    applyInbox: async () => {
      if (++attempts === 1) throw Error('failed');
    },
    processIncoming: async () => {},
    deliverOutbox: async () => {},
    onError: (error) => errors.push(error.message),
  });
  await worker.run();
  await worker.run();
  assert.equal(attempts, 2);
  assert.deepEqual(errors, ['failed']);
});

test('adaptador legado usa dependências explícitas e não instala funções globais', async () => {
  const before = global.runDynamicQuery;
  const first = require('../database/tools')({
    dbcc: {
      query(sql, params, callback) {
        callback(null, [{ source: 'first' }]);
      },
    },
    dbcc_ext: null,
  });
  const second = require('../database/tools')({
    dbcc: {
      query(sql, params, callback) {
        callback(null, [{ source: 'second' }]);
      },
    },
    dbcc_ext: null,
  });
  assert.equal(global.runDynamicQuery, before);
  assert.equal((await first.runDynamicQuery('SELECT 1', []))[0].source, 'first');
  assert.equal((await second.runDynamicQuery('SELECT 1', []))[0].source, 'second');
  await assert.rejects(first.getInfraMobile(), /not configured/);
});

test('runtime factory does not open a listener and start/stop are idempotent', async (t) => {
  const fs = require('node:fs/promises'),
    path = require('node:path'),
    os = require('node:os');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-runtime-'));
  const exportDirectory = path.join(root, 'exports');
  let runtime;
  t.after(async () => {
    await runtime?.stop();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    await fs.rm(root, { recursive: true, force: true });
  });
  const { createRuntime } = require('../src/runtime');
  let closed = 0;
  runtime = createRuntime({
    database: {
      query(_sql, _params, callback) {
        callback(null, []);
      },
    },
    exportDirectory,
    config: loadConfig({ PORT: '0', HOST: '127.0.0.1' }),
    closeDatabase: async () => {
      closed++;
    },
  });
  assert.equal(runtime.server.listening, false);
  await assert.rejects(fs.stat(exportDirectory), { code: 'ENOENT' });
  const first = runtime.start(),
    second = runtime.start();
  assert.equal(first, second);
  await first;
  assert.equal(runtime.server.listening, true);
  assert.equal(runtime.server.listenerCount('error'), 0);
  const stop = runtime.stop();
  assert.equal(stop, runtime.stop());
  await stop;
  assert.equal(closed, 1);
  assert.equal(runtime.server.listening, false);
  await assert.rejects(runtime.start(), /stopping/);
});
