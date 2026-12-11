'use strict';
const { query, transaction } = require('../../platform/database');
const { fail, isSupervisor } = require('../../platform/security');
const { lockActiveConversation, lockVerifiedContext, lockPatient } = require('../patients');
const {
  authorize,
  id,
  audit,
  trackCapacityConflict,
  lockProfessional,
  requireTimeZone,
  activeBlocks,
  activeBookings,
} = require('./repository');
const {
  validateBookingStart,
  bookingWindows,
  requireOfferedInterval,
  requireUnoccupied,
} = require('./bookings');
const { offersFor } = require('./availability');
const clock = require('./clock');
const { confirm } = require('./reminders/responses');
const { syncAttendance, suppressAfterRebooking } = require('./recovery/tasks');

const administrativeReasons = ['patient_request', 'clinic_request', 'scheduling_error'];
const attendance = ['completed', 'no_show'];

function projection(row, actor) {
  const ended = Number(row.end_ms) <= Date.now();
  const scheduled = row.status === 'scheduled';
  return {
    id: row.id,
    professionalId: row.professional_id,
    serviceId: row.service_id,
    revision: row.revision,
    status: row.status,
    startMs: Number(row.start_ms),
    endMs: Number(row.end_ms),
    durationMinutes: row.duration_minutes,
    actions: {
      reschedule: scheduled && Number(row.start_ms) > Date.now(),
      cancel: scheduled,
      recordAttendance: scheduled && ended,
      correctAttendance: attendance.includes(row.status) && isSupervisor(actor),
    },
  };
}

async function findBooking(conn, bookingId, lock = false) {
  const [row] = await query(
    conn,
    `SELECT id,professional_id,service_id,session_id,context_id,patient_id,created_by,revision,status,start_ms,end_ms,duration_minutes
     FROM app_agenda_bookings WHERE id=?${lock ? ' FOR UPDATE' : ''}`,
    [id(bookingId)],
  );
  if (!row) throw fail('NOT_FOUND', 'Reserva indisponível.');
  return row;
}

async function bookingScope(conn, actor, booking, verifyContext) {
  if (!booking.session_id) {
    if (booking.created_by !== actor.id && !isSupervisor(actor)) throw fail('FORBIDDEN');
    return;
  }
  let conversation = await lockActiveConversation(conn, actor, booking.session_id, {
    allowClosed: true,
  });
  if (!conversation) {
    [conversation] = await query(
      conn,
      'SELECT sessionid,mobile FROM tab_encerrain WHERE sessionid=? FOR UPDATE',
      [booking.session_id],
    );
    if (!conversation) throw fail('FORBIDDEN');
  }
  if (verifyContext && !(await lockVerifiedContext(conn, conversation, booking.context_id)))
    throw fail('CONFLICT', 'Confirme o vínculo vigente do paciente.');
}

async function manageableBookings(conn, actor, professionalId, { startMs, endMs }) {
  const supervisor = isSupervisor(actor);
  const rows = await query(
    conn,
    `SELECT b.id,b.professional_id,b.service_id,b.revision,b.status,b.start_ms,b.end_ms,b.duration_minutes,c.booking_id IS NOT NULL AS confirmed
     FROM app_agenda_bookings b
     LEFT JOIN app_agenda_booking_confirmations c ON c.booking_id=b.id AND c.booking_revision=b.revision
     LEFT JOIN tab_atendein a ON a.sessionid=b.session_id
     LEFT JOIN tab_encerrain h ON h.sessionid=b.session_id
     WHERE b.professional_id=? AND b.end_ms>? AND b.start_ms<? AND
       ((b.session_id IS NULL AND (b.created_by=? OR ?))
       OR (a.sessionid IS NOT NULL AND (a.fkto=? OR ?))
       OR (h.sessionid IS NOT NULL AND ?))
     ORDER BY b.start_ms,b.id`,
    [professionalId, startMs, endMs, actor.id, supervisor, actor.id, supervisor, supervisor],
  );
  return rows.map((row) => ({
    ...projection(row, actor),
    confirmationStatus: row.confirmed ? 'confirmed' : 'pending',
  }));
}

