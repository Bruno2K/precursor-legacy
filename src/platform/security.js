'use strict';
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const { fail } = require('./errors');
function equal(a, b) {
  const x = Buffer.from(String(a)),
    y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 10 || Buffer.byteLength(password) > 256)
    throw fail('VALIDATION', 'A senha deve ter de 10 a 256 bytes');
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64, SCRYPT);
  return `scrypt$131072$8$1$${salt}$${key.toString('hex')}`;
}
async function verifyPassword(password, encoded) {
  if (
    typeof password !== 'string' ||
    Buffer.byteLength(password) > 256 ||
    typeof encoded !== 'string'
  )
    return false;
  if (/^[a-f0-9]{32}$/i.test(encoded))
    return equal(crypto.createHash('md5').update(password).digest('hex'), encoded.toLowerCase());
  const parts = encoded.split('$');
  if (
    parts.length !== 6 ||
    parts.slice(0, 4).join('$') !== 'scrypt$131072$8$1' ||
    !/^[a-f0-9]{32}$/.test(parts[4]) ||
    !/^[a-f0-9]{128}$/.test(parts[5])
  )
    return false;
  return equal((await scrypt(password, parts[4], 64, SCRYPT)).toString('hex'), parts[5]);
}
function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}
function cookieToken(headers = {}) {
  const m = String(headers.cookie || '').match(/(?:^|;\s*)lm_session=([a-f0-9]{64})(?:;|$)/);
  return m ? m[1] : null;
}
function allowedOrigin(headers, configured = '') {
  if (!headers.origin) return false;
  try {
    const origin = new URL(headers.origin);
    if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== headers.origin)
      return false;
    const allow = configured
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    return allow.length ? allow.includes(origin.origin) : origin.host === headers.host;
  } catch (_) {
    return false;
  }
}
function csrf(req, res, next) {
  if (!allowedOrigin(req.headers, process.env.ALLOWED_ORIGINS))
    return res.status(403).json({ error: 'ORIGIN_DENIED' });
  next();
}
function allowedSocketOrigin(headers, configured = '') {
  if (headers.origin) return allowedOrigin(headers, configured);
  // Same-origin polling GETs may omit Origin. Require browser fetch metadata
  // and an allowed Referer rather than accepting origin-less connections.
  if (headers['sec-fetch-site'] !== 'same-origin' || !headers.referer) return false;
  try {
    return allowedOrigin({ ...headers, origin: new URL(headers.referer).origin }, configured);
  } catch (_) {
    return false;
  }
}
function isSupervisor(user) {
  return [1, 2].includes(Number(user.perfil));
}
function publicUser(user) {
  return Object.fromEntries(
    ['id', 'nome', 'usuario', 'perfil', 'tema', 'avatar', 'userLock', 'status', 'bloqueado']
      .filter((k) => user[k] !== undefined)
      .map((k) => [k, user[k]]),
  );
}
function mobile(value) {
  const text = String(value == null ? '' : value).replace(/@c\.us$/, '');
  if (!/^\d{8,15}$/.test(text)) throw fail('VALIDATION', 'Telefone inválido');
  return text;
}
function text(value, max = 4096) {
  if (typeof value !== 'string' || value.length > max) throw fail('VALIDATION', 'Texto inválido');
  return value;
}
module.exports = {
  fail,
  equal,
  hashPassword,
  verifyPassword,
  tokenHash,
  cookieToken,
  allowedOrigin,
  allowedSocketOrigin,
  csrf,
  isSupervisor,
  publicUser,
  mobile,
  text,
};
