'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { io } = require('socket.io-client'),
  { dbcc, end } = require('../database/dbcc'),
  { query } = require('../lib/db');
if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw new Error('Teste exclusivo do Docker local isolado.');
const tag = 'ADMIN-' + crypto.randomBytes(8).toString('hex').toUpperCase();
let socket;
(async () => {
  const base = 'http://app:8085';
  const account = JSON.parse(fs.readFileSync(path.join(__dirname, '../.local/accounts.json'))).find(
    (item) => item.perfil === 1,
  );
  const login = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fkname: account.usuario, fkpass: account.password, app: 2 }),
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
  const send = (event, payload) =>
    new Promise((resolve, reject) =>
      socket
        .timeout(10000)
        .emit(event, payload, (error, result) => (error ? reject(error) : resolve(result))),
    );
  const invalid = await send('add_template', { nome_template: tag, texto_template: ' ' });
  assert.equal(invalid.code, 'VALIDATION');
  assert.equal(
    (await query(dbcc, 'SELECT id FROM tab_templates WHERE nome_template=?', [tag])).length,
    0,
  );
  for (const suffix of ['-A', '-B'])
    assert.equal(
      (
        await send('add_template', {
          nome_template: tag + suffix,
          texto_template: 'Mensagem fictícia de teste.',
          image_template: null,
        })
      ).ok,
      true,
    );
  const models = await query(
    dbcc,
    'SELECT id,nome_template FROM tab_templates WHERE nome_template IN (?,?) ORDER BY nome_template',
    [tag + '-A', tag + '-B'],
  );
  assert.equal(models.length, 2);
  assert.equal((await send('upd_template', { id: models[0].id, codigo_template: tag })).ok, true);
  assert.equal(
    (await query(dbcc, 'SELECT codigo_template FROM tab_templates WHERE id=?', [models[0].id]))[0]
      .codigo_template,
    tag,
  );
  const duplicate = await send('upd_template', { id: models[1].id, codigo_template: tag });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'CONFLICT');
  assert.match(duplicate.message, /outro modelo/);
  assert.equal(
    (await query(dbcc, 'SELECT codigo_template FROM tab_templates WHERE id=?', [models[1].id]))[0]
      .codigo_template,
    null,
  );
  assert.equal((await send('add_sta', { descricao: tag, pedido: 0 })).ok, true);
  const [status] = await query(dbcc, 'SELECT id,pedido FROM tab_statusen WHERE descricao=?', [tag]);
  assert.equal(status.pedido, 0);
  assert.equal((await send('upd_sta', { id: status.id, descricao: tag, pedido: 1 })).ok, true);
  assert.equal(
    (await query(dbcc, 'SELECT pedido FROM tab_statusen WHERE id=?', [status.id]))[0].pedido,
    1,
  );
  assert.equal((await send('del_sta', { id: status.id })).ok, true);
  assert.equal(
    (await query(dbcc, 'SELECT status FROM tab_statusen WHERE id=?', [status.id]))[0].status,
    0,
  );
  assert.equal((await send('upd_training', { bool: 'false' })).code, 'VALIDATION');
  assert.equal((await send('del_template', { id: models[0].id })).ok, true);
  assert.equal(
    (await query(dbcc, 'SELECT id FROM tab_templates WHERE id=?', [models[0].id])).length,
    0,
  );
  console.info(
    '8 verificações reais: rejeição sem gravação, criação confirmada, vínculo persistido, conflito de código, classificação zero, edição do motivo, desativação preservando registro e exclusão do modelo fictício. Treinamento global não alterado.',
  );
})()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    socket?.disconnect();
    await query(dbcc, 'DELETE FROM tab_templates WHERE nome_template IN (?,?)', [
      tag + '-A',
      tag + '-B',
    ]);
    await query(dbcc, 'DELETE FROM tab_statusen WHERE descricao=?', [tag]);
    await end();
  });
