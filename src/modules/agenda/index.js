'use strict';
const { randomUUID } = require('node:crypto');
const { query, transaction } = require('../../platform/database');
const { fail, isSupervisor, text } = require('../../platform/security');
const clock = require('./clock');
const {
  normalizeHours,
  overlaps,
  intervalCovered,
  offersFor,
  conflictsFor,
} = require('./availability');

const {
  authorize,
  id,
  audit,
  capacityConflict,
  trackCapacityConflict,
  settings,
  requireTimeZone,
  professionalView,
  lockProfessional,
  weeklyHours,
  readServices,
  activeBlocks,
  activeBookings,
} = require('./repository');
const { createBooking } = require('./bookings');
const lifecycle = require('./booking-lifecycle');

function name(value) {
  const displayName = text(value, 100).trim();
  if (!displayName) throw fail('VALIDATION', 'Informe um nome.');
  return displayName;
}

function expectedRevision(professional, value) {
  if (!Number.isSafeInteger(value) || value < 1) throw fail('VALIDATION', 'Revisão inválida.');
  if (professional.revision !== value)
    throw fail('CONFLICT', 'A agenda mudou. Atualize antes de prosseguir.');
}

async function revise(conn, actor, professional, action, resource = professional.id) {
  await query(conn, 'UPDATE app_agenda_professionals SET revision=revision+1 WHERE id=?', [
    professional.id,
  ]);
  await audit(conn, actor, action, resource);
  return professional.revision + 1;
}

async function catalog(db, actor) {
  authorize(actor);
  return transaction(db, async (conn) => {
    const timeZone = await settings(conn);
    const rows = await query(
      conn,
      'SELECT id,display_name,revision FROM app_agenda_professionals ORDER BY display_name,id',
    );
    return {
      timeZone,
      date: timeZone ? clock.dateAt(Date.now(), timeZone).toString() : null,
      professionals: rows.map(professionalView),
      canConfigure: isSupervisor(actor),
    };
  });
}

async function configureZone(db, actor, input) {
  authorize(actor, true);
  const timeZone = clock.timeZone(input?.timeZone);
  return transaction(db, async (conn) => {
    const current = await settings(conn, true);
    if (timeZone === current) return { timeZone };
    const [hasProfessional] = await query(conn, 'SELECT id FROM app_agenda_professionals LIMIT 1');
    if (hasProfessional)
      throw fail('CONFLICT', 'O fuso está fixado após cadastrar o primeiro profissional.');
    await query(conn, 'UPDATE app_agenda_settings SET time_zone=? WHERE id=1', [timeZone]);
    await audit(conn, actor, 'agenda.time_zone_configured', 'agenda_settings');
    return { timeZone };
  });
}

async function insertProfessional(conn, actor, displayName, { fromAccount = false } = {}) {
  if (fromAccount) {
    // The singleton lock serializes new accounts with the existing agenda creation path.
    await settings(conn, true);
    const [existing] = await query(
      conn,
      'SELECT id FROM app_agenda_professionals WHERE TRIM(display_name)=? LIMIT 1',
      [displayName],
    );
    if (existing)
      throw fail(
        'CONFLICT',
        'Já existe um cadastro agendável com este nome. Selecione o cadastro existente.',
      );
  } else await requireTimeZone(conn, true);
  const professionalId = randomUUID();
  await query(conn, 'INSERT INTO app_agenda_professionals (id,display_name) VALUES (?,?)', [
    professionalId,
    displayName,
  ]);
  await audit(conn, actor, 'agenda.professional_created', professionalId);
  return { id: professionalId, displayName, revision: 1 };
}

async function createProfessional(db, actor, input) {
  authorize(actor, true);
  const displayName = name(input?.displayName);
  return transaction(db, (conn) => insertProfessional(conn, actor, displayName));
}

async function renameProfessional(db, actor, professionalId, input) {
  authorize(actor, true);
  const displayName = name(input?.displayName);
  return transaction(db, async (conn) => {
    const professional = await lockProfessional(conn, professionalId);
    expectedRevision(professional, input.revision);
    await query(conn, 'UPDATE app_agenda_professionals SET display_name=? WHERE id=?', [
      displayName,
      professionalId,
    ]);
    const revision = await revise(conn, actor, professional, 'agenda.professional_renamed');
    return { id: professionalId, displayName, revision };
  });
}

async function configuration(db, actor, professionalId) {
  authorize(actor, true);
  return transaction(db, async (conn) => {
    const professional = await lockProfessional(conn, professionalId);
    return {
      professional,
      hours: await weeklyHours(conn, professionalId),
      services: await readServices(conn, professionalId),
    };
  });
}

