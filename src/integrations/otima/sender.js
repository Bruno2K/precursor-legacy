'use strict';
const { createTextRequest } = require('./text-request');
const { createTemplateRequest } = require('./requests');
const { fail } = require('../../platform/errors');
function createSender({ database, enqueue, environment = process.env }) {
  const phone = (value) => String(value || '').replace(/@c\.us$/, '');
  return {
    text(message) {
      const request = createTextRequest(
        { text: message.msg, mobile: phone(message.id) },
        environment,
      );
      if (!request) throw fail('VALIDATION', 'Canal de envio não configurado.');
      return enqueue(message.dbConn || database, request, message.clientMessageId);
    },
    template(message, code) {
      return enqueue(
        message.dbConn || database,
        createTemplateRequest({ mobile: phone(message.id), code }, environment),
        message.clientMessageId,
      );
    },
    welcome(message) {
      return enqueue(
        message.dbConn || database,
        createTemplateRequest(
          { mobile: phone(message.id), code: environment.OTIMA_TEMPLATE_CODE_BEMVINDO_REC },
          environment,
        ),
        message.clientMessageId,
      );
    },
  };
}
module.exports = { createSender };
