'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  http = require('node:http');
const { request } = require('../lib/http-client');
test('cliente HTTP preserva contrato, rejeita redirecionamento e limita prazo e resposta', async (t) => {
  let followed = 0;
  const server = http.createServer(async (req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/credential-target' });
      res.end();
      return;
    }
    if (req.url === '/credential-target') {
      followed++;
      res.end('should not happen');
      return;
    }
    if (req.url === '/slow') {
      setTimeout(() => res.end('late'), 150);
      return;
    }
    if (req.url === '/large') {
      res.end('x'.repeat(1000));
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ method: req.method, body }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const response = await request({
    url: base,
    method: 'POST',
    body: '{"hello":"local"}',
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(response.body), { method: 'POST', body: '{"hello":"local"}' });
  await assert.rejects(
    request({ url: base + '/redirect', headers: { Authorization: 'local-test-only' } }),
  );
  assert.equal(followed, 0);
  await assert.rejects(request({ url: base + '/slow', timeout: 20 }), { code: 'TIMEOUT' });
  await assert.rejects(request({ url: base + '/large', maxResponseBytes: 100 }), {
    code: 'RESPONSE_TOO_LARGE',
  });
  await assert.rejects(request({ url: 'file:///private' }), { code: 'VALIDATION' });
});
