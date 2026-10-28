'use strict';
// Compatibility for external scripts; runtime uses the same factory with its auth service.
const database = require('../database/dbcc').dbcc;
module.exports = require('../src/http/exports').createExportRouter({
  auth: require('../src/modules/identity/auth').createAuth(database),
  exports: require('../src/modules/reporting/legacy-exports').createLegacyExports(database),
});
