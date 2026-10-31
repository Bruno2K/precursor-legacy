'use strict';
const { fail, mobile } = require('../platform/security');
const otimaText = require('./otima/text-request');
const otima = require('./otima/requests');
const channelState = require('./channel-state');
function provider(env = process.env) {
  const name = env.MESSAGING_PROVIDER || 'otima';
  if (!['otima', 'baileys'].includes(name)) throw fail('VALIDATION', 'Provedor inválido.');
  return name;
}
function createTextRequest(input, env = process.env) {
  return provider(env) === 'baileys'
    ? {
        endpoint: 'BAILEYS_TEXT',
        body: {
          mobile: mobile(input.mobile),
          text: input.text,
          sender: channelState.currentNumber(env),
        },
      }
    : otimaText.createTextRequest(input, env);
}
function createMediaRequest(input, env = process.env) {
  if (provider(env) !== 'baileys') return otima.createMediaRequest(input, env);
  return {
    endpoint: 'BAILEYS_MEDIA',
    body: {
      mobile: mobile(input.mobile),
      file: input.file,
      type: input.type,
      caption: input.caption || '',
      sender: channelState.currentNumber(env),
    },
  };
}
function createTemplateRequest(input, env = process.env) {
  if (provider(env) === 'baileys')
    throw fail(
      'VALIDATION',
      'Neste canal, inicie o teste enviando uma mensagem do telefone do contato. Campanhas e modelos do broker estão indisponíveis.',
    );
  return otima.createTemplateRequest(input, env);
}
function assertConversationChannel(
  conversation,
  env = process.env,
  number = channelState.currentNumber(env),
) {
  const source = String(conversation.origem || '');
  if (
    provider(env) === 'baileys'
      ? !number || source !== 'baileys:' + number
      : source.startsWith('baileys:')
  )
    throw fail(
      'CONFLICT',
      'Atendimento pertence a outro canal. Encerre-o e receba uma nova mensagem no canal atual.',
    );
}
module.exports = {
  assertConversationChannel,
  provider,
  createTextRequest,
  createMediaRequest,
  createTemplateRequest,
};
