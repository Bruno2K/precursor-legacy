'use strict';
// Compatibility entry point for existing launchers and integration tests.
if (require.main === module) require('./src/start');
else module.exports = require('./src/runtime');
