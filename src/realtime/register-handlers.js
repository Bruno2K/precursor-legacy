'use strict';
module.exports = function registerHandlers({
  io,
  workDelivery,
  auth,
  database,
  channel,
  exportDirectory,
  guardSocket,
  isSupervisor,
  reporting,
  conversations,
  modules,
}) {
  io.on('connection', function (socket) {
    guardSocket(socket, auth, database);
    socket.join('user:' + socket.user.id);
    const remaining = Number.isFinite(Number(socket.user.session_seconds_left))
      ? Number(socket.user.session_seconds_left) * 1000
      : new Date(socket.user.session_expires).getTime() - Date.now();
    const expiry = setTimeout(() => socket.disconnect(true), Math.max(1, remaining));
    expiry.unref();
    socket.on('disconnect', () => clearTimeout(expiry));
    let addedUser = false;
    socket.on('bi-auth', async function () {
      throw Object.assign(new Error('Use /auth/login'), { code: 'FORBIDDEN' });
    });
    socket.on('disconnect', async function () {
      if (addedUser) {
        try {
          await modules.accounts.audit(socket.user, 'logout');
        } catch (error) {
          console.error(
            JSON.stringify({ event: 'disconnect_audit_failed', code: error.code || 'ERROR' }),
          );
        }
      }
    });
    socket.on('add user', async function () {
      if (addedUser) return;
      socket.fkid = socket.user.id;
      socket.fkname = socket.user.nome;
      socket.fkon = socket.handshake.time;
      socket.fkip = socket.handshake.address;
      socket.fkstatus = 'Online';
      socket.nivel = isSupervisor(socket.user) ? 'Supervisor' : 'Atendente';
      socket.join('user:' + socket.user.id);

      await modules.accounts.audit(socket.user, 'login');
      addedUser = true;
      socket.emit('login', { numUsers: io.sockets.sockets.size });
    });
    const context = {
      socket,
      io,
      workDelivery,
      auth,
      database,
      channel,
      exportDirectory,
      guardSocket,
      isSupervisor,
      reporting,
      conversations,
      modules,
    };
    for (const register of [
      require('./accounts'),
      require('./conversations'),
      require('./reports'),
      require('./campaigns'),
      require('./preferences'),
    ])
      register(context);
  });
};
