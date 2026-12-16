'use strict';
const { transaction } = require('../platform/database');
const { lockLiveSessions } = require('../modules/identity');
const { teamWork } = require('../modules/messaging');
const { policyRevision, getEffective, permits } = require('../modules/access');

// Lock live session records through emission. Revocation changes the same records.
function createWorkDelivery(db, io, supervision) {
  async function emit(conn, peers, events, teamId, expectedRevision, capability) {
    if (expectedRevision !== undefined && expectedRevision !== (await policyRevision(conn, true)))
      return;
    const hashes = [...new Set(peers.map((peer) => peer.user?.token_hash).filter(Boolean))];
    if (!hashes.length) return;
    const rows = await lockLiveSessions(conn, hashes);
    const current = new Map(rows.map((row) => [row.token_hash, row]));
    const subscribers =
      teamId && rows.length
        ? new Set(
            (
              await teamWork.queueSubscribers(
                conn,
                teamId,
                rows.map(({ id }) => id),
              )
            ).map(({ id }) => id),
          )
        : null;
    for (const peer of peers) {
      const user = current.get(peer.user?.token_hash);
      if (
        peer.connected &&
        user?.id === peer.user?.id &&
        Number(user.perfil) === Number(peer.user.perfil) &&
        (!teamId || (peer.data.teamWorkTeam === teamId && subscribers?.has(user.id)))
      )
        if (!capability || permits(user, capability, await getEffective(conn, user.id)))
          for (const event of events) peer.emit(...event);
    }
  }

  function to(peers, events, teamId, expectedRevision, capability) {
    if (!peers.length) return Promise.resolve();
    return transaction(db, (conn) =>
      emit(conn, peers, events, teamId, expectedRevision, capability),
    ).catch((error) => {
      console.error(
        JSON.stringify({ event: 'protected_delivery_failed', code: error.code || 'ERROR' }),
      );
    });
  }

  function userPeers(id) {
    return [...io.sockets.sockets.values()].filter((peer) => peer.user?.id === id);
  }

  const peers = () => [...io.sockets.sockets.values()];
  const professionalPeers = () => [...(supervision?.sockets.values() ?? [])];
  const notifyProfessionals = (ids) =>
    to(
      professionalPeers().filter((peer) => ids.includes(peer.user?.id)),
      [['supervision-changed']],
    );
  const queue = (event = 'receive_queue') => to(peers(), [[event, []]]);
  const coverage = (event = 'team-intake-changed') =>
    to(
      peers().filter((peer) => Number(peer.user?.perfil) === 1),
      [[event, []]],
      undefined,
      undefined,
      'coverage.read',
    );
  const team = (teamId) =>
    to(
      peers().filter((peer) => peer.data.teamWorkTeam === teamId),
      [['team-work-changed']],
      teamId,
    );

  async function intake(sessionId) {
    const notice = await teamWork.intakeNotice(db, sessionId);
    if (!notice) return;
    if (!notice.mapped) return queue();
    await Promise.all([coverage('receive_queue'), ...(notice.teamId ? [team(notice.teamId)] : [])]);
  }

  return {
    socket: (peer, ...events) => to([peer], events),
    count: (peer, total, revision) =>
      to([peer], [['sentinel_clients_queue', [{ tabela: 'filain', total }]]], undefined, revision),
    policyChanged: (ids, revision) => {
      const affected = peers().filter((peer) => ids.includes(peer.user?.id));
      for (const peer of affected) peer.data.teamWorkTeam = null;
      return Promise.all([
        to(affected, [['access-policy-changed', { revision }]]),
        notifyProfessionals(ids),
      ]);
    },
    user: (id, ...events) => to(userPeers(id), events),
    owner: (conn, id, ...events) => emit(conn, userPeers(id), events),
    queue,
    team,
    intake,
    coverage,
    disconnectProfessional: ({ id, hash }) => {
      for (const peer of professionalPeers()) {
        if ((id && peer.user?.id === id) || (hash && peer.user?.token_hash === hash))
          peer.disconnect(true);
      }
    },
    accessChanged: (ids) =>
      Promise.all([
        to(
          peers().filter((peer) => ids.includes(peer.user?.id)),
          [['team-work-changed']],
        ),
        notifyProfessionals(ids),
      ]),
  };
}
module.exports = { createWorkDelivery };
