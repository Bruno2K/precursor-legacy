'use strict';
require('dotenv').config();
const assert = require('assert/strict'),
  fs = require('fs'),
  crypto = require('crypto'),
  path = require('path');
const { io: client } = require('socket.io-client'),
  { dbcc, end } = require('../database/dbcc'),
  { query } = require('../lib/db'),
  reporting = require('../lib/reporting');
if (
  process.env.DB_DATABASE !== 'larmaria_local' ||
  !(
    (process.env.DB_HOST === '127.0.0.1' && process.env.DB_PORT === '33087') ||
    (process.env.LOCAL_DOCKER === 'true' &&
      process.env.LOCAL_TEST_MODE === 'true' &&
      process.env.DB_HOST === 'database' &&
      process.env.DB_PORT === '3306')
  ) ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw Error('Teste exclusivo do banco local isolado.');
const base = process.env.LOCAL_DOCKER === 'true' ? 'http://app:8085' : 'http://127.0.0.1:8085',
  accounts = JSON.parse(fs.readFileSync(path.join(__dirname, '../.local/accounts.json'))),
  sockets = [],
  results = [];
const fixturePhones = [],
  fixtureSessions = [];
let fixtureProviderId;
async function check(name, fn) {
  await fn();
  results.push({ name, passed: true });
  console.info('OK:', name);
}
async function login(account, app) {
  const res = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fkname: account.usuario, fkpass: account.password, app }),
  });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}
