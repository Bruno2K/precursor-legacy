'use strict';
const helmet = require('helmet');
function securityHeaders() {
  return helmet({
    referrerPolicy: { policy: 'same-origin' },
    contentSecurityPolicy: {
      directives: {
        upgradeInsecureRequests: null,
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        // Legacy widgets/DataTables position and resize controls via inline styles.
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'", 'https://cdn.ubicuacloud.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        mediaSrc: ["'self'", 'blob:', 'https:'],
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
  });
}
module.exports = { securityHeaders };
