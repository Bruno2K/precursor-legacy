'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { io } = require('socket.io-client'),
  { dbcc, end } = require('../database/dbcc'),
  { query, transaction } = require('../lib/db');
if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw new Error('Teste exclusivo do Docker local isolado.');
let socket, owner, backup;

(async () => {
  const account = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../.local/accounts.json')),
  ).filter((item) => item.perfil === 3)[1];
  [owner] = await query(dbcc, 'SELECT id,tema FROM tab_usuarios WHERE usuario=?', [
    account.usuario,
  ]);
  backup = await query(dbcc, 'SELECT * FROM app_quick_replies WHERE user_id=? ORDER BY position', [
    owner.id,
  ]);
  const [other] = await query(
    dbcc,
    'SELECT id FROM tab_usuarios WHERE perfil=3 AND id<>? LIMIT 1',
    [owner.id],
  );
  const otherBefore = await query(
    dbcc,
    'SELECT * FROM app_quick_replies WHERE user_id=? ORDER BY position',
    [other.id],
  );
  const base = 'http://app:8085',
    login = await fetch(base + '/auth/login', {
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
  const send = (event, payload) =>
    new Promise((resolve, reject) =>
      socket
        .timeout(10000)
        .emit(event, payload, (error, result) => (error ? reject(error) : resolve(result))),
    );
  assert.equal((await send('upd_theme', { tema: 'THM-6' })).ok, true);
  assert.equal(
    (await query(dbcc, 'SELECT tema FROM tab_usuarios WHERE id=?', [owner.id]))[0].tema,
    'THM-6',
  );
  assert.equal((await send('upd_theme', { tema: 'invalid' })).code, 'VALIDATION');
  assert.equal(
    (await query(dbcc, 'SELECT tema FROM tab_usuarios WHERE id=?', [owner.id]))[0].tema,
    'THM-6',
  );
  const questions = [
    { id: 'questioInput1_' + other.id, message: 'Teste 😀' },
    { message: '' },
    { message: 'Terceira posição' },
    { message: '' },
    { message: 'Quinta posição' },
    { message: 'Sexta posição' },
    { message: 'Sétima posição' },
    { message: 'Oitava posição' },
  ];
  assert.equal((await send('ins-questions', { fkid: other.id, questions })).ok, true);
  const saved = await query(
    dbcc,
    'SELECT * FROM app_quick_replies WHERE user_id=? ORDER BY position',
    [owner.id],
  );
  assert.deepEqual(
    saved.map((item) => item.message),
    questions.map((item) => item.message),
  );
  assert.deepEqual(
    await query(dbcc, 'SELECT * FROM app_quick_replies WHERE user_id=? ORDER BY position', [
      other.id,
    ]),
    otherBefore,
  );
  assert.equal(
    (
      await send('ins-questions', {
        questions: [{ message: 'Não pode gravar' }, { message: 'x'.repeat(2001) }],
      })
    ).code,
    'VALIDATION',
  );
  assert.deepEqual(
    (
      await query(dbcc, 'SELECT * FROM app_quick_replies WHERE user_id=? ORDER BY position', [
        owner.id,
      ])
    ).map((item) => item.message),
    questions.map((item) => item.message),
  );
  const cleared = [];
  assert.equal((await send('ins-questions', { questions: cleared })).ok, true);
  assert.equal(
    (
      await query(dbcc, 'SELECT * FROM app_quick_replies WHERE user_id=? ORDER BY position', [
        owner.id,
      ])
    ).filter((item) => item.message.trim()).length,
    0,
  );
  console.info(
    '6 verificações reais: cor persistida, paleta inválida rejeitada, oito respostas com Unicode e vazios, identidade de outro usuário ignorada, validação sem alteração parcial e limpeza de respostas.',
  );
})()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    socket?.disconnect();
    if (owner && backup)
      await transaction(dbcc, async (conn) => {
        await query(conn, 'UPDATE tab_usuarios SET tema=? WHERE id=?', [owner.tema, owner.id]);
        await query(conn, 'DELETE FROM app_quick_replies WHERE user_id=?', [owner.id]);
        for (const item of backup)
          await query(
            conn,
            'INSERT INTO app_quick_replies (user_id,position,message,updated_at) VALUES (?,?,?,?)',
            [item.user_id, item.position, item.message, item.updated_at],
          );
      });
    await end();
  });