async function connect(cookie) {
  const socket = client(base, {
    transports: ['websocket'],
    forceNode: true,
    forceNew: true,
    reconnection: false,
    extraHeaders: { Origin: base, Cookie: cookie },
  });
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Timeout de conexão')), 5000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('error', reject);
    socket.once('connect_error', reject);
  });
  return socket;
}
function command(socket, event, payload, responseEvent) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (responseEvent) socket.removeListener(responseEvent, onResponse);
      reject(Error('Timeout: ' + event));
    }, 8000);
    function onResponse(data) {
      clearTimeout(timer);
      resolve(data);
    }
    if (responseEvent) socket.once(responseEvent, onResponse);
    socket.emit(event, payload, (ack) => {
      if (!ack.ok) {
        clearTimeout(timer);
        if (responseEvent) socket.removeListener(responseEvent, onResponse);
        reject(Object.assign(Error(event + ': ' + ack.code), { code: ack.code }));
      } else if (!responseEvent) {
        clearTimeout(timer);
        resolve(ack);
      }
    });
  });
}
async function until(fn) {
  for (let i = 0; i < 40; i++) {
    if (await fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw Error('Estado não confirmado no banco');
}
(async () => {
  await check('prontidão com MariaDB real', async () => {
    const r = await fetch(base + '/health/ready');
    assert.equal(r.status, 200);
    const [row] = await query(dbcc, 'SELECT VERSION() AS version');
    assert.match(row.version, /11\.8\.6/);
  });
  const cookies = await Promise.all(accounts.map((a) => login(a, a.perfil === 1 ? 2 : 3)));
  await check('sessão dura oito horas mesmo com banco no fuso -03:00', async () => {
    const [row] = await query(
      dbcc,
      'SELECT TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(),MAX(expires_at)) AS seconds_left FROM app_sessions',
    );
    assert.ok(Number(row.seconds_left) > 28780 && Number(row.seconds_left) <= 28805);
  });
  for (const cookie of cookies) {
    const r = await fetch(base + '/auth/me', { headers: { Cookie: cookie } });
    assert.equal(r.status, 200, 'Sessão HTTP deve ser válida antes do realtime');
  }
  const [manager, first, second] = await Promise.all(cookies.map(connect));
  // Reserve our own older queue entries; never consume the user's local test conversations.
  for (let index = 0; index < 2; index++) {
    let phone;
    do {
      phone = '550000' + String(crypto.randomInt(1000000, 9999999));
    } while (
      (
        await query(
          dbcc,
          'SELECT mobile FROM tab_filain WHERE mobile=? UNION SELECT mobile FROM tab_atendein WHERE mobile=? UNION SELECT mobile FROM tab_encerrain WHERE mobile=?',
          [phone, phone, phone],
        )
      ).length
    );
    fixturePhones.push(phone);
    await query(
      dbcc,
      "INSERT INTO tab_filain(mobile,dtin,name,status,protocolo) VALUES(?,'1990-01-01','Contato fictício da regressão',1,?)",
      [phone, 'REGRESSION-' + crypto.randomUUID()],
    );
  }
  let claims;
  await check('dois operadores retiram contatos distintos em concorrência', async () => {
    claims = await Promise.all([
      command(first, 'bi-answer_new_queue', {}, 'bi-answer_new_queue'),
      command(second, 'bi-answer_new_queue', {}, 'bi-answer_new_queue'),
    ]);
    assert.ok(claims.every((c) => c.sessionid));
    assert.ok(claims.every((c) => fixturePhones.includes(String(c.mobile))));
    fixtureSessions.push(...claims.map((c) => c.sessionid));
    assert.notEqual(claims[0].mobile, claims[1].mobile);
    const rows = await query(
      dbcc,
      'SELECT mobile,COUNT(*) AS n FROM tab_atendein GROUP BY mobile HAVING COUNT(*)>1',
    );
    assert.equal(rows.length, 0);
  });
  await check('operador não envia mensagem de carteira alheia', async () => {
    await assert.rejects(
      command(first, 'send_chat', {
        mobile: claims[1].mobile,
        message: 'Teste',
        clientMessageId: crypto.randomUUID(),
      }),
      { code: 'FORBIDDEN' },
    );
  });
  const clientId = crypto.randomUUID();
  await check('texto repetido produz um único histórico e uma única saída pendente', async () => {
    const payload = {
      mobile: claims[0].mobile,
      message: 'Mensagem fictícia de teste local',
      clientMessageId: clientId,
    };
    await command(first, 'send_chat', payload);
    await command(first, 'send_chat', payload);
    const rows = await query(
      dbcc,
      'SELECT l.id,o.state FROM tab_logs l JOIN app_outbox o ON o.id=l.id WHERE l.sessionid=? AND l.msgtext=?',
      [claims[0].sessionid, payload.message],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].state, 'pending');
  });
  const providerId = (fixtureProviderId = 'local-' + crypto.randomUUID());
  await check('callback autenticado e repetido é persistido uma vez', async () => {
    const payload = [
      {
        message_id: providerId,
        phone: String(claims[0].mobile),
        username: 'Contato fictício',
        payload: { type: 'text', body: 'Resposta fictícia local' },
      },
    ];
    for (let i = 0; i < 2; i++) {
      const r = await fetch(base + '/api/v1/message', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + process.env.WEBHOOK_TOKEN,
        },
        body: JSON.stringify(payload),
      });
      assert.equal(r.status, 200);
    }
    await until(async () => {
      const rows = await query(dbcc, 'SELECT id FROM tab_logs WHERE serialized=?', [providerId]);
      return rows.length === 1;
    });
  });
  await check('ACK fora de ordem não regride leitura para enviado', async () => {
    for (const status of ['lido', 'enviado']) {
      const r = await fetch(base + '/api/v1/updateACK', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + process.env.WEBHOOK_TOKEN,
        },
        body: JSON.stringify([{ message_id: providerId, status }]),
      });
      assert.equal(r.status, 200);
    }
    await until(async () => {
      const rows = await query(
        dbcc,
        'SELECT ack FROM app_receipts WHERE account=? AND provider_id=?',
        [process.env.PROVIDER_ACCOUNT || 'larmaria', providerId],
      );
      return rows.length && rows[0].ack === 3;
    });
  });
  await check('transferência usa destino validado e troca responsável no banco', async () => {
    await command(
      first,
      'bi-transferagent',
      { mobile: claims[0].mobile, fkid: accounts[2].id, fkname: 'Nome forjado' },
      'bi-transferagent',
    );
    const [row] = await query(dbcc, 'SELECT fkto,fkname FROM tab_atendein WHERE sessionid=?', [
      claims[0].sessionid,
    ]);
    assert.equal(row.fkto, accounts[2].id);
    assert.equal(row.fkname, accounts[2].nome);
  });
  await check('encerramento preserva protocolo e move atendimento atomicamente', async () => {
    await command(second, 'bi-close_chat', {
      mobile: claims[0].mobile,
      status: 1,
      codigoDoador: 'LOCAL-001',
      protocolo: 'forjado',
    });
    const rows = await query(dbcc, 'SELECT protocolo FROM tab_encerrain WHERE sessionid=?', [
      claims[0].sessionid,
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].protocolo, claims[0].protocol);
    assert.equal(
      (
        await query(dbcc, 'SELECT sessionid FROM tab_atendein WHERE sessionid=?', [
          claims[0].sessionid,
        ])
      ).length,
      0,
    );
  });
  await check('relatório e métricas executam SQL real e reconciliam totais', async () => {
    const report = await reporting.report(dbcc, { filters: {} }, accounts[0]);
    assert.ok(report.count >= 1);
    const metrics = await reporting.dashboard(dbcc, [accounts[1].id, accounts[2].id]);
    assert.equal(
      metrics.active,
      metrics.assigned_online + metrics.assigned_offline + metrics.unassigned,
    );
    const own = await reporting.report(dbcc, { filters: {} }, accounts[1]);
    assert.ok(own.reportadata.every((r) => r.fkto === accounts[1].id));
  });
  await check('exportação funciona e download exige supervisor', async () => {
    const result = await command(manager, 'bi-report1toxlsx', { filters: {} }, 'bi-report1toxlsx');
    assert.match(result.url, /^\/downloads\//);
    let r = await fetch(base + result.url, { headers: { Cookie: cookies[0] } });
    assert.equal(r.status, 200);
    assert.ok((await r.arrayBuffer()).byteLength > 100);
    r = await fetch(base + result.url, { headers: { Cookie: cookies[1] } });
    assert.equal(r.status, 403);
    r = await fetch(base + result.url);
    assert.equal(r.status, 401);
  });
  await check('nenhuma saída foi enviada ao provedor', async () => {
    const [row] = await query(dbcc, "SELECT COUNT(*) AS n FROM app_outbox WHERE state<>'pending'");
    assert.equal(Number(row.n), 0);
  });
  const directory = path.resolve(__dirname, '../.local');
  fs.writeFileSync(
    path.join(directory, 'testes-banco-real.json'),
    JSON.stringify(
      {
        database:
          process.env.LOCAL_DOCKER === 'true' ? 'MariaDB 11.8.6 Docker' : 'MariaDB 11.8.6 portable',
        passed: results.length,
        results,
        provider_calls: 0,
      },
      null,
      2,
    ),
  );
  console.info(results.length + ' verificações aprovadas com banco real.');
})()
  .catch((e) => {
    console.error('FALHOU:', e.code || e.message || String(e));
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const socket of sockets) socket.close();
    try {
      if (fixtureProviderId) {
        await query(dbcc, 'DELETE FROM app_inbox WHERE payload LIKE ?', [
          '%' + fixtureProviderId + '%',
        ]);
        await query(dbcc, 'DELETE FROM app_receipts WHERE provider_id=?', [fixtureProviderId]);
      }
      if (fixtureSessions.length) {
        await query(
          dbcc,
          'DELETE FROM app_outbox WHERE id IN (SELECT id FROM tab_logs WHERE sessionid IN (?))',
          [fixtureSessions],
        );
        await query(dbcc, 'DELETE FROM app_audit WHERE resource_id IN (?)', [fixtureSessions]);
      }
      if (fixturePhones.length) {
        await query(
          dbcc,
          'DELETE FROM tab_logs WHERE sessionid IN (SELECT sessionid FROM tab_atendein WHERE mobile IN (?) UNION SELECT sessionid FROM tab_encerrain WHERE mobile IN (?))',
          [fixturePhones, fixturePhones],
        );
        for (const table of ['tab_filain', 'tab_atendein', 'tab_encerrain'])
          await query(dbcc, 'DELETE FROM ' + table + ' WHERE mobile IN (?)', [fixturePhones]);
      }
    } finally {
      await end();
    }
  });