function serviceText(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 1000)
    throw fail('VALIDATION', 'Use até 1000 caracteres em cada texto do serviço.');
  return value.trim() || null;
}

async function saveService(db, actor, professionalId, serviceId, input) {
  authorize(actor, true);
  const displayName = name(input?.displayName);
  const service = serviceId == null ? randomUUID() : id(serviceId);
  const { durationMinutes, consultationType, returnDays } = input ?? {};
  if (
    consultationType !== undefined &&
    !['both', 'first_appointment', 'follow_up'].includes(consultationType)
  )
    throw fail('VALIDATION', 'Selecione um tipo de consulta válido.');
  if (returnDays != null && (!Number.isInteger(returnDays) || returnDays < 1 || returnDays > 365))
    throw fail('VALIDATION', 'Informe prazo de retorno de 1 a 365 dias.');
  const adminInstruction = serviceText(input?.adminInstruction);
  const quickReply = serviceText(input?.quickReply);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440)
    throw fail('VALIDATION', 'A duração deve ser de 1 a 1440 minutos.');
  return transaction(db, async (conn) => {
    const professional = await lockProfessional(conn, professionalId);
    expectedRevision(professional, input.revision);
    const existing =
      serviceId == null
        ? null
        : (await readServices(conn, professionalId)).find((row) => row.id === service);
    if (serviceId != null && !existing)
      throw fail('NOT_FOUND', 'Serviço indisponível para este profissional.');
    const values = {
      display_name: displayName,
      duration_minutes: durationMinutes,
      consultation_type: consultationType ?? existing?.consultationType ?? 'both',
      admin_instruction:
        adminInstruction === undefined ? (existing?.adminInstruction ?? null) : adminInstruction,
      quick_reply: quickReply === undefined ? (existing?.quickReply ?? null) : quickReply,
      return_days: returnDays === undefined ? (existing?.returnDays ?? null) : returnDays,
    };
    if (existing)
      await query(
        conn,
        'UPDATE app_agenda_services SET waitlist_name=COALESCE(waitlist_name,display_name), ? WHERE id=? AND professional_id=?',
        [values, service, professionalId],
      );
    else
      await query(conn, 'INSERT INTO app_agenda_services SET ?', [
        { ...values, id: service, professional_id: professionalId },
      ]);
    const revision = await revise(conn, actor, professional, 'agenda.service_saved', service);
    return { id: service, displayName, durationMinutes, revision };
  });
}

async function replaceHours(db, actor, professionalId, input) {
  authorize(actor, true);
  const hours = normalizeHours(input?.hours);
  return transaction(db, async (conn) => {
    const professional = await lockProfessional(conn, professionalId);
    expectedRevision(professional, input.revision);
    const zone = await requireTimeZone(conn);
    const before = await weeklyHours(conn, professionalId);
    const now = Date.now();
    const blocks = await activeBlocks(conn, professionalId, now, Number.MAX_SAFE_INTEGER);
    const bookings = await activeBookings(conn, professionalId, now, Number.MAX_SAFE_INTEGER);
    const affected = conflictsFor(
      [...blocks, ...bookings].map((interval) => ({
        ...interval,
        startMs: Math.max(now, interval.startMs),
      })),
      before,
      hours,
      zone,
    );
    const affectedIds = new Set(affected.map((interval) => interval.id));
    const conflicts = blocks.filter((block) => affectedIds.has(block.id));
    const bookingConflicts = bookings.filter((booking) => affectedIds.has(booking.id));
    await query(conn, 'DELETE FROM app_agenda_hours WHERE professional_id=?', [professionalId]);
    if (hours.length)
      await query(
        conn,
        'INSERT INTO app_agenda_hours (professional_id,weekday,start_minute,end_minute) VALUES ?',
        [
          hours.map((period) => [
            professionalId,
            period.weekday,
            period.startMinute,
            period.endMinute,
          ]),
        ],
      );
    const revision = await revise(conn, actor, professional, 'agenda.hours_revised');
    return { hours, revision, conflicts, bookingConflicts };
  });
}

