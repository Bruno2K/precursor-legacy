'use strict';
const { createHash, randomUUID } = require('node:crypto');
const { query, transaction } = require('../../platform/database');
const { fail, isSupervisor, text } = require('../../platform/security');
const { lockActiveConversation, lockVerifiedContext, lockPatient } = require('../patients');
const { lockLinkedRequest } = require('../attendance-requests');
const clock = require('./clock');
const { offersFor } = require('./availability');
const { suppressAfterRebooking } = require('./recovery/tasks');
const {
  authorize,
  id,
  audit,
  requireTimeZone,
  lockProfessional,
  readServices,
  weeklyHours,
  activeBlocks,
  activeBookings,
  capacityConflict,
  trackCapacityConflict,
} = require('./repository');

function canonicalId(value) {
  return id(typeof value === 'string' ? value.trim().toLowerCase() : value);
}

function validateBookingStart(startMs) {
  if (
    !Number.isSafeInteger(startMs) ||
    startMs < Date.UTC(1999, 0, 1) ||
    startMs >= Date.UTC(2101, 0, 1) ||
    startMs % clock.minuteMs !== 0
  )
    throw fail('VALIDATION', 'Selecione um início válido da agenda.');
}

function validate(input) {
  const { startMs, durationMinutes, confirmedPatient } = input ?? {};
  validateBookingStart(startMs);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440)
    throw fail('VALIDATION', 'Confirme a duração ofertada.');
  const common = {
    operationId: canonicalId(input.operationId),
    professionalId: canonicalId(input.professionalId),
    serviceId: canonicalId(input.serviceId),
    startMs,
    durationMinutes,
  };
  const { sessionId, contextId, requestId, patientId } = input;
  if (sessionId != null) {
    if (patientId != null || typeof sessionId !== 'string' || !sessionId.trim())
      throw fail('VALIDATION', 'Selecione o paciente pelo vínculo da conversa.');
    return {
      ...common,
      sessionId: text(sessionId.trim(), 36),
      contextId: canonicalId(contextId),
      requestId: requestId == null ? null : canonicalId(requestId),
    };
  }
  if (contextId != null || requestId != null || confirmedPatient !== true)
    throw fail('VALIDATION', 'Confirme um paciente identificado para a reserva fora de conversa.');
  return { ...common, patientId: canonicalId(patientId) };
}

async function lockIdentity(conn, actor, input) {
  if (!input.sessionId) {
    await lockPatient(conn, input.patientId);
    return { patientId: input.patientId, sessionId: null, contextId: null, request: null };
  }
  const conversation = await lockActiveConversation(conn, actor, input.sessionId);
  const request = input.requestId
    ? await lockLinkedRequest(conn, conversation, input.requestId, input.contextId)
    : null;
  const context = await lockVerifiedContext(conn, conversation, input.contextId);
  if (!context) throw fail('CONFLICT', 'Confirme o vínculo vigente do paciente.');
  return {
    patientId: context.patientId,
    sessionId: conversation.sessionid,
    contextId: context.contextId,
    request,
  };
}

function hashFor(input, identity) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        identity.patientId,
        identity.sessionId,
        identity.contextId,
        identity.request?.id ?? null,
        input.professionalId,
        input.serviceId,
        input.startMs,
        input.durationMinutes,
      ]),
    )
    .digest('hex');
}

async function priorBooking(conn, operationId, lock = false) {
  const [row] = await query(
    conn,
    `SELECT id,operation_hash,created_by,service_id,professional_id,session_id,
            duration_minutes,start_ms,end_ms,status,revision
     FROM app_agenda_bookings WHERE operation_id=?${lock ? ' FOR UPDATE' : ''}`,
    [operationId],
  );
  return row;
}

function replay(row, hash, actor) {
  if (
    row.operation_hash !== hash ||
    (!row.session_id && row.created_by !== actor.id && !isSupervisor(actor))
  )
    throw fail('CONFLICT', 'A chave dessa operação pertence a outra decisão de reserva.');
  return {
    id: row.id,
    professionalId: row.professional_id,
    serviceId: row.service_id,
    startMs: Number(row.start_ms),
    endMs: Number(row.end_ms),
    durationMinutes: row.duration_minutes,
    status: row.status,
    revision: row.revision,
  };
}

