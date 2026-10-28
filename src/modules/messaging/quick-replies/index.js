'use strict';
const { fail } = require('../../../platform/errors');
const repository = require('./repository');
async function save(pool, payload) {
  if (
    !Array.isArray(payload.questions) ||
    payload.questions.length > 1000 ||
    payload.questions.some(
      (item) => !item || typeof item.message !== 'string' || item.message.length > 2000,
    ) ||
    Buffer.byteLength(JSON.stringify(payload.questions)) > 50000
  )
    throw fail(
      'VALIDATION',
      'Revise as respostas: até 2000 caracteres por texto e 50 KB por gravação.',
    );
  return repository.replace(pool, payload.fkid, payload.questions);
}
module.exports = { read: repository.read, save };
