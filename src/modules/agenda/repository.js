'use strict';
const { query } = require('../../platform/database');
const { fail, isSupervisor } = require('../../platform/security');

function authorize(actor, write = false) {
  if (!actor?.id || ![1, 2, 3].includes(Number(actor.perfil)) || (write && !isSupervisor(actor)))
    throw fail('FORBIDDEN');
}

function id(value) {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
  )
    throw fail('VALIDATION', 'Identificador inválido.');
  return value;
}

function audit(conn, actor, action, resource) {
  return query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
    actor.id,
    action,
    resource,
  ]);
}

function capacityConflict(professionalId, kind, message) {
  return Object.assign(fail('CONFLICT', message), {
    agendaCapacity: { professionalId, kind },
  });
}

async function trackCapacityConflict(db, actor, work) {
  try {
    return await work;
  } catch (error) {
    const capacity = error.agendaCapacity;
    if (capacity) {
      try {
        await audit(
          db,
          actor,
          'agenda.capacity_conflict_' + capacity.kind,
          capacity.professionalId,
        );
      } catch (_) {
        console.error(JSON.stringify({ event: 'agenda.capacity_conflict_audit_failed' }));
      }
    }
    throw error;
  }
}

async function settings(conn, lock = false) {
  const [row] = await query(
    conn,
    'SELECT time_zone FROM app_agenda_settings WHERE id=1' + (lock ? ' FOR UPDATE' : ''),
  );
  // A missing settings row means the versioned schema has not been installed correctly.
  if (!row) throw Error('Agenda settings row missing');
  return row.time_zone;
}

async function requireTimeZone(conn, lock = false) {
  const zone = await settings(conn, lock);
  if (!zone) throw fail('CONFLICT', 'Configure o fuso da agenda para continuar.');
  return zone;
}

// Resolve the current account name at read time, including links made before this release.
function professionalName(alias) {
  return `COALESCE((SELECT u.nome FROM app_professional_access link
    JOIN tab_usuarios u ON u.id=link.user_id AND u.perfil=4 AND u.status=1
    WHERE link.professional_id=${alias}.id),${alias}.display_name)`;
}
function professionalView(row) {
  return { id: row.id, displayName: row.display_name, revision: row.revision };
}

// Shared capacity guard. The caller holds a pool transaction until all interval writes are committed.
async function lockProfessional(conn, professionalId, currentName = false) {
  const [row] = await query(
    conn,
    `SELECT p.id,${currentName ? professionalName('p') : 'p.display_name'} AS display_name,p.revision
     FROM app_agenda_professionals p WHERE p.id=? FOR UPDATE`,
    [id(professionalId)],
  );
  if (!row) throw fail('NOT_FOUND', 'Profissional indisponível.');
  return professionalView(row);
}

async function weeklyHours(conn, professionalId) {
  return query(
    conn,
    `SELECT weekday,start_minute AS startMinute,end_minute AS endMinute
     FROM app_agenda_hours WHERE professional_id=? ORDER BY weekday,start_minute FOR UPDATE`,
    [professionalId],
  );
}

function readServices(conn, professionalId) {
  return query(
    conn,
    `SELECT id,display_name AS displayName,duration_minutes AS durationMinutes,
            consultation_type AS consultationType,admin_instruction AS adminInstruction,
            quick_reply AS quickReply,return_days AS returnDays
     FROM app_agenda_services WHERE professional_id=? ORDER BY display_name,id FOR UPDATE`,
    [professionalId],
  );
}

async function activeBlocks(conn, professionalId, startMs, endMs) {
  const rows = await query(
    conn,
    `SELECT id,start_ms,end_ms FROM app_agenda_blocks
     WHERE professional_id=? AND released_at IS NULL AND end_ms>? AND start_ms<?
     ORDER BY start_ms,id FOR UPDATE`,
    [professionalId, startMs, endMs],
  );
  return rows.map((row) => ({
    id: row.id,
    startMs: Number(row.start_ms),
    endMs: Number(row.end_ms),
  }));
}

async function activeBookings(conn, professionalId, startMs, endMs, excludeId = null) {
  const rows = await query(
    conn,
    `SELECT id,start_ms,end_ms FROM app_agenda_bookings
     WHERE professional_id=? AND status<>'cancelled' AND end_ms>? AND start_ms<?
       ${excludeId ? 'AND id<>?' : ''}
     ORDER BY start_ms,id FOR UPDATE`,
    excludeId ? [professionalId, startMs, endMs, excludeId] : [professionalId, startMs, endMs],
  );
  return rows.map((row) => ({
    id: row.id,
    startMs: Number(row.start_ms),
    endMs: Number(row.end_ms),
  }));
}

module.exports = {
  authorize,
  id,
  audit,
  capacityConflict,
  trackCapacityConflict,
  settings,
  requireTimeZone,
  professionalName,
  professionalView,
  lockProfessional,
  weeklyHours,
  readServices,
  activeBlocks,
  activeBookings,
};