async function requireUnoccupied(conn, professionalId, interval, excludeId = null) {
  const { startMs, endMs } = interval;
  if ((await activeBlocks(conn, professionalId, startMs, endMs)).length)
    throw capacityConflict(
      professionalId,
      'blocked',
      'O período foi bloqueado. Selecione outro horário.',
    );
  if ((await activeBookings(conn, professionalId, startMs, endMs, excludeId)).length)
    throw capacityConflict(
      professionalId,
      'reserved',
      'O período já foi reservado. Selecione outro horário.',
    );
}

async function bookingWindows(conn, professionalId, date, zone) {
  const hours = await weeklyHours(conn, professionalId);
  return clock.windowsFor(date, hours, zone);
}

async function requireOfferedInterval(conn, professionalId, startMs, durationMinutes) {
  if (startMs < Date.now()) throw fail('CONFLICT', 'O horário passou. Selecione outra oferta.');
  const zone = await requireTimeZone(conn);
  const date = clock.date(clock.dateAt(startMs, zone).toString());
  const { windows } = await bookingWindows(conn, professionalId, date, zone);
  const interval = offersFor(windows, [], durationMinutes).find(
    (offer) => offer.startMs === startMs,
  );
  if (!interval) throw fail('CONFLICT', 'O horário não cabe no expediente vigente.');
  return interval;
}

// The caller holds the identity lock and commits the booking with its originating decision.
async function reserve(conn, actor, input, identity) {
  const hash = hashFor(input, identity);
  const found = await priorBooking(conn, input.operationId);
  if (found) return replay(found, hash, actor);

  await lockProfessional(conn, input.professionalId);
  const concurrent = await priorBooking(conn, input.operationId, true);
  if (concurrent) return replay(concurrent, hash, actor);
  if (identity.request) {
    if (
      identity.request.state !== 'open' ||
      !['first_appointment', 'follow_up'].includes(identity.request.intent)
    )
      throw fail('CONFLICT', 'Escolha uma solicitação aberta de primeira consulta ou retorno.');
    const [reserved] = await query(
      conn,
      'SELECT id FROM app_agenda_bookings WHERE request_id=? AND active_request_slot=1 FOR UPDATE',
      [identity.request.id],
    );
    if (reserved) throw fail('CONFLICT', 'Esta solicitação já tem uma reserva.');
  }
  const service = (await readServices(conn, input.professionalId)).find(
    ({ id }) => id === input.serviceId,
  );
  if (!service || input.durationMinutes !== service.durationMinutes)
    throw fail('CONFLICT', 'Serviço ou duração alterados. Consulte a oferta atualizada.');
  if (
    identity.request &&
    service.consultationType !== 'both' &&
    service.consultationType !== identity.request.intent
  )
    throw fail('VALIDATION', 'O tipo de consulta do serviço não corresponde à solicitação.');
  const interval = await requireOfferedInterval(
    conn,
    input.professionalId,
    input.startMs,
    service.durationMinutes,
  );
  await requireUnoccupied(conn, input.professionalId, interval);

  const booking = randomUUID();
  try {
    await query(
      conn,
      `INSERT INTO app_agenda_bookings
    (id,operation_id,operation_hash,professional_id,service_id,patient_id,
     session_id,context_id,request_id,duration_minutes,start_ms,end_ms,created_by)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        booking,
        input.operationId,
        hash,
        input.professionalId,
        input.serviceId,
        identity.patientId,
        identity.sessionId,
        identity.contextId,
        identity.request?.id ?? null,
        interval.durationMinutes,
        interval.startMs,
        interval.endMs,
        actor.id,
      ],
    );
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    // A different professional can win the globally unique operation key.
    const winner = await priorBooking(conn, input.operationId, true);
    if (!winner) throw error;
    return replay(winner, hash, actor);
  }
  await audit(conn, actor, 'agenda.booking_created', booking);
  await suppressAfterRebooking(conn, identity.patientId);
  return {
    id: booking,
    professionalId: input.professionalId,
    serviceId: input.serviceId,
    ...interval,
    status: 'scheduled',
    revision: 1,
  };
}

async function createBooking(db, actor, body) {
  authorize(actor);
  const input = validate(body);
  return trackCapacityConflict(
    db,
    actor,
    transaction(
      db,
      async (conn) => {
        // Keep the session -> request -> patient order shared with the attendance module.
        const identity = await lockIdentity(conn, actor, input);
        return reserve(conn, actor, input, identity);
      },
      { readCommitted: true },
    ),
  );
}

module.exports = {
  createBooking,
  reserve,
  validateBookingStart,
  bookingWindows,
  requireOfferedInterval,
  requireUnoccupied,
};
