'use strict';
const { query } = require('../../../platform/database');
const { fail, isSupervisor } = require('../../../platform/security');
const LEGACY_ID = 'c102ba05-422c-11ea-8db1-000c290cc03d';
function createLegacyAvailability(database) {
  return {
    holiday: () =>
      query(
        database,
        `SELECT m.texto FROM tab_data_fechado d JOIN tab_msg_fechado m ON m.id=d.fk_msg WHERE d.data=CURRENT_DATE() AND d.status=1 AND m.status=1 LIMIT 1`,
      ),
    read: () => query(database, 'SELECT training FROM tab_treinamento WHERE id=?', [LEGACY_ID]),
    async update(actor, value) {
      if (!isSupervisor(actor)) throw fail('FORBIDDEN');
      if (typeof value !== 'boolean') throw fail('VALIDATION');
      await query(database, 'UPDATE tab_treinamento SET training=? WHERE id=?', [
        String(value),
        LEGACY_ID,
      ]);
    },
  };
}
module.exports = { createLegacyAvailability };
