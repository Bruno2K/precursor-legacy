'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { validateProductionEnvironment } = require('../lib/production-preflight');
const env = {
  NODE_ENV: 'production',
  LOCAL_TEST_MODE: 'false',
  DB_HOST: 'db.internal',
  DB_USER: 'app',
  DB_PASSWORD: 'not-a-real-secret',
  DB_DATABASE: 'larmaria',
  ALLOWED_ORIGINS: 'https://app.example',
  CCS_MOBILE: '5500000000000',
  WEBHOOK_TOKEN: 'x'.repeat(32),
  ENABLE_PROVIDER_SENDS: 'false',
};
test('pré-publicação recusa ambiente local, origem insegura e webhook ausente', () => {
  for (const patch of [
    { LOCAL_TEST_MODE: 'true' },
    { DB_DATABASE: 'larmaria_local' },
    { ALLOWED_ORIGINS: 'http://localhost' },
    { WEBHOOK_TOKEN: '' },
  ])
    assert.throws(() => validateProductionEnvironment({ ...env, ...patch }), /recusada/);
  assert.doesNotThrow(() => validateProductionEnvironment(env));
});
test('envio externo exige contrato e callbacks HTTPS configurados', () => {
  assert.throws(
    () => validateProductionEnvironment({ ...env, ENABLE_PROVIDER_SENDS: 'true' }),
    /OTIMA/,
  );
});
