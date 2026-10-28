'use strict';
// Compatibility for external scripts; runtime composes the factory with its database.
module.exports = require('../src/http/webhooks').createWebhookRouter({
  database: require('../database/dbcc').dbcc,
  delivery: require('../src/modules/messaging/delivery'),
});
