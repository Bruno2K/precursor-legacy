'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { optimize, check } = require('../scripts/check-styles.cjs');
const { build } = require('../scripts/build-styles.cjs');
test('limpeza CSS remove somente longhands comprovadamente substituídos no mesmo escopo', () => {
  const result = optimize(
    '.a{color:red;width:10px;padding:3px}.b{color:green}.a{color:blue;width:20px}',
  );
  assert.equal(result.removed, 2);
  assert.match(result.source, /padding:3px/);
  assert.match(result.source, /color:blue/);
  assert.equal(optimize('.a{color:red!important}.a{color:blue}').removed, 0);
  assert.equal(optimize('.a{color:red}.a{color:unsupported-value}').removed, 0);
  assert.equal(optimize('.a{padding:1px;padding:2px}').removed, 0);
  assert.equal(optimize('.a{color:red}@media(max-width:1px){.a{color:blue}}').removed, 0);
  assert.equal(optimize('.a{color:red}@layer other{.a{color:blue}}.a{color:green}').removed, 0);
});
test('fontes CSS por componente e arquivos publicados permanecem sincronizados e válidos', async () => {
  assert.deepEqual(await build({ check: true }), []);
  assert.equal(check().removed, 0);
});
