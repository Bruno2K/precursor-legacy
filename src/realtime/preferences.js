'use strict';
module.exports = function registerPreferences({ socket, modules }) {
  const { catalog, preferences, quickReplies, legacyAvailability } = modules;
  const reasons = async () => socket.emit('bi-liststa', JSON.stringify(await catalog.reasons()));
  socket.on('bi-liststa', reasons);
  for (const [event, method] of [
    ['add_sta', 'addReason'],
    ['upd_sta', 'updateReason'],
    ['del_sta', 'deleteReason'],
  ])
    socket.on(event, async (input) => {
      await catalog[method](socket.user, input);
      await reasons();
    });
  socket.on('bi-questions', async () =>
    socket.emit('bi-questions', { questions: await quickReplies.read(socket.user) }),
  );
  socket.on('ins-questions', async (input) =>
    socket.emit('bi-questions', { questions: await quickReplies.save(socket.user, input) }),
  );
  socket.on('bi-training', async () => socket.emit('bi-training', await legacyAvailability.read()));
  socket.on('upd_training', (input) => legacyAvailability.update(socket.user, input.bool));
  socket.on('upd_avatar', (input) => preferences.avatar(socket.user, input.avatar));
  socket.on('upd_theme', (input) => preferences.bubbleTheme(socket.user, input.tema));
};
