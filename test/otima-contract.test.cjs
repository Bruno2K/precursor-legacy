'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTemplateRequest } = require('../src/integrations/messaging-requests');
const { normalizeBatch } = require('../src/modules/messaging/delivery');

test('Ótima: modelo, resposta e ACK sintéticos usam o contrato local sem transporte', () => {
  const mobile = '00000000000';
  const account = 'conta-demo';
  const env = {
    OTIMA_TEMPLATE_URL: 'https://broker.example.invalid/templates',
    OTIMA_BROKER_CODE: 'broker-demo',
    OTIMA_CUSTOMER_CODE: account,
    PROVIDER_MESSAGE_CALLBACK: 'https://app.example.invalid/api/v1/message',
    PROVIDER_STATUS_CALLBACK: 'https://app.example.invalid/api/v1/updateACK',
  };
  assert.deepEqual(createTemplateRequest({ mobile, code: 'MODELO-DEMO' }, env), {
    url: env.OTIMA_TEMPLATE_URL,
    body: {
      broker_code: env.OTIMA_BROKER_CODE,
      customer_code: account,
      template_code: 'MODELO-DEMO',
      messages: [
        {
          whatsapp: mobile,
          url_callback_mo: env.PROVIDER_MESSAGE_CALLBACK,
          url_callback_status: env.PROVIDER_STATUS_CALLBACK,
        },
      ],
    },
  });

  const [reply] = normalizeBatch(
    [
      {
        message_id: 'resposta-demo',
        phone: mobile,
        payload: { type: 'text', body: 'Confirmo' },
      },
    ],
    'message',
    account,
  );
  assert.deepEqual(reply, {
    kind: 'message',
    account,
    providerId: 'resposta-demo',
    mobile,
    name: '',
    type: 'chat',
    body: 'Confirmo',
    date: null,
  });

  for (const [value, status] of Object.entries({ erro: 0, falha: 0, entregue: 2, lido: 3 })) {
    assert.deepEqual(
      normalizeBatch([{ message_id: 'saida-demo', status: value }], 'ack', account),
      [{ kind: 'ack', account, providerId: 'saida-demo', status }],
    );
  }
  assert.throws(
    () => normalizeBatch([{ message_id: 'saida-demo', status: 'desconhecido' }], 'ack', account),
    { code: 'VALIDATION' },
  );
  assert.throws(() => normalizeBatch([{ status: 'erro' }], 'ack', account), {
    code: 'VALIDATION',
  });
});
