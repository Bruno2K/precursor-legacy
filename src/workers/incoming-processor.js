'use strict';
module.exports = function createIncomingProcessor({
  messaging,
  database,
  io,
  readLegacyHoliday,
  sendText,
  sendWelcome,
  journey,
}) {
  return async function processIncoming() {
    return messaging.processIncoming(
      database,
      async (result) => {
        if (result.active) {
          const deliver = (owner) => {
            if (!owner) return;
            io.to('user:' + owner).emit('receive_chat', { ...result, fkto: owner });
            if (result.absence?.newReply) io.to('user:' + owner).emit('receive_queue', []);
          };
          if (messaging.withConversationOwner) {
            await messaging.withConversationOwner(database, result.sessionid, deliver);
          } else deliver(result.active.fkto);
        }
        if (result.guidance?.handled || result.queueChanged) {
          if (result.guidance?.queueChanged || result.queueChanged) io.emit('receive_queue', []);
          return;
        }
        if (!result.created) return;
        io.emit('receive_queue', []);
        if (result.absence?.closed) return;
        const closed = result.absence?.configured ? [] : await readLegacyHoliday();
        if (closed.length)
          await sendText({ id: result.contact_uid + '@c.us', media: 'chat', msg: closed[0].texto });
        else await sendWelcome({ id: result.contact_uid, name: result.name });
      },
      journey ? { journey } : undefined,
    );
  };
};
