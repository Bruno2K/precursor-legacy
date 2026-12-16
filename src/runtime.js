'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const express = require('express');
const { createAuth } = require('./modules/identity');
const { guardSocket } = require('./realtime/authorization');
const { isSupervisor } = require('./platform/security');
const { query } = require('./platform/database');
const reporting = require('./modules/reporting');
const messaging = require('./modules/messaging').delivery;
const conversations = require('./modules/messaging').conversations;
function createRuntime({
  database,
  externalDatabase = null,
  config = require('./config').loadConfig(),
  closeDatabase = async () => {},
  exportDirectory = path.resolve(__dirname, '../private-exports'),
}) {
  const getInfraMobile = () =>
    require('./integrations/channel-mapping').resolveChannel(
      externalDatabase,
      process.env.CCS_INFRA_MOBILE_LINK,
    );
  const app = express();
  app.disable('x-powered-by');
  app.use(require('./http/errors').requestContext);
  const server = require('node:http').createServer(app);
  const io = new (require('socket.io').Server)(server, { maxHttpBufferSize: config.socketLimit });
  const auth = createAuth(database);
  const professionalSupervision = io.of('/professional-supervision');
  require('./realtime/authenticate').professional(professionalSupervision, auth);
  const workDelivery = require('./realtime/work-delivery').createWorkDelivery(
    database,
    io,
    professionalSupervision,
  );
  const provider = require('./integrations/messaging-requests').provider();
  const channelState = require('./integrations/channel-state');
  const channelDirectory = path.resolve(
    process.env.BAILEYS_DATA_DIR || path.join(exportDirectory, 'whatsapp'),
  );
  const mediaStore = require('./integrations/baileys/media-store').createMediaStore(
    path.join(channelDirectory, 'media'),
  );
  if (provider === 'baileys') channelState.setBaileysNumber('');
  const channel = {
    mobileUid: provider === 'baileys' ? '' : process.env.CCS_MOBILE,
    get infraMobile() {
      return String(this.mobileUid || '').replace('@c.us', '');
    },
    set(value) {
      this.mobileUid = value;
    },
  };
  const account = () => channelState.currentAccount();
  const baileys =
    provider === 'baileys'
      ? require('./integrations/baileys/client').createClient({
          directory: channelDirectory,
          media: mediaStore,
          onMessage: (message) =>
            messaging.receiveBatch(database, [message], 'message', account(), {
              trustedMedia: true,
            }),
          onReceipt: (receipt) => messaging.receiveBatch(database, [receipt], 'ack', account()),
          onAccount: (number) => {
            channelState.setBaileysNumber(number);
            channel.set(number);
          },
        })
      : null;
  if (!path.isAbsolute(exportDirectory)) throw Error('O diretório de exportação deve ser absoluto');
  const cdn = process.env.CCS_CDN_FILE;
  const modules = require('./composition').createModules({ database, channel, cdn, mediaStore });
  require('./realtime/authenticate')(io, auth);
  require('./http/application')({
    app,
    workDelivery,
    io,
    auth,
    database,
    ready: () => query(database, 'SELECT 1 FROM app_sessions LIMIT 1'),
    getInfraMobile,
    channel,
    exportDirectory,
    publicDirectory: path.resolve(__dirname, '../public'),
    requestBodyLimit: config.bodyLimit,
    channelManagement: { auth, database, client: baileys, media: mediaStore, provider },
    exportReqs: require('./http/exports').createExportRouter({
      auth,
      exports: require('./modules/reporting').createLegacyExports(database),
    }),
    ubcApi: require('./http/webhooks').createWebhookRouter({ database, delivery: messaging }),
  });
  const processIncoming = require('./workers/incoming-processor')({
    messaging,
    workDelivery,
    database,
    io,
    readLegacyHoliday: modules.legacyAvailability.holiday,
    sendText: modules.sender.text,
    sendWelcome: modules.sender.welcome,
    journey: require('./modules/messaging').createJourneyEngine({
      enqueueReply: messaging.enqueueJourneyReply,
      routeCoverage: (conn, row, route) =>
        require('./modules/messaging').mappedArrival(conn, row, route, () =>
          require('./realtime/presence').onlineOperatorIds(io),
        ),
      classifyReminder: require('./modules/agenda').reminders.classifyInboxReference,
      channelNumber: () => channel.infraMobile,
    }),
  });
  const worker = require('./workers/message-worker').createMessageWorker({
    applyInbox: () => messaging.applyInbox(database),
    processIncoming,
    deliverOutbox: () => {
      if (baileys && baileys.status().state !== 'connected') return;
      return messaging.deliverOutbox(
        database,
        baileys ? baileys.request : require('./platform/http-client').request,
        { provider, receiptAccount: account() },
      );
    },
    onError: (err, stage) => {
      if (err.code !== 'CONFLICT')
        console.error(JSON.stringify({ event: 'worker_failed', stage, code: err.code || 'ERROR' }));
    },
  });
  const runWorkers = worker.run;
  // Socket Events
  require('./realtime/register-handlers')({
    io,
    workDelivery,
    auth,
    database,
    exportDirectory,
    guardSocket,
    isSupervisor,
    reporting,
    conversations,
    channel,
    modules,
  });

  let starting,
    stopping,
    closing = false;
  function start() {
    if (closing) return Promise.reject(new Error('Runtime is stopping'));
    if (!starting) starting = initialize();
    return starting;
  }
  async function initialize() {
    // Resolve external configuration and database readiness before accepting traffic.
    await query(database, 'SELECT 1 FROM app_inbox LIMIT 1');
    await fs.mkdir(exportDirectory, { recursive: true, mode: 0o700 });
    await fs.access(exportDirectory, constants.W_OK);
    if (provider === 'otima' && process.env.CCS_INFRA_MOBILE_LINK)
      process.env.CCS_MOBILE = await getInfraMobile();
    if (closing) throw new Error('Startup cancelled');
    if (provider === 'otima') channel.set(process.env.CCS_MOBILE);
    await new Promise((resolve, reject) => {
      const failed = (error) => {
        server.removeListener('error', failed);
        reject(error);
      };
      server.once('error', failed);
      server.listen(config.port, config.host, () => {
        server.removeListener('error', failed);
        resolve();
      });
    });
    if (!closing) {
      if (baileys && process.env.LOCAL_TEST_MODE !== 'true') await baileys.resume();
      worker.start();
    }
    global.console.info(
      'Retorna: serviço iniciado. Envios ' +
        (process.env.ENABLE_PROVIDER_SENDS === 'true' ? 'habilitados' : 'desabilitados'),
    );
  }
  function stop() {
    if (stopping) return stopping;
    closing = true;
    stopping = (async () => {
      if (starting) await starting.catch(() => {});
      try {
        await worker.stop();
        try {
          if (baileys) await baileys.stop();
        } finally {
          await new Promise((resolve) => io.close(resolve));
        }
      } finally {
        await closeDatabase();
      }
    })();
    return stopping;
  }
  return { app, server, io, runWorkers, start, stop };
}
module.exports = { createRuntime };
