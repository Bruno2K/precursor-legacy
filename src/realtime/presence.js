'use strict';
function onlineOperatorIds(io) {
  return [
    ...new Set(
      [...io.sockets.sockets.values()]
        .filter((peer) => peer.user && Number(peer.user.perfil) === 3)
        .map((peer) => peer.user.id),
    ),
  ];
}
function operators(io, { includeSessionDetails = false } = {}) {
  const result = [];
  for (const [id, peer] of io.sockets.sockets) {
    if (!peer.user || Number(peer.user.perfil) !== 3) continue;
    result.push({
      fkid: peer.user.id,
      fkname: peer.user.nome,
      fkon: peer.fkon,
      fkstatus: peer.fkstatus,
      fknivel: peer.nivel,
      ...(includeSessionDetails ? { socketid: id, fkip: peer.fkip } : {}),
    });
  }
  return result;
}
module.exports = { onlineOperatorIds, operators };
