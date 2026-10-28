'use strict';
const crypto = require('node:crypto');
const { evaluate } = require('./policy');
function createResponder({ enqueue, createTextRequest, recordReply, getChannelMobile }) {
  return async function respond(connection, config, { sessionid: sessionId, mobile, name, now }) {
    const decision = evaluate(config, now);
    if (!decision.closed) return { configured: !!config?.configured, closed: false };
    const request = createTextRequest({ text: decision.message, mobile });
    if (!request) return { configured: true, closed: true, queued: false };
    const idempotencyKey = crypto
      .createHash('sha256')
      .update(
        ['availability', sessionId, decision.reason, decision.date, config.revision].join(':'),
      )
      .digest('hex');
    const result = await enqueue(connection, request, idempotencyKey),
      id = JSON.parse(result.body)[0].message_id;
    const newReply = await recordReply(connection, {
      id,
      sessionId,
      mobile,
      name,
      text: decision.message,
      channelMobile: getChannelMobile(),
    });
    return { configured: true, closed: true, queued: true, newReply, id, text: decision.message };
  };
}
module.exports = { createResponder };
