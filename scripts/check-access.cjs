'use strict';
// This probe runs on the host, not inside a container: internal health is insufficient.
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
(async () => {
  for (const base of ['http://127.0.0.1:8085', 'http://localhost:8085']) {
    const response = await fetch(base + '/health/ready', { signal: AbortSignal.timeout(8000) });
    assert.equal(response.status, 200, base);
    assert.equal((await response.json()).status, 'ready', base);
  }
  const accounts = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../.local/docker-access/accounts.json'), 'utf8'),
  );
  const user = accounts.find((account) => Number(account.perfil) === 1);
  const base = 'http://localhost:8085';
  const response = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fkname: user.usuario, fkpass: user.password, app: 2 }),
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(response.status, 200, 'Login pelo acesso publicado');
  const cookie = response.headers.get('set-cookie').split(';')[0];
  try {
    const identity = await fetch(base + '/auth/me', {
      headers: { Cookie: cookie },
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(identity.status, 200);
    assert.equal((await identity.json()).id, user.id);
  } finally {
    const logout = await fetch(base + '/auth/logout', {
      method: 'POST',
      headers: { Origin: base, Cookie: cookie },
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(logout.status, 204);
  }
  console.info('Acesso pelo computador confirmado: 127.0.0.1, localhost, login e sessão.');
})().catch(() => {
  console.error(
    'O acesso publicado não respondeu corretamente. Confira docker compose ps e os logs do gateway.',
  );
  process.exitCode = 1;
});
