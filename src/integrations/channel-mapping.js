'use strict';
const { query } = require('../platform/database');
async function resolveChannel(database, link) {
  if (!database) throw new Error('External channel mapping is not configured');
  const rows = await query(database, 'SELECT mobile FROM tab_fronts WHERE url=? AND status=1', [
    link,
  ]);
  if (rows.length !== 1) throw new Error('Exactly one active channel mapping is required');
  return String(rows[0].mobile);
}
module.exports = { resolveChannel };
