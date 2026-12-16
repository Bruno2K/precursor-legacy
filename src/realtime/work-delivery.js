'use strict';
const { transaction } = require('../platform/database');
const { lockLiveSessions } = require('../modules/identity');

// Lock live session records through emission. Revocation changes the same records.
function createWorkDelivery(db, io) {
  async function emit(conn, peers, events) {
    const hashes = [...new Set(peers.map((peer) => peer.user?.token_hash).filter(Boolean))];
    if (!hashes.length) return;
    const rows = await lockLiveSessions(conn, hashes);
    const current = new Map(rows.map((row) => [row.token_hash, row]));
    for (const peer of peers) {
      const user = current.get(peer.user?.token_hash);
      if (
        peer.connected &&
        user?.id === peer.user?.id &&
        Number(user.perfil) === Number(peer.user.perfil)
      )
        for (const event of events) peer.emit(...event);
    }
  }

  function to(peers, events) {
    if (!peers.length) return Promise.resolve();
    return transaction(db, (conn) => emit(conn, peers, events)).catch((error) => {
      console.error(
        JSON.stringify({ event: 'protected_delivery_failed', code: error.code || 'ERROR' }),
      );
    });
  }

  function userPeers(id) {
    return [...io.sockets.sockets.values()].filter((peer) => peer.user?.id === id);
  }

  return {
    socket: (peer, ...events) => to([peer], events),
    user: (id, ...events) => to(userPeers(id), events),
    owner: (conn, id, ...events) => emit(conn, userPeers(id), events),
    queue: (event = 'receive_queue') => to([...io.sockets.sockets.values()], [[event, []]]),
  };
}
module.exports = { createWorkDelivery };
