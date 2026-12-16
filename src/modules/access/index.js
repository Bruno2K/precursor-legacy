'use strict';
module.exports = {
  ...require('./decision'),
  profiles: require('./profile-drafts'),
  publication: require('./publication'),
  ...require('./effective'),
};
