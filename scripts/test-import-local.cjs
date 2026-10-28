'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { io } = require('socket.io-client');
const { dbcc, end } = require(path.join(process.cwd(), 'database/dbcc'));
const { query } = require(path.join(process.cwd(), 'lib/db'));
if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw new Error('Teste exclusivo do Docker local isolado.');
const base = 'http://app:8085';
const commandId = crypto.randomBytes(16).toString('hex');
const phone = '5500000999991';
const id = crypto
  .createHash('sha256')
  .update(commandId + ':' + phone)
  .digest('hex')
  .slice(0, 48);
let socket;
(async () => {
  const [engine] = await query(
    dbcc,
    'SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?',
    ['tab_ativo'],
  );
  assert.equal(engine.ENGINE, 'InnoDB');
  const accounts = JSON.parse(fs.readFileSync(path.join(process.cwd(), '.local/accounts.json')));
  const account = accounts.find((value) => value.perfil === 1);
  const login = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fkname: account.usuario, fkpass: account.password, app: 2 }),
  });
  assert.equal(login.status, 200);
  socket = io(base, {
    transports: ['websocket'],
    extraHeaders: { Origin: base, Cookie: login.headers.get('set-cookie').split(';')[0] },
    reconnection: false,
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  const [template] = await query(
    dbcc,
    'SELECT codigo_template FROM tab_templates WHERE codigo_template IS NOT NULL LIMIT 1',
  );
  const row = {
    commandId,
    telefone: phone,
    nome: 'Teste automatizado de importação',
    banco: '',
    codigoDoador: 'LOCAL-UX',
    filename: 'LOCAL-UX-IMPORT.csv',
    codigo_template: template.codigo_template,
  };
  const send = (rows) =>
    new Promise((resolve, reject) =>
      socket
        .timeout(10000)
        .emit('bi-addativo', rows, (error, result) => (error ? reject(error) : resolve(result))),
    );
  assert.deepEqual(await send([row, row]), { ok: true, received: 2, inserted: 1, skipped: 1 });
  await query(dbcc, 'UPDATE tab_ativo SET status=1 WHERE id=?', [id]);
  assert.deepEqual(await send([row]), { ok: true, received: 1, inserted: 0, skipped: 1 });
  const invalid = await send([{ ...row, banco: 'x'.repeat(51) }]);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'VALIDATION');
  const [count] = await query(dbcc, 'SELECT COUNT(*) AS total FROM tab_ativo WHERE id=?', [id]);
  assert.equal(Number(count.total), 1);
  console.info(
    '5 verificações com MariaDB real: InnoDB, ACK após gravação, repetição no lote, repetição após processamento e rejeição de linha inválida. Sem envio ao provedor.',
  );
})()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    socket?.disconnect();
    await query(dbcc, 'DELETE FROM tab_ativo WHERE id=? AND filename=?', [
      id,
      'LOCAL-UX-IMPORT.csv',
    ]);
    await end();
  });
