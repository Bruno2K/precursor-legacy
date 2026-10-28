'use strict';
module.exports = {
  ...require('./service'),
  ...require('./source'),
  ...require('./files'),
  normalize: require('./model').normalize,
  definitions: require('./model').definitions,
};
