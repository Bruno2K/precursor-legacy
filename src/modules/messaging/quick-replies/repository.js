'use strict';
const { query, transaction } = require('../../../platform/database');
function read(db, userId) {
  return query(
    db,
    "SELECT CONCAT('questioInput',position,'_',user_id) AS id,position,message FROM app_quick_replies WHERE user_id=? ORDER BY position",
    [userId],
  );
}
async function replace(pool, userId, questions) {
  return transaction(pool, async (connection) => {
    await query(connection, 'SELECT id FROM tab_usuarios WHERE id=? FOR UPDATE', [userId]);
    await query(connection, 'DELETE FROM app_quick_replies WHERE user_id=?', [userId]);
    for (let index = 0; index < questions.length; index++)
      await query(
        connection,
        'INSERT INTO app_quick_replies (user_id,position,message) VALUES (?,?,?)',
        [userId, index + 1, questions[index].message],
      );
    return read(connection, userId);
  });
}
module.exports = { read, replace };
