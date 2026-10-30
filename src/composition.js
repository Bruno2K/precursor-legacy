'use strict';
const { createAccounts, createPreferences, unlock } = require('./modules/identity');
const {
  createCatalog,
  createCampaigns,
  createReadModel,
  createMediaService,
  createLegacyAvailability,
  quickReplies,
  delivery,
} = require('./modules/messaging');
const { createOperations } = require('./modules/reporting');
const { createSender } = require('./integrations/messaging-sender');
function createModules({ database, channel, cdn, mediaStore }) {
  return Object.freeze({
    accounts: createAccounts({ database }),
    unlockAccount: (actor, input) => unlock(database, actor, input),
    reporting: createOperations(database),
    protocol: () => Promise.resolve(new Date().toISOString().replace(/[-T:.Z]/g, '')),
    preferences: createPreferences(database),
    catalog: createCatalog(database),
    campaigns: createCampaigns(database),
    conversationReads: createReadModel(database),
    sendMedia: createMediaService({
      database,
      enqueue: delivery.enqueue,
      cdn,
      channel,
      mediaStore,
    }),
    legacyAvailability: createLegacyAvailability(database),
    quickReplies: {
      read: (actor) => quickReplies.read(database, actor.id),
      save: (actor, input) => quickReplies.save(database, { ...input, fkid: actor.id }),
    },
    sender: createSender({ database, enqueue: delivery.enqueue }),
  });
}
module.exports = { createModules };