async function withScopedBooking(db, actor, bookingId, verifyContext, action) {
  authorize(actor);
  return transaction(
    db,
    async (conn) => {
      const scope = await findBooking(conn, bookingId);
      // Session and identity precede the stable professional lock, as in booking creation.
      await bookingScope(conn, actor, scope, verifyContext);
      await lockPatient(conn, scope.patient_id);
      await lockProfessional(conn, scope.professional_id);
      const current = await findBooking(conn, bookingId, true);
      return action(conn, current);
    },
    { readCommitted: true },
  );
}

async function readBooking(db, actor, bookingId) {
  return withScopedBooking(db, actor, bookingId, false, async (conn, current) => {
    const events = await query(
      conn,
      `SELECT revision, action, reason, previous_status AS previousStatus, status,
              previous_start_ms AS previousStartMs, previous_end_ms AS previousEndMs,
              start_ms AS startMs,end_ms AS endMs,actor_id AS actorId,created_at AS recordedAt
       FROM app_agenda_booking_events WHERE booking_id=? ORDER BY revision`,
      [current.id],
    );
    const [confirmed] = await query(
      conn,
      'SELECT 1 FROM app_agenda_booking_confirmations WHERE booking_id=? AND booking_revision=?',
      [current.id, current.revision],
    );
    return {
      ...projection(current, actor),
      confirmationStatus: confirmed ? 'confirmed' : 'pending',
      events,
    };
  });
}

function requireRevision(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value >= 4294967295)
    throw fail('VALIDATION', 'Revisão inválida.');
}

function checkCurrent(row, revision) {
  if (row.revision !== revision)
    throw fail('CONFLICT', 'A reserva mudou. Atualize antes de prosseguir.');
}

function checkRescheduling(row) {
  if (row.status !== 'scheduled' || Number(row.start_ms) <= Date.now())
    throw fail('CONFLICT', 'Escolha uma reserva futura e agendada para remarcar.');
}

async function reschedulingOffers(db, actor, bookingId, input) {
  const requestedDate = clock.date(input?.date);
  return withScopedBooking(db, actor, bookingId, true, async (conn, current) => {
    checkRescheduling(current);
    const zone = await requireTimeZone(conn);
    const { bounds, windows, warnings } = await bookingWindows(
      conn,
      current.professional_id,
      requestedDate,
      zone,
    );
    const blocks = await activeBlocks(conn, current.professional_id, bounds.startMs, bounds.endMs);
    const bookings = await activeBookings(
      conn,
      current.professional_id,
      bounds.startMs,
      bounds.endMs,
      current.id,
    );
    const now = Date.now();
    return {
      revision: current.revision,
      warnings,
      offers: offersFor(windows, [...blocks, ...bookings], current.duration_minutes).filter(
        ({ startMs }) => startMs >= now && startMs !== Number(current.start_ms),
      ),
    };
  });
}

