'use strict';
module.exports = function createIncomingProcessor({
  messaging,
  database,
  io,
  readLegacyHoliday,
  sendText,
  sendWelcome,
}) {
  return async function processIncoming() {
    return messaging.processIncoming(database, async (result) => {
      if (result.active)
        io.to('user:' + result.active.fkto).emit('receive_chat', {
          ...result,
          fkto: result.active.fkto,
        });
      if (result.absence?.newReply && result.active)
        io.to('user:' + result.active.fkto).emit('receive_queue', []);
      if (!result.created) return;
      io.emit('receive_queue', []);
      if (result.absence?.closed) return;
      const closed = result.absence?.configured ? [] : await readLegacyHoliday();
      if (closed.length)
        await sendText({ id: result.contact_uid + '@c.us', media: 'chat', msg: closed[0].texto });
      else await sendWelcome({ id: result.contact_uid, name: result.name });
    });
  };
};
