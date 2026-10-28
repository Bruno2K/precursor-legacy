'use strict';
const { query } = require('../../../platform/database');
const { fail, isSupervisor } = require('../../../platform/security');
const { validate } = require('../catalog/validation');
function createCampaigns(database) {
  return {
    list: () => query(database, 'SELECT * FROM tab_ativo ORDER BY nome'),
    async cancel(actor, input) {
      if (!isSupervisor(actor)) throw fail('FORBIDDEN');
      const { id } = validate('del_mailing', input);
      const result = await query(
        database,
        'UPDATE tab_ativo SET status=3 WHERE id=? AND status=0',
        [id],
      );
      if (!result.affectedRows)
        throw fail('CONFLICT', 'Este contato já foi processado ou cancelado. Atualize a lista.');
    },
    importContacts: (input) => require('./import').importContacts(database, input),
    start: (actor, input, options) =>
      require('./outbound').startOutbound(database, actor, input, options),
  };
}
module.exports = { createCampaigns };
