'use strict';
require('dotenv').config();
const { loadConfig } = require('./config');
const config = loadConfig();
const databases = require('../database/dbcc');
const runtime = require('./runtime').createRuntime({
  database: databases.dbcc,
  externalDatabase: databases.dbcc_ext,
  config,
  closeDatabase: databases.end,
});
let stopping;
function shutdown(exitCode = 0) {
  if (stopping) return stopping;
  const deadline = setTimeout(() => process.exit(1), 10000);
  deadline.unref();
  stopping = runtime.stop().then(() => {
    clearTimeout(deadline);
    process.exitCode = exitCode;
  });
  return stopping;
}
function fatal(code) {
  console.error(JSON.stringify({ event: code }));
  shutdown(1);
}
process.on('SIGTERM', () => shutdown());
process.on('SIGINT', () => shutdown());
process.on('uncaughtException', () => fatal('fatal_error'));
process.on('unhandledRejection', () => fatal('fatal_rejection'));
runtime.start().catch(() => fatal('startup_failed'));
