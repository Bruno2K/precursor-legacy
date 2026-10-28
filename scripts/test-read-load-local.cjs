'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { dbcc, end } = require('../database/dbcc');
const { query } = require('../lib/db');
if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.LOCAL_TEST_MODE !== 'true' ||
  process.env.DB_HOST !== 'database' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw Error('Exclusivo do Docker local isolado.');
const base = 'http://app:8085';
let socket;
async function sample(name, total, concurrency, operation) {
  let next = 0;
  const times = [];
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < total) {
        const index = next++;
        const start = performance.now();
        await operation(index);
        times.push(performance.now() - start);
      }
    }),
  );
  times.sort((a, b) => a - b);
  return {
    name,
    requests: times.length,
    concurrency,
    p50_ms: Math.round(times[Math.ceil(times.length * 0.5) - 1] * 100) / 100,
    p95_ms: Math.round(times[Math.ceil(times.length * 0.95) - 1] * 100) / 100,
    max_ms: Math.round(times.at(-1) * 100) / 100,
    errors: 0,
  };
}
(async () => {
  const account = JSON.parse(fs.readFileSync(path.join(__dirname, '../.local/accounts.json'))).find(
    (a) => a.perfil === 1,
  );
  const login = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fkname: account.usuario, fkpass: account.password, app: 2 }),
  });
  assert.equal(login.status, 200, 'Login da carga recusado: HTTP ' + login.status);
  const cookie = login.headers.get('set-cookie').split(';')[0],
    results = [];
  results.push(
    await sample('prontidão com consulta ao banco', 100, 10, async () => {
      const res = await fetch(base + '/health/ready');
      assert.equal(res.status, 200);
      await res.arrayBuffer();
    }),
  );
  results.push(
    await sample('sessão autenticada', 60, 10, async () => {
      const res = await fetch(base + '/auth/me', { headers: { Cookie: cookie } });
      assert.equal(res.status, 200);
      await res.arrayBuffer();
    }),
  );
  socket = io(base, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: { Origin: base, Cookie: cookie },
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  results.push(
    await sample(
      'relatório de atendimentos',
      20,
      5,
      (index) =>
        new Promise((resolve, reject) => {
          const requestId = 'load-' + index;
          const timer = setTimeout(() => finish(Error('Timeout de relatório')), 10000);
          function finish(error) {
            clearTimeout(timer);
            socket.off('bi-report1', onResult);
            socket.off('operation_error', onError);
            error ? reject(error) : resolve();
          }
          function onResult(payload) {
            if (payload.requestId === requestId) {
              try {
                assert.ok(Number.isFinite(Number(payload.count)));
                finish();
              } catch (e) {
                finish(e);
              }
            }
          }
          function onError(error) {
            if (error.event === 'bi-report1') finish(Error(error.code));
          }
          socket.on('bi-report1', onResult);
          socket.on('operation_error', onError);
          socket.emit('bi-report1', { requestId, filters: {}, limit: 0 });
        }),
    ),
  );
  const [data] = await query(
    dbcc,
    'SELECT (SELECT COUNT(*) FROM tab_atendein) AS active,(SELECT COUNT(*) FROM tab_encerrain) AS closed,(SELECT COUNT(*) FROM tab_logs) AS messages',
  );
  const result = {
    scope: 'Docker local com fixtures; não representa capacidade de produção.',
    date: new Date().toISOString(),
    data,
    results,
  };
  fs.writeFileSync(
    path.join(__dirname, '../.local/load-check.json'),
    JSON.stringify(result, null, 2),
  );
  console.info(JSON.stringify(result, null, 2));
})()
  .catch((error) => {
    console.error('FALHA:', error.code || error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    socket?.close();
    await end();
  });
