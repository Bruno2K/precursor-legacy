'use strict';
module.exports = function createIncomingProcessor({
  messaging,
  workDelivery,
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
        const queueChanged = () =>
          workDelivery
            ? result.sessionid && result.guidance?.queueChanged
              ? workDelivery.intake(result.sessionid)
              : workDelivery.queue()
            : io.emit('receive_queue', []);
        if (result.active) {
          const deliver = (owner, conn) => {
            if (!owner) return;
            const events = [['receive_chat', { ...result, fkto: owner }]];
            if (result.absence?.newReply) events.push(['receive_queue', []]);
            if (workDelivery) return workDelivery.owner(conn, owner, ...events);
            for (const event of events) io.to('user:' + owner).emit(...event);
          };
          if (messaging.withConversationOwner) {
            await messaging.withConversationOwner(database, result.sessionid, deliver);
          } else deliver(result.active.fkto);
        }
        if (result.guidance?.handled || result.queueChanged) {
          if (result.guidance?.queueChanged || result.queueChanged) await queueChanged();
          return;
        }
        if (!result.created) return;
        await queueChanged();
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
