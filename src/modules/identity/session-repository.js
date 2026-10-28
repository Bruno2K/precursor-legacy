'use strict';
const { query, transaction } = require('../../platform/database');
const { fail, isSupervisor } = require('../../platform/security');
async function createSession(
  database,
  { verifiedUser, application, tokenHash, expiresAt, upgradedPassword },
) {
  return transaction(database, async (connection) => {
    const [current] = await query(connection, 'SELECT * FROM tab_usuarios WHERE id=? FOR UPDATE', [
      verifiedUser.id,
    ]);
    if (
      !current ||
      current.senha !== verifiedUser.senha ||
      Number(current.status) !== 1 ||
      String(current.bloqueado).toLowerCase() === 'sim' ||
      ![1, 2, 3].includes(Number(current.perfil)) ||
      (Number(application) === 2 && !isSupervisor(current))
    )
      throw fail('UNAUTHENTICATED');
    if (upgradedPassword) {
      await query(connection, 'UPDATE tab_usuarios SET senha=? WHERE id=?', [
        upgradedPassword,
        current.id,
      ]);
      await query(connection, 'DELETE FROM app_sessions WHERE user_id=?', [current.id]);
    }
    await query(connection, 'DELETE FROM app_sessions WHERE expires_at<=UTC_TIMESTAMP()');
    await query(
      connection,
      "INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,CONVERT_TZ(?,@@session.time_zone,'+00:00'))",
      [tokenHash, current.id, expiresAt],
    );
    return current;
  });
}
module.exports = { createSession };
