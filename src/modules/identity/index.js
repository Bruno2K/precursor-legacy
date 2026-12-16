'use strict';
module.exports = {
  ...require('./auth'),
  lockLiveSessions: require('./session-repository').lockLiveSessions,
  ...require('./accounts'),
  ...require('./preferences'),
  ...require('./unlock'),
};
