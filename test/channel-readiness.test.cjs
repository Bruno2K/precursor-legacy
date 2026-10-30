'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { channelReadiness } = require('../src/integrations/channel-readiness');
test('pilot preparation fails closed with missing contacts, storage or simulator enabled', () => {
  const env = {
    MESSAGING_PROVIDER: 'baileys',
    CCS_MOBILE: '5511999999999',
    ENABLE_PROVIDER_SENDS: 'false',
  };
  assert.equal(channelReadiness(env).configured, false);
  env.BAILEYS_ALLOWED_NUMBERS = '5511888888888';
  env.BAILEYS_DATA_DIR = '/private/whatsapp';
  assert.equal(channelReadiness(env).configured, true);
  assert.equal(channelReadiness(env).sendsEnabled, false);
  env.LOCAL_TEST_MODE = 'true';
  assert.equal(channelReadiness(env).configured, false);
});
test('broker preparation requires complete credentials and HTTPS callbacks without disclosing secrets', () => {
  const env = {
    CCS_MOBILE: '5511999999999',
    ENABLE_PROVIDER_SENDS: 'false',
    OTIMA_TOKEN: 'private-token-example',
    OTIMA_BROKER_CODE: 'private-code',
    OTIMA_CUSTOMER_CODE: 'private-customer',
    PROVIDER_ACCOUNT: 'account',
    WEBHOOK_TOKEN: 'x'.repeat(32),
  };
  for (const key of [
    'OTIMA_TEXT_URL',
    'OTIMA_MEDIA_URL',
    'OTIMA_TEMPLATE_URL',
    'PROVIDER_MESSAGE_CALLBACK',
    'PROVIDER_STATUS_CALLBACK',
  ])
    env[key] = 'https://example.test/' + key;
  const report = channelReadiness(env);
  assert.equal(report.configured, true);
  assert.equal(JSON.stringify(report).includes(env.OTIMA_TOKEN), false);
  assert.equal(JSON.stringify(report).includes(env.WEBHOOK_TOKEN), false);
  env.PROVIDER_MESSAGE_CALLBACK = 'http://example.test';
  assert.equal(channelReadiness(env).configured, false);
});
