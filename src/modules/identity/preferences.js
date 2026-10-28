'use strict';
const { query } = require('../../platform/database');
const { fail } = require('../../platform/errors');
function createPreferences(database) {
  function actorId(actor) {
    if (!actor?.id) throw fail('UNAUTHENTICATED');
    return actor.id;
  }
  return {
    async avatar(actor, value) {
      const id = actorId(actor);
      if (typeof value !== 'string' || !/^AVT-[1-9]$/.test(value) || value.includes('..'))
        throw fail('VALIDATION', 'Avatar inválido.');
      await query(database, 'UPDATE tab_usuarios SET avatar=? WHERE id=?', [value, id]);
    },
    async bubbleTheme(actor, value) {
      const id = actorId(actor);
      if (!/^THM-[1-6]$/.test(value || '')) throw fail('VALIDATION');
      await query(database, 'UPDATE tab_usuarios SET tema=? WHERE id=?', [value, id]);
    },
  };
}
module.exports = { createPreferences };
