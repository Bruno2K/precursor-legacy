'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { hashPassword, tokenHash } = require('../lib/security');
const { io: client } = require('socket.io-client');
test('servidor real: login HTTP, cookie, permissões Socket.IO e revogação no logout', async (t) => {
  const user = {
    id: 'user-1',
    nome: 'Operadora',
    usuario: 'ana',
    senha: await hashPassword('Senha de teste 123'),
    status: 1,
    bloqueado: 'nao',
    perfil: 3,
  };
  const sessions = new Map(),
    db = {
      query(sql, p, cb) {
        if (typeof p === 'function') {
          cb = p;
          p = [];
        }
        let rows = [];
        if (sql.startsWith('SELECT * FROM tab_usuarios WHERE id=')) rows = [user];
        else if (sql.startsWith('SELECT * FROM tab_usuarios WHERE usuario'))
          rows = p[0] === user.usuario ? [user] : [];
        else if (sql.includes('JOIN tab_usuarios')) {
          const session = sessions.get(p[0]);
          rows = session ? [{ ...user, token_hash: p[0], session_expires: session.expires }] : [];
        } else if (sql.startsWith('INSERT INTO app_sessions'))
          sessions.set(p[0], { expires: p[2] });
        else if (sql.startsWith('DELETE FROM app_sessions WHERE token_hash')) sessions.delete(p[0]);
        cb(null, rows);
      },
    };
  Object.assign(db, {
    getConnection: (cb) => cb(null, db),
    beginTransaction: (cb) => cb(),
    commit: (cb) => cb(),
    rollback: (cb) => cb(),
    release() {},
  });
  const { server, io } = require('../appMaria').createRuntime({ database: db });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const previousOrigins = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = base;
  t.after(async () => {
    if (previousOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = previousOrigins;
    await new Promise((resolve) => io.close(resolve));
  });
  let res = await fetch(base + '/auth/me');
  assert.equal(res.status, 401);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('content-security-policy-report-only'), null);
  assert.equal(res.headers.get('referrer-policy'), 'same-origin');
  res = await fetch(base + '/socket.io/socket.io.js');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Socket\.IO v4\./);
  for (const name of Object.keys(require('../lib/browser-assets').files)) {
    res = await fetch(base + '/vendor/' + name);
    assert.equal(res.status, 200, name);
    assert.ok((await res.arrayBuffer()).byteLength > 100, name);
  }
  res = await fetch(base + '/vendor/package.json');
  assert.equal(res.status, 404);
  res = await fetch(base + '/supervisor/assets/js/pixeladmin.min.js');
  assert.equal(res.status, 404);
  res = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fkname: 'ana', fkpass: 'Senha de teste 123', app: 3 }),
  });
  assert.equal(res.status, 403);
  res = await fetch(base + '/api/v1/message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '[]',
  });
  assert.equal(res.status, 401);
  res = await fetch(base + '/exports/closed/json');
  assert.equal(res.status, 401);
  res = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fkname: 'ana', fkpass: 'Senha de teste 123', app: 3 }),
  });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  assert.match(res.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.ok(!(await res.json()).senha);
  assert.ok(sessions.has(tokenHash(cookie.split('=')[1])));
  res = await fetch(base + '/downloads/report00000000-0000-0000-0000-000000000000.xlsx', {
    headers: { Cookie: cookie },
  });
  assert.equal(res.status, 403);
  const socket = client(base, {
    transports: ['websocket'],
    forceNode: true,
    forceNew: true,
    reconnection: false,
    extraHeaders: { Origin: base, Cookie: cookie },
  });
  t.after(() => socket.close());
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
    setTimeout(() => reject(Error('Conexão não concluída')), 4000).unref();
  });
  const forbidden = await new Promise((resolve) =>
    socket.emit('add_agent', { perfil: 1 }, resolve),
  );
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.code, 'FORBIDDEN');
  const forged = await new Promise((resolve) => socket.emit('bi-auth', { fkid: 'admin' }, resolve));
  assert.equal(forged.code, 'FORBIDDEN');
  const disconnected = new Promise((resolve) => socket.once('disconnect', resolve));
  res = await fetch(base + '/auth/logout', {
    method: 'POST',
    headers: { Origin: base, Cookie: cookie },
  });
  assert.equal(res.status, 204);
  await disconnected;
  res = await fetch(base + '/auth/me', { headers: { Cookie: cookie } });
  assert.equal(res.status, 401);
});
