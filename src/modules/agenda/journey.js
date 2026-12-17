'use strict';
const { query } = require('../../platform/database');
const { dateAt, windowsFor, boundaries } = require('./clock');
const { offersFor } = require('./availability');
const { settings, professionalName } = require('./repository');

async function catalog(conn) {
  return query(
    conn,
    `SELECT p.id AS professionalId, ${professionalName('p')} AS professional,
    s.id AS serviceId, s.display_name AS service, s.duration_minutes AS duration
    FROM app_agenda_services s JOIN app_agenda_professionals p ON p.id=s.professional_id
    ORDER BY professional, p.id, service, s.id`,
  );
}

async function offeredPairs(conn, pairs) {
  const placeholders = pairs.map(() => '?').join(',');
  if (!placeholders) return [];
  const rows = await query(
    conn,
    `SELECT p.id AS professionalId, ${professionalName('p')} AS professional,
    s.id AS serviceId, s.display_name AS service, s.duration_minutes AS duration
    FROM app_agenda_services s JOIN app_agenda_professionals p ON p.id=s.professional_id
    WHERE s.id IN (${placeholders}) ORDER BY professional, p.id, service, s.id`,
    pairs.map((pair) => pair.serviceId),
  );
  return rows.filter((row) =>
    pairs.some(
      (pair) => pair.professionalId === row.professionalId && pair.serviceId === row.serviceId,
    ),
  );
}

async function slots(conn, pair, days, now) {
  const [service] = await offeredPairs(conn, [pair]);
  if (!service) throw new Error('Agenda offer was removed');
  const zone = await settings(conn);
  if (!zone) throw new Error('Agenda time zone is unavailable');
  const professional = service.professionalId;
  const firstDay = dateAt(now, zone);
  const from = boundaries(firstDay, zone).startMs;
  const to = boundaries(firstDay.add({ days: days - 1 }), zone).endMs;
  const hours = await query(
    conn,
    `SELECT weekday,start_minute AS startMinute,end_minute AS endMinute
    FROM app_agenda_hours WHERE professional_id=? ORDER BY weekday,start_minute`,
    [professional],
  );
  const occupied = await query(
    conn,
    `SELECT start_ms,end_ms FROM app_agenda_blocks
    WHERE professional_id=? AND released_at IS NULL AND end_ms>? AND start_ms<?
    UNION ALL SELECT start_ms,end_ms FROM app_agenda_bookings
    WHERE professional_id=? AND status<>'cancelled' AND end_ms>? AND start_ms<?`,
    [professional, from, to, professional, from, to],
  );
  const blocks = occupied.map((row) => ({
    startMs: Number(row.start_ms),
    endMs: Number(row.end_ms),
  }));
  const formatter = new Intl.DateTimeFormat('pt-BR', {
    timeZone: zone,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const result = [];
  for (let offset = 0; offset < days && result.length < 6; offset++) {
    const { windows } = windowsFor(firstDay.add({ days: offset }), hours, zone);
    for (const offer of offersFor(windows, blocks, service.duration)) {
      if (offer.startMs >= now) result.push(formatter.format(offer.startMs));
      if (result.length === 6) break;
    }
  }
  return { zone, times: result };
}

module.exports = { catalog, offeredPairs, slots };