async function createBlock(db, actor, professionalId, input) {
  authorize(actor, true);
  return trackCapacityConflict(
    db,
    actor,
    transaction(db, async (conn) => {
      const professional = await lockProfessional(conn, professionalId);
      expectedRevision(professional, input?.revision);
      const zone = await requireTimeZone(conn);
      const startMs = clock.blockInstant(input.startLocal, zone);
      const endMs = clock.blockInstant(input.endLocal, zone);
      if (endMs <= startMs || endMs - startMs > 366 * clock.dayMs)
        throw fail('VALIDATION', 'O bloqueio deve ter fim posterior e duração de até 366 dias.');
      if ((await activeBlocks(conn, professionalId, startMs, endMs)).length)
        throw capacityConflict(
          professionalId,
          'blocked',
          'O período coincide com um bloqueio vigente.',
        );
      if ((await activeBookings(conn, professionalId, startMs, endMs)).length)
        throw capacityConflict(
          professionalId,
          'reserved',
          'O período coincide com uma reserva existente.',
        );
      const block = randomUUID();
      await query(
        conn,
        'INSERT INTO app_agenda_blocks (id,professional_id,start_ms,end_ms) VALUES (?,?,?,?)',
        [block, professionalId, startMs, endMs],
      );
      const revision = await revise(conn, actor, professional, 'agenda.block_created', block);
      return { id: block, startMs, endMs, revision };
    }),
  );
}

async function releaseBlock(db, actor, professionalId, blockId, input) {
  authorize(actor, true);
  id(blockId);
  return transaction(db, async (conn) => {
    const professional = await lockProfessional(conn, professionalId);
    expectedRevision(professional, input?.revision);
    const result = await query(
      conn,
      `UPDATE app_agenda_blocks SET released_at=UTC_TIMESTAMP(3)
       WHERE id=? AND professional_id=? AND released_at IS NULL`,
      [blockId, professionalId],
    );
    if (!result.affectedRows) throw fail('NOT_FOUND', 'Bloqueio vigente indisponível.');
    const revision = await revise(conn, actor, professional, 'agenda.block_released', blockId);
    return { revision };
  });
}

async function day(db, actor, professionalId, input) {
  authorize(actor);
  const date = clock.date(input?.date);
  const serviceId = input?.serviceId === undefined ? null : id(input.serviceId);
  return transaction(db, async (conn) => {
    const professional = await lockProfessional(conn, professionalId);
    const timeZone = await requireTimeZone(conn);
    const services = await readServices(conn, professionalId);
    const service = serviceId ? services.find((item) => item.id === serviceId) : services[0];
    if (serviceId && !service)
      throw fail('NOT_FOUND', 'Serviço indisponível para este profissional.');
    const hours = await weeklyHours(conn, professionalId);
    const { bounds, windows, warnings } = clock.windowsFor(date, hours, timeZone);
    const hasDay = bounds.startMs < bounds.endMs;
    const blocks = hasDay
      ? await activeBlocks(conn, professionalId, bounds.startMs, bounds.endMs)
      : [];
    const bookings = hasDay
      ? await activeBookings(conn, professionalId, bounds.startMs, bounds.endMs)
      : [];
    const outsideHours = (interval) =>
      !intervalCovered(
        {
          startMs: Math.max(interval.startMs, bounds.startMs),
          endMs: Math.min(interval.endMs, bounds.endMs),
        },
        windows,
      );
    return {
      professional,
      date: date.toString(),
      timeZone,
      bounds,
      windows,
      blocks: blocks.map((block) => ({ ...block, outsideHours: outsideHours(block) })),
      bookings: bookings.map(({ startMs, endMs }) => ({
        startMs,
        endMs,
        outsideHours: outsideHours({ startMs, endMs }),
      })),
      manageableBookings: hasDay
        ? await lifecycle.manageableBookings(conn, actor, professionalId, bounds)
        : [],
      services,
      serviceId: service?.id ?? null,
      offers: service
        ? offersFor(windows, [...blocks, ...bookings], service.durationMinutes).filter(
            (offer) => offer.startMs >= Date.now(),
          )
        : [],
      warnings,
    };
  });
}

module.exports = {
  professional: require('./professional'),
  recovery: {
    waitlist: require('./recovery/waitlist'),
    tasks: require('./recovery/tasks'),
    views: require('./recovery/views'),
  },
  indicators: require('./indicators'),
  reminders: require('./reminders'),
  pilot: require('./pilot'),
  catalog,
  configureZone,
  createProfessional,
  insertProfessional,
  renameProfessional,
  configuration,
  saveService,
  replaceHours,
  createBlock,
  createBooking,
  readBooking: lifecycle.readBooking,
  reschedulingOffers: lifecycle.reschedulingOffers,
  reschedule: lifecycle.reschedule,
  cancel: lifecycle.cancel,
  recordAttendance: lifecycle.recordAttendance,
  confirmManually: lifecycle.confirmManually,
  releaseBlock,
  day,
  lockProfessional,
  weeklyHours,
  readServices,
  activeBlocks,
  overlaps,
  intervalCovered,
  conflictsFor,
};
