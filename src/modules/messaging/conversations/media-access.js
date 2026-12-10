'use strict';
const { query } = require('../../../platform/database');
const { isSupervisor } = require('../../../platform/security');
async function canReadMedia(database, actor, id, owner) {
  if (isSupervisor(actor) || owner === actor.id) return true;
  const rows = await query(
    database,
    `SELECT l.id FROM tab_logs l
     LEFT JOIN tab_atendein a ON a.sessionid=l.sessionid
     LEFT JOIN tab_encerrain e ON e.sessionid=l.sessionid
     WHERE l.msgurl=? AND (a.fkto=? OR e.fkto=?) LIMIT 1`,
    ['/api/channel-media/' + id, actor.id, actor.id],
  );
  return rows.length > 0;
}
module.exports = { canReadMedia };
