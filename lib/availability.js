'use strict';
const availability = require('../src/modules/messaging/availability');
module.exports = availability.createAvailability({
  enqueue: require('../src/modules/messaging/delivery').enqueue,
});
