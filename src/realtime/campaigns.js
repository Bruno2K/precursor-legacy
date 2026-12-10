'use strict';
module.exports = function registerCampaigns({ socket, channel, modules }) {
  const { campaigns, catalog, sender } = modules;
  socket.on('del_mailing', async (input) => {
    await campaigns.cancel(socket.user, input);
    socket.emit('bi-getmailing');
  });
  for (const [event, method] of [
    ['add_template', 'addTemplate'],
    ['upd_template', 'updateTemplate'],
    ['del_template', 'deleteTemplate'],
  ])
    socket.on(event, async (input) => {
      await catalog[method](socket.user, input);
      socket.emit('list_template');
    });
  socket.on('find_template_byid', async (input) =>
    socket.emit('find_template_byid', await catalog.findTemplate(socket.user, input)),
  );
  socket.on('list_template', async () =>
    socket.emit('list_template', await catalog.listTemplates()),
  );
  socket.on('list_template_with_code', async () =>
    socket.emit('list_template_with_code', await catalog.listTemplates(true)),
  );
  socket.on('bi-getmailing', async () =>
    socket.emit('bi-getmailing', JSON.stringify(await campaigns.list())),
  );
  socket.on('bi-mailativo', async () => {
    const rows = await campaigns.list();
    socket.emit('bi-mailativo', rows.length ? JSON.stringify(rows) : '');
  });
  async function start(event, input, mailing) {
    const provider = require('../integrations/messaging-requests').provider();
    if (provider === 'baileys' && mailing)
      throw Object.assign(new Error('Campanhas por lista pertencem ao fluxo da Ótima.'), {
        code: 'VALIDATION',
      });
    const result = await campaigns.start(socket.user, input, {
      mailing,
      channel,
      provider,
      account: require('../integrations/channel-state').currentAccount(),
      sendsEnabled: process.env.ENABLE_PROVIDER_SENDS === 'true',
      sendText: sender.text,
      sendTemplate: sender.template,
      protocol: modules.protocol,
    });
    socket.emit(event, result);
    return result;
  }
  socket.on('bi-atendemail', (input) => start('bi-atendemail', input, true));
  socket.on('bi-callinput', (input) => start('bi-callinput', input, false));
  socket.on('bi-addativo', (input) => campaigns.importContacts(input));
};
