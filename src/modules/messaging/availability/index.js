'use strict';
const policy = require('./policy'),
  repository = require('./repository');
const { createResponder } = require('./service');
const { createTextRequest } = require('../../../integrations/messaging-requests');
function createAvailability({ enqueue }) {
  return {
    ...policy,
    ...repository,
    respond: createResponder({
      enqueue,
      createTextRequest,
      recordReply: repository.recordReply,
      getChannelMobile: () => require('../../../integrations/channel-state').currentNumber(),
    }),
  };
}
module.exports = { ...policy, ...repository, createAvailability };