async function writeEvent(conn, actor, row, { action, status, interval, reason }) {
  const revision = row.revision + 1;
  const { startMs, endMs } = interval || {
    startMs: Number(row.start_ms),
    endMs: Number(row.end_ms),
  };
  await query(
    conn,
    'UPDATE app_agenda_bookings SET status=?,revision=?,start_ms=?,end_ms=? WHERE id=?',
    [status, revision, startMs, endMs, row.id],
  );
  await query(
    conn,
    `INSERT INTO app_agenda_booking_events
     (booking_id,revision,action,reason,previous_status,status,previous_start_ms,previous_end_ms,start_ms,end_ms,actor_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      row.id,
      revision,
      action,
      reason ?? null,
      row.status,
      status,
      row.start_ms,
      row.end_ms,
      startMs,
      endMs,
      actor.id,
    ],
  );
  await audit(conn, actor, 'agenda.booking_' + action, row.id);
  return projection({ ...row, status, revision, start_ms: startMs, end_ms: endMs }, actor);
}

async function reschedule(db, actor, bookingId, input) {
  requireRevision(input?.revision);
  validateBookingStart(input?.startMs);
  return trackCapacityConflict(
    db,
    actor,
    withScopedBooking(db, actor, bookingId, true, async (conn, row) => {
      checkCurrent(row, input.revision);
      checkRescheduling(row);
      if (Number(row.start_ms) === input.startMs)
        throw fail('VALIDATION', 'Escolha um novo horário.');
      const interval = await requireOfferedInterval(
        conn,
        row.professional_id,
        input.startMs,
        row.duration_minutes,
      );
      await requireUnoccupied(conn, row.professional_id, interval, row.id);
      const result = await writeEvent(conn, actor, row, {
        action: 'rescheduled',
        status: 'scheduled',
        interval,
      });
      await suppressAfterRebooking(conn, row.patient_id);
      return result;
    }),
  );
}

async function cancel(db, actor, bookingId, input) {
  requireRevision(input?.revision);
  if (!administrativeReasons.includes(input?.reason))
    throw fail('VALIDATION', 'Selecione o motivo administrativo do cancelamento.');
  return withScopedBooking(db, actor, bookingId, false, async (conn, row) => {
    if (row.status === 'cancelled' && input.revision + 1 === row.revision) {
      const [event] = await query(
        conn,
        'SELECT reason FROM app_agenda_booking_events WHERE booking_id=? AND revision=? AND action=?',
        [row.id, row.revision, 'cancelled'],
      );
      if (event?.reason === input.reason) return projection(row, actor);
    }
    checkCurrent(row, input.revision);
    if (row.status !== 'scheduled') throw fail('CONFLICT', 'A reserva já teve um desfecho.');
    return writeEvent(conn, actor, row, {
      action: 'cancelled',
      status: 'cancelled',
      reason: input.reason,
    });
  });
}

async function recordAttendance(db, actor, bookingId, input) {
  requireRevision(input?.revision);
  const { status, reason } = input;
  if (!attendance.includes(status)) throw fail('VALIDATION', 'Selecione realizado ou falta.');
  const correcting = reason != null;
  if (correcting && reason !== 'attendance_record_error')
    throw fail('VALIDATION', 'Selecione o motivo da correção.');
  if (correcting) authorize(actor, true);
  return withScopedBooking(db, actor, bookingId, false, async (conn, row) => {
    checkCurrent(row, input.revision);
    if (Number(row.end_ms) > Date.now())
      throw fail('CONFLICT', 'O desfecho só pode ser lançado após o fim da reserva.');
    if (correcting) {
      if (!attendance.includes(row.status) || row.status === status)
        throw fail('CONFLICT', 'A correção só pode alterar um lançamento de presença existente.');
    } else if (row.status !== 'scheduled') {
      throw fail('CONFLICT', 'A reserva já teve um desfecho.');
    }
    const result = await writeEvent(conn, actor, row, {
      action: correcting ? 'attendance_corrected' : status,
      status,
      reason,
    });
    await syncAttendance(conn, row, status);
    return result;
  });
}

async function confirmManually(db, actor, bookingId, input) {
  requireRevision(input?.revision);
  if (input.reviewed !== true)
    throw fail('VALIDATION', 'Confirme a revisão de identidade e autoridade.');
  return withScopedBooking(db, actor, bookingId, true, async (conn, row) => {
    checkCurrent(row, input.revision);
    if (row.status !== 'scheduled' || Number(row.start_ms) <= Date.now())
      throw fail('CONFLICT', 'A reserva não está disponível para confirmação.');
    if (await confirm(conn, row, { actorId: actor.id }))
      await audit(conn, actor, 'agenda.booking_confirmed_manually', row.id);
    return { id: row.id, revision: row.revision, confirmationStatus: 'confirmed' };
  });
}

module.exports = {
  findBooking,
  bookingScope,
  withScopedBooking,
  confirmManually,
  manageableBookings,
  readBooking,
  reschedulingOffers,
  reschedule,
  cancel,
  recordAttendance,
};
