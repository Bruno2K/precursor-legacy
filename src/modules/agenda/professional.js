'use strict';
const { query, transaction } = require('../../platform/database');
const { fail } = require('../../platform/security');
const { clearDelegation } = require('../access');
const { date, dateAt, boundaries } = require('./clock');
const { requireTimeZone, id, professionalName } = require('./repository');
async function directory(db, actor) {
  if (Number(actor.perfil) !== 1) throw fail('FORBIDDEN');
  return query(
    db,
    `SELECT p.id,${professionalName('p')} AS display_name,p.category,p.specialty,l.user_id
    FROM app_agenda_professionals p LEFT JOIN app_professional_access l ON l.professional_id=p.id ORDER BY display_name,p.id`,
  );
}
async function revoke(db, actor, professionalId, userId) {
  if (Number(actor.perfil) !== 1) throw fail('FORBIDDEN');
  return transaction(db, async (conn) => {
    const accounts = await query(
      conn,
      'SELECT id FROM tab_usuarios WHERE id=? AND perfil=4 FOR UPDATE',
      [userId],
    );
    if (!accounts.length) throw fail('CONFLICT');
    const result = await query(
      conn,
      'DELETE FROM app_professional_access WHERE professional_id=? AND user_id=?',
      [id(professionalId), userId],
    );
    if (!result.affectedRows) throw fail('CONFLICT');
    await clearDelegation(conn, userId);
    await query(conn, 'DELETE FROM app_sessions WHERE user_id=?', [userId]);
    return { revoked: true };
  });
}
async function bookings(db, actor, filters, bookingId) {
  if (Number(actor.perfil) !== 4 || !actor.professional_id) throw fail('FORBIDDEN');
  if (Object.keys(filters).some((k) => !['date', 'period', 'page'].includes(k)))
    throw fail('VALIDATION');
  const timeZone = await requireTimeZone(db);
  const now = Date.now();
  const day = filters.date === undefined ? dateAt(now, timeZone) : date(filters.date);
  const page = Number(filters.page ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 1000000) throw fail('VALIDATION');
  let condition,
    descending = false;
  const values = [actor.id, actor.professional_id, actor.token_hash];
  if (bookingId) {
    condition = 'b.id=?';
    values.push(id(bookingId));
  } else if (filters.period === undefined) {
    const { startMs, endMs } = boundaries(day, timeZone);
    condition = 'b.start_ms>=? AND b.start_ms<?';
    values.push(startMs, endMs);
  } else {
    if (!['past', 'upcoming'].includes(filters.period) || filters.date !== undefined)
      throw fail('VALIDATION');
    descending = filters.period === 'past';
    condition = descending ? 'b.end_ms<=?' : 'b.end_ms>?';
    values.push(now);
  }
  const rows = await query(
    db,
    `SELECT b.id,b.start_ms,b.end_ms,b.status,p.display_name AS patient,s.display_name AS service
    FROM app_professional_access l JOIN tab_usuarios u ON u.id=l.user_id AND u.perfil=4 AND u.status=1 AND u.bloqueado<>'sim'
    JOIN app_sessions a ON a.user_id=u.id AND a.expires_at>UTC_TIMESTAMP()
    JOIN app_agenda_bookings b ON b.professional_id=l.professional_id
    JOIN app_patients p ON p.id=b.patient_id JOIN app_agenda_services s ON s.id=b.service_id
    WHERE l.user_id=? AND l.professional_id=? AND a.token_hash=? AND ${condition}
    ORDER BY b.start_ms ${descending ? 'DESC' : 'ASC'},b.id LIMIT 51 OFFSET ?`,
    [...values, page * 50],
  );
  if (bookingId && !rows.length) throw fail('NOT_FOUND');
  return {
    account: { id: actor.id, nome: actor.nome, avatar: actor.avatar, perfil: 4 },
    timeZone,
    date: day.toString(),
    rows: rows.slice(0, 50),
    hasMore: rows.length > 50,
  };
}
module.exports = { directory, bookings, revoke };
