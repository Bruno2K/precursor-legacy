'use strict';
const crypto = require('node:crypto');
const { createSession, allowsApplication } = require('./session-repository');
const { query } = require('../../platform/database');
const {
  fail,
  hashPassword,
  verifyPassword,
  tokenHash,
  cookieToken,
  publicUser,
} = require('../../platform/security');
function createAuth(db, { now = () => Date.now(), ttlMs = 8 * 60 * 60 * 1000 } = {}) {
  const attempts = new Map();
  function rateLimit(key, limit = 10) {
    const time = now();
    for (const [k, v] of attempts) if (v.until <= time) attempts.delete(k);
    if (!attempts.has(key) && attempts.size >= 10000)
      throw fail('RATE_LIMIT', 'Tente novamente mais tarde');
    const entry = attempts.get(key) || { count: 0, until: time + 15 * 60 * 1000 };
    attempts.set(key, entry);
    if (++entry.count > limit) throw fail('RATE_LIMIT', 'Aguarde antes de tentar novamente');
  }
  async function authenticate(headers) {
    const token = cookieToken(headers);
    if (!token) throw fail('UNAUTHENTICATED');
    const rows = await query(
      db,
      `SELECT u.*, s.token_hash, s.expires_at AS session_expires,
      TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(),s.expires_at) AS session_seconds_left FROM app_sessions s JOIN tab_usuarios u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP() AND u.status=1 AND u.bloqueado NOT IN ('sim','SIM') LIMIT 1`,
      [tokenHash(token)],
    );
    if (!rows.length || ![1, 2, 3].includes(Number(rows[0].perfil))) throw fail('UNAUTHENTICATED');
    return rows[0];
  }
  async function authenticateProfessional(headers) {
    const token = cookieToken(headers);
    if (!token) throw fail('UNAUTHENTICATED');
    const [user] = await query(
      db,
      `SELECT u.id,u.nome,u.usuario,u.perfil,u.tema,u.avatar,l.professional_id,s.token_hash
       FROM app_sessions s JOIN tab_usuarios u ON u.id=s.user_id
       JOIN app_professional_access l ON l.user_id=u.id
       WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP() AND u.status=1 AND u.perfil=4
       AND u.bloqueado NOT IN ('sim','SIM')`,
      [tokenHash(token)],
    );
    if (!user) throw fail('UNAUTHENTICATED');
    return user;
  }
  async function login({ fkname, fkpass, app: application }, remoteAddress) {
    const remote = remoteAddress || 'unknown';
    rateLimit('ip:' + remote, 100);
    if (typeof fkname !== 'string' || fkname.length > 30 || typeof fkpass !== 'string')
      throw fail('UNAUTHENTICATED');
    const accountAttemptKey = 'account:' + remote + ':' + fkname.toLocaleLowerCase('pt-BR');
    rateLimit(accountAttemptKey);
    const users = await query(db, 'SELECT * FROM tab_usuarios WHERE usuario=? LIMIT 2', [fkname]);
    // Do comparable work for absent users and reject duplicate usernames.
    const passwordValid = await verifyPassword(
      fkpass,
      users.length === 1
        ? users[0].senha
        : 'scrypt$131072$8$1$00000000000000000000000000000000$' + '0'.repeat(128),
    );
    const user = users[0];
    if (
      !passwordValid ||
      !user ||
      Number(user.status) !== 1 ||
      String(user.bloqueado).toLowerCase() === 'sim' ||
      !allowsApplication(user, application)
    )
      throw fail('UNAUTHENTICATED');
    let upgradedPassword;
    if (/^[a-f0-9]{32}$/i.test(user.senha)) {
      if (fkpass.length < 10)
        throw fail(
          'PASSWORD_RESET_REQUIRED',
          'Sua senha antiga precisa ser redefinida pelo gestor (mínimo 10 caracteres).',
        );
      upgradedPassword = await hashPassword(fkpass);
    }
    const token = crypto.randomBytes(32).toString('hex');
    const current = await createSession(db, {
      verifiedUser: user,
      application,
      tokenHash: tokenHash(token),
      expiresAt: new Date(now() + ttlMs),
      upgradedPassword,
    });
    attempts.delete(accountAttemptKey);
    return { token, user: publicUser(current), maxAge: Math.floor(ttlMs / 1000) };
  }
  async function logout(headers) {
    const token = cookieToken(headers);
    if (!token) return null;
    const hash = tokenHash(token);
    await query(db, 'DELETE FROM app_sessions WHERE token_hash=?', [hash]);
    return hash;
  }
  return { authenticate, authenticateProfessional, login, logout, rateLimit };
}
module.exports = { createAuth };
