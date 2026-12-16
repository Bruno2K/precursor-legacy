'use strict';
const { query, transaction } = require('../../platform/database');
const { fail, isSupervisor } = require('../../platform/security');
function allowsApplication(user, application) {
  const role = Number(user.perfil);
  switch (Number(application)) {
    case 2:
      return isSupervisor(user);
    case 3:
      return [1, 2, 3].includes(role);
    case 4:
      return role === 4;
    default:
      return false;
  }
}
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
      !allowsApplication(current, application)
    )
      throw fail('UNAUTHENTICATED');
    if (Number(current.perfil) === 4) {
      const links = await query(
        connection,
        'SELECT professional_id FROM app_professional_access WHERE user_id=? FOR UPDATE',
        [current.id],
      );
      if (!links.length) throw fail('UNAUTHENTICATED');
    }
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
function lockLiveSessions(conn, hashes) {
  return query(
    conn,
    `SELECT s.token_hash,u.id,u.perfil FROM app_sessions s JOIN tab_usuarios u ON u.id=s.user_id
     WHERE s.token_hash IN (?) AND s.expires_at>UTC_TIMESTAMP() AND u.status=1
       AND LOWER(u.bloqueado)<>'sim' ORDER BY s.token_hash FOR UPDATE`,
    [hashes],
  );
}

module.exports = { lockLiveSessions, createSession, allowsApplication };
