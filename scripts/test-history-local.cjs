'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { io } = require('socket.io-client');
const { dbcc, end } = require('../database/dbcc'),
  { query } = require('../lib/db');
if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw new Error('Teste exclusivo do Docker isolado.');
const file = path.join(__dirname, '../.local/p2-history-fixtures.json');
let fixture = process.argv.includes('--cleanup') ? JSON.parse(fs.readFileSync(file)) : null,
  socket,
  retain = false;
async function clean() {
  if (!fixture) return;
  assert.match(fixture.tag, /^UXTEST-[a-f0-9]{16}$/);
  await query(
    dbcc,
    'DELETE FROM tab_logs WHERE sessionid IN (SELECT sessionid FROM tab_encerrain WHERE codigoDoador=?)',
    [fixture.tag],
  );
  await query(dbcc, 'DELETE FROM tab_encerrain WHERE codigoDoador=?', [fixture.tag]);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}
(async () => {
  if (process.argv.includes('--cleanup')) {
    await clean();
    console.info('Registros fictícios da conferência removidos.');
    return;
  }
  if (fs.existsSync(file))
    throw new Error('Remova a conferência anterior com --cleanup antes de iniciar outra.');
  fixture = {
    tag: 'UXTEST-' + crypto.randomBytes(8).toString('hex'),
    sessions: Array.from({ length: 45 }, () => crypto.randomUUID()),
  };
  const accounts = JSON.parse(fs.readFileSync(path.join(__dirname, '../.local/accounts.json')));
  const account = accounts.find((value) => value.perfil === 3);
  const [owner] = await query(dbcc, 'SELECT id,nome FROM tab_usuarios WHERE usuario=?', [
    account.usuario,
  ]);
  const [status] = await query(dbcc, 'SELECT id FROM tab_statusen WHERE status=1 LIMIT 1');
  for (const [index, id] of fixture.sessions.entries())
    await query(
      dbcc,
      'INSERT INTO tab_encerrain (sessionid,mobile,name,fkto,fkname,transfer,codigoDoador,protocolo,dtin,dtat,dten,status) VALUES (?,?,?,?,?,0,?,?,NOW(),NOW(),NOW(),?)',
      [
        id,
        '55000008888' + String(index).padStart(2, '0'),
        'Teste UX — contato ' + (index + 1),
        owner.id,
        owner.nome,
        fixture.tag,
        'UX-' + String(index + 1).padStart(3, '0'),
        status.id,
      ],
    );
  await query(
    dbcc,
    'INSERT INTO tab_logs (id,sessionid,msgdir,msgtype,msgtext,fromname) VALUES (?,?,?,?,?,?)',
    [
      crypto.randomUUID(),
      fixture.sessions[0],
      'i',
      'chat',
      'Mensagem fictícia para conferir o histórico.',
      'Contato de teste',
    ],
  );
  const base = 'http://app:8085';
  const login = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fkname: account.usuario, fkpass: account.password, app: 3 }),
  });
  assert.equal(login.status, 200);
  socket = io(base, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: { Origin: base, Cookie: login.headers.get('set-cookie').split(';')[0] },
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  const report = (offset) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Tempo de consulta excedido')), 10000);
      socket.once('bi-report2', (payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
      socket.emit('bi-report2', {
        filters: { codigoDoador: fixture.tag },
        limit: offset,
        requestId: 'page-' + offset,
      });
    });
  const first = await report(0),
    second = await report(20),
    third = await report(40);
  assert.equal(first.count, 45);
  assert.deepEqual(
    [first.reportadata.length, second.reportadata.length, third.reportadata.length],
    [20, 20, 5],
  );
  assert.equal(second.requestId, 'page-20');
  assert.equal(
    new Set(
      [...first.reportadata, ...second.reportadata, ...third.reportadata].map(
        (row) => row.sessionid,
      ),
    ).size,
    45,
  );
  assert.ok(first.reportadata.every((row) => row.fkto === owner.id));
  console.info(
    '4 verificações reais: 45 registros, páginas 20/20/5 sem repetição, correlação da resposta e isolamento da carteira do atendente.',
  );
  if (process.argv.includes('--preview')) {
    fs.writeFileSync(file, JSON.stringify(fixture, null, 2));
    retain = true;
    console.info('Filtro fictício para conferência visual: ' + fixture.tag);
  }
})()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    socket?.disconnect();
    if (!retain) await clean();
    await end();
  });
