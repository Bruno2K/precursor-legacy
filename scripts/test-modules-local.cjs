'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { io } = require('socket.io-client'),
  { dbcc: database, end } = require('../database/dbcc'),
  { query } = require('../src/platform/database');
if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.LOCAL_TEST_MODE !== 'true' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw Error('Teste exclusivo do Docker local isolado.');
const tag = 'ENG-' + crypto.randomBytes(6).toString('hex'),
  session = crypto.randomUUID(),
  phone = '5599' + String(crypto.randomInt(100000000, 999999999)),
  sockets = [];
const accounts = JSON.parse(fs.readFileSync(path.join(__dirname, '../.local/accounts.json'))),
  base = 'http://app:8085';
let accountId;
async function connect(account, application) {
  const response = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fkname: account.usuario, fkpass: account.password, app: application }),
  });
  assert.equal(response.status, 200);
  const user = await response.json(),
    socket = io(base, {
      transports: ['websocket'],
      reconnection: false,
      extraHeaders: { Origin: base, Cookie: response.headers.get('set-cookie').split(';')[0] },
    });
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return { user, socket };
}
function send(socket, event, payload) {
  return new Promise((resolve, reject) =>
    socket
      .timeout(10000)
      .emit(event, payload, (error, result) => (error ? reject(error) : resolve(result))),
  );
}
(async () => {
  try {
    const manager = await connect(
        accounts.find((account) => account.perfil === 1),
        2,
      ),
      operators = accounts.filter((account) => account.perfil === 3);
    const first = await connect(operators[0], 3),
      second = await connect(operators[1], 3);
    assert.equal(
      (
        await send(manager.socket, 'add_agent', {
          nome: tag,
          usuario: tag,
          perfil: 3,
          senha: 'Senha temporaria 123!',
        })
      ).ok,
      true,
    );
    [{ id: accountId }] = await query(database, 'SELECT id FROM tab_usuarios WHERE usuario=?', [
      tag,
    ]);
    assert.equal(
      (
        await send(manager.socket, 'add_agent', {
          nome: tag,
          usuario: tag,
          perfil: 3,
          senha: 'Senha temporaria 123!',
        })
      ).code,
      'CONFLICT',
    );
    const hash = crypto.randomBytes(32).toString('hex');
    await query(
      database,
      'INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
      [hash, accountId],
    );
    assert.equal(
      (
        await send(manager.socket, 'upd_agent', {
          id: accountId,
          pwd: false,
          nome: tag + ' editado',
          usuario: tag,
          perfil: 3,
          userLock: 1,
        })
      ).ok,
      true,
    );
    assert.equal(
      (await query(database, 'SELECT * FROM app_sessions WHERE user_id=?', [accountId])).length,
      0,
    );
    assert.equal(
      (
        await send(first.socket, 'upd_agent', {
          id: accountId,
          pwd: false,
          nome: tag,
          usuario: tag,
          perfil: 3,
          userLock: 1,
        })
      ).code,
      'FORBIDDEN',
    );
    console.info('OK: edição de conta revoga sessões atomicamente e recusa operador');
    await query(
      database,
      'INSERT INTO tab_atendein (sessionid,mobile,name,fkto,fkname) VALUES (?,?,?,?,?)',
      [session, phone, 'Contato fictício', first.user.id, first.user.nome],
    );
    const media = {
      mobile: phone,
      type: 'document',
      hashfile: tag + '.PDF',
      descfile: 'Legenda fictícia — doação\nSegunda linha',
      clientMessageId: crypto.randomUUID(),
    };
    assert.equal((await send(second.socket, 'send_media', media)).code, 'FORBIDDEN');
    const created = await send(first.socket, 'send_media', media);
    assert.equal(created.ok, true);
    assert.equal((await send(first.socket, 'send_media', media)).id, created.id);
    assert.equal(
      (await query(database, 'SELECT id FROM tab_logs WHERE sessionid=?', [session])).length,
      1,
    );
    const [outbox] = await query(database, 'SELECT state,payload FROM app_outbox WHERE id=?', [
      created.id,
    ]);
    assert.equal(outbox.state, 'pending');
    assert.equal(JSON.parse(outbox.payload).messages[0].file.caption, media.descfile);
    const [storedMedia] = await query(
      database,
      'SELECT msgcaption FROM tab_logs WHERE sessionid=?',
      [session],
    );
    assert.equal(storedMedia.msgcaption, media.descfile);
    const assigned = new Promise((resolve) => first.socket.once('bi-atendein', resolve));
    await send(first.socket, 'bi-atendein', {});
    assert.equal(JSON.parse((await assigned).contacts)[0].sessionid, session);
    assert.equal(
      (await send(first.socket, 'send_media', { ...media, descfile: 'Alterada' })).code,
      'CONFLICT',
    );
    assert.equal(
      (await query(database, 'SELECT id FROM tab_logs WHERE sessionid=?', [session])).length,
      1,
    );
    console.info(
      'OK: mídia parametrizada, autorização, metadados, ordenação por atividade, deduplicação e outbox sem envio externo',
    );
    assert.equal((await send(manager.socket, 'del_agent', { id: accountId })).ok, true);
    assert.equal(
      Number(
        (await query(database, 'SELECT status FROM tab_usuarios WHERE id=?', [accountId]))[0]
          .status,
      ),
      0,
    );
    console.info('OK: desativação preserva o registro legado');
  } finally {
    sockets.forEach((socket) => socket.close());
    await query(
      database,
      'DELETE FROM app_outbox WHERE id IN (SELECT id FROM tab_logs WHERE sessionid=?)',
      [session],
    );
    await query(database, 'DELETE FROM tab_logs WHERE sessionid=?', [session]);
    await query(database, 'DELETE FROM tab_atendein WHERE sessionid=?', [session]);
    if (accountId) {
      await query(database, 'DELETE FROM app_sessions WHERE user_id=?', [accountId]);
      await query(database, 'DELETE FROM tab_usuarios WHERE id=?', [accountId]);
    }
    await end();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
