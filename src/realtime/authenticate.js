'use strict';
const { allowedSocketOrigin, isSupervisor } = require('../platform/security');
module.exports = function authenticateSockets(io, auth) {
  io.use(async (socket, next) => {
    try {
      if (!allowedSocketOrigin(socket.handshake.headers, process.env.ALLOWED_ORIGINS))
        throw new Error('UNAUTHENTICATED');
      socket.user = await auth.authenticate(socket.handshake.headers);
      socket.fkid = socket.user.id;
      socket.fkname = socket.user.nome;
      socket.nivel = isSupervisor(socket.user) ? 'Supervisor' : 'Atendente';
      next();
    } catch (err) {
      console.warn(
        JSON.stringify({ event: 'socket_auth_failed', code: err.code || 'ORIGIN_DENIED' }),
      );
      next(new Error('UNAUTHENTICATED'));
    }
  });
};

// The professional namespace only carries reload notices. It registers no work commands.
module.exports.professional = function authenticateProfessionalSupervision(namespace, auth) {
  namespace.use(async (socket, next) => {
    try {
      if (!allowedSocketOrigin(socket.handshake.headers, process.env.ALLOWED_ORIGINS))
        return next(new Error('UNAUTHENTICATED'));
      socket.user = await auth.authenticateProfessional(socket.handshake.headers);
      next();
    } catch {
      next(new Error('UNAUTHENTICATED'));
    }
  });
};
