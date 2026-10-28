'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const create = require('../src/workers/incoming-processor');
test('processamento isolado entrega só ao responsável e não duplica saudação de conversa existente', async () => {
  const emitted = [],
    sent = [];
  const run = create({
    database: {},
    messaging: {
      processIncoming: async (db, apply) =>
        apply({ active: { fkto: 'operator-1' }, created: false }),
    },
    io: {
      to: (room) => ({ emit: (...event) => emitted.push([room, ...event]) }),
      emit: () => assert.fail('no broadcast'),
    },
    readLegacyHoliday: () => assert.fail('no lookup'),
    sendText: (value) => sent.push(value),
    sendWelcome: (value) => sent.push(value),
  });
  await run();
  assert.equal(emitted[0][0], 'user:operator-1');
  assert.equal(emitted[0][1], 'receive_chat');
  assert.equal(sent.length, 0);
});
test('novo contato recebe fechamento ou boas-vindas, com aviso da fila sem dados pessoais', async () => {
  for (const closed of [true, false]) {
    const emitted = [],
      sent = [];
    await create({
      database: {},
      messaging: {
        processIncoming: async (db, apply) =>
          apply({ created: true, contact_uid: '5511000000000', name: 'Teste' }),
      },
      io: { emit: (...event) => emitted.push(event) },
      readLegacyHoliday: async () => (closed ? [{ texto: 'Fechado' }] : []),
      sendText: async (data) => sent.push(['closed', data]),
      sendWelcome: async (data) => sent.push(['welcome', data]),
    })();
    assert.deepEqual(emitted, [['receive_queue', []]]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], closed ? 'closed' : 'welcome');
  }
});
