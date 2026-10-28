'use strict';
// Compatibility facade for operational scripts. New adapters use composed module APIs.
const { query } = require('../src/platform/database');
const { createReadModel } = require('../src/modules/messaging/conversations/read-model');
const { createCatalog } = require('../src/modules/messaging/catalog');
const { createSender } = require('../src/integrations/otima/sender');
const { resolveChannel } = require('../src/integrations/channel-mapping');
function createTools({ dbcc: database, dbcc_ext: externalDatabase }) {
  const reads = createReadModel(database),
    catalog = createCatalog(database);
  const sender = createSender({
    database,
    enqueue: require('../src/modules/messaging/delivery').enqueue,
  });
  return {
    log() {},
    getProtocol: () => Promise.resolve(new Date().toISOString().replace(/[-T:.Z]/g, '')),
    runDynamicQuery: (sql, parameters = []) => query(database, sql, parameters),
    getInfraMobile: () => resolveChannel(externalDatabase, process.env.CCS_INFRA_MOBILE_LINK),
    getAtendein: async () => JSON.stringify(await reads.all()),
    getAtendeinById: ([session]) => reads.bySession(session),
    getLogsById: ([session]) => reads.sessionLogs(session),
    getStausEnc: async () => JSON.stringify(await catalog.reasons()),
    getTemplates: (code) => catalog.templatesByCode(code),
    insertQuestions: (payload) =>
      require('../src/modules/messaging/quick-replies').save(database, payload),
    sendExtensionMessage: sender.text,
    sendExtensionTemplateMessageCustom: sender.template,
    sendExtensionTemplateMessageBemVindoRec: sender.welcome,
  };
}
module.exports = createTools;
