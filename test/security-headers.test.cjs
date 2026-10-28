'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { securityHeaders } = require('../src/http/security-headers');
const fs = require('node:fs');
const path = require('node:path');
test('CSP é bloqueante para scripts e permite mídia e posicionamento dos componentes existentes', () => {
  const headers = {};
  securityHeaders()(
    { headers: {}, secure: false },
    { setHeader: (name, value) => (headers[name.toLowerCase()] = value), removeHeader: () => {} },
    () => {},
  );
  const policy = headers['content-security-policy'];
  assert.ok(policy);
  assert.equal(headers['content-security-policy-report-only'], undefined);
  assert.match(policy, /script-src 'self'/);
  assert.match(policy, /script-src-attr 'none'/);
  assert.doesNotMatch(policy, /script-src[^;]*(unsafe-inline|unsafe-eval)/);
  assert.match(policy, /media-src[^;]*blob:/);
  assert.match(policy, /object-src 'none'/);
});
test('páginas próprias não voltam a introduzir scripts ou handlers inline', () => {
  for (const role of ['atendente', 'supervisor'])
    for (const name of fs.readdirSync(path.join(__dirname, '../public', role))) {
      if (!name.endsWith('.html')) continue;
      const html = fs.readFileSync(path.join(__dirname, '../public', role, name), 'utf8');
      assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i, name);
      assert.doesNotMatch(html, /\bon(?:click|change|load|error|submit|keyup)\s*=/i, name);
    }
});
