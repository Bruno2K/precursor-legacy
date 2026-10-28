'use strict';
const { query } = require('../../../platform/database');
const { text } = require('../../../platform/security');
function currentOwner(database, phone, userId) {
  return query(database, 'SELECT sessionid FROM tab_atendein WHERE mobile=? AND fkto=? LIMIT 1', [
    phone,
    userId,
  ]);
}
function historyOwner(database, session, userId, live) {
  const table = live ? 'tab_atendein' : 'tab_encerrain';
  return query(database, `SELECT sessionid FROM ${table} WHERE sessionid=? AND fkto=? LIMIT 1`, [
    text(session, 36),
    userId,
  ]);
}
function transferTarget(database, id) {
  return query(
    database,
    'SELECT id,nome FROM tab_usuarios WHERE id=? AND status=1 AND perfil=3 LIMIT 1',
    [text(id, 36)],
  );
}
module.exports = { currentOwner, historyOwner, transferTarget };
