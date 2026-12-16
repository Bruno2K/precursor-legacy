'use strict';
function disconnectUser(io, id, terminated = false) {
  for (const peer of io.sockets.sockets.values()) {
    if (peer.user?.id !== id) continue;
    if (terminated) peer.emit('force_disconnect');
    peer.disconnect(true);
  }
}
module.exports = function registerAccounts({ socket, io, modules, workDelivery }) {
  const { accounts } = modules;
  const refresh = async () =>
    socket.emit('bi-listagents', JSON.stringify(await accounts.list(socket.user)));
  const blocked = async () =>
    socket.emit('bi-listblock', JSON.stringify(await accounts.blocked(socket.user)));
  socket.on('bi-listagents', refresh);
  socket.on('bi-listblock', blocked);
  socket.on('unblock_agent', async (input) => {
    await modules.unlockAccount(socket.user, input);
    await blocked();
  });
  socket.on('add_agent', async (input) => {
    await accounts.create(socket.user, input);
    await refresh();
  });
  socket.on('upd_agent', async (input) => {
    const id = await accounts.update(socket.user, input);
    disconnectUser(io, id);
    workDelivery.disconnectProfessional({ id });
    await refresh();
  });
  socket.on('del_agent', async (input) => {
    const id = await accounts.deactivate(socket.user, input);
    disconnectUser(io, id, true);
    workDelivery.disconnectProfessional({ id });
    await workDelivery.coverage();
    await refresh();
  });
  socket.on('upd_agent_tracking', (input) => accounts.track(socket.user, input));
  socket.on('check_user_lock', async () =>
    socket.emit('receive_user_lock', await accounts.lock(socket.user)),
  );
  socket.on('update_user_lock', async (input) =>
    socket.emit('receive_user_lock', await accounts.setLock(socket.user, input)),
  );
  socket.on('force_disconnect', async (input) => {
    const target = io.sockets.sockets.get(input.socketid);
    if (target?.user) {
      await accounts.revoke(socket.user, target.user.id);
      target.emit('force_disconnect');
      disconnectUser(io, target.user.id);
    }
  });
};
