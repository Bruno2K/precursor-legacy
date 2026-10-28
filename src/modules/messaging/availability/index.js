'use strict';
const policy = require('./policy'),
  repository = require('./repository');
const { createResponder } = require('./service');
const { createTextRequest } = require('../../../integrations/otima/text-request');
function createAvailability({ enqueue }) {
  return {
    ...policy,
    ...repository,
    respond: createResponder({
      enqueue,
      createTextRequest,
      recordReply: repository.recordReply,
      getChannelMobile: () => process.env.CCS_MOBILE || '',
    }),
  };
}
module.exports = { ...policy, ...repository, createAvailability };
