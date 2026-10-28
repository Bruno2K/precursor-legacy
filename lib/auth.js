'use strict';
// Compatibility adapter for callers that still mount HTTP through createAuth().
const { createAuth: createIdentityAuth } = require('../src/modules/identity/auth');
const { mountAuth } = require('../src/http/auth');
function createAuth(...args) {
  const auth = createIdentityAuth(...args);
  return {
    ...auth,
    mount: (app, bodyParser, onRevoke) => mountAuth(app, { auth, bodyParser, onRevoke }),
  };
}
module.exports = { createAuth };
