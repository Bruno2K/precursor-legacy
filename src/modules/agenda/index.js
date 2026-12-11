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

function audit(conn, actor, action, resource) {
  return query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
    actor.id,
    action,
    resource,
  ]);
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

function professionalView(row) {
  return { id: row.id, displayName: row.display_name, revision: row.revision };
}

// Shared capacity guard. The caller holds a pool transaction until all interval writes are committed.
async function lockProfessional(conn, professionalId) {
  const [row] = await query(
    conn,
    'SELECT id,display_name,revision FROM app_agenda_professionals WHERE id=? FOR UPDATE',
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
    `SELECT id,display_name AS displayName,duration_minutes AS durationMinutes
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

async function createProfessional(db, actor, input) {
  authorize(actor, true);
  const displayName = name(input?.displayName);
  const professionalId = randomUUID();
  return transaction(db, async (conn) => {
    await requireTimeZone(conn, true);
    await query(conn, 'INSERT INTO app_agenda_professionals (id,display_name) VALUES (?,?)', [
      professionalId,
      displayName,
    ]);
    await audit(conn, actor, 'agenda.professional_created', professionalId);
    return { id: professionalId, displayName, revision: 1 };
  });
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

async function saveService(db, actor, professionalId, serviceId, input) {
  authorize(actor, true);
  const displayName = name(input?.displayName);
  const service = serviceId == null ? randomUUID() : id(serviceId);
  const durationMinutes = input?.durationMinutes;
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440)
    throw fail('VALIDATION', 'A duração deve ser de 1 a 1440 minutos.');
  return transaction(db, async (conn) => {
    const professional = await lockProfessional(conn, professionalId);
    expectedRevision(professional, input.revision);
    if (serviceId == null) {
      await query(
        conn,
        'INSERT INTO app_agenda_services (id,professional_id,display_name,duration_minutes) VALUES (?,?,?,?)',
        [service, professionalId, displayName, durationMinutes],
      );
    } else {
      const result = await query(
        conn,
        'UPDATE app_agenda_services SET display_name=?,duration_minutes=? WHERE id=? AND professional_id=?',
        [displayName, durationMinutes, service, professionalId],
      );
      if (!result.affectedRows)
        throw fail('NOT_FOUND', 'Serviço indisponível para este profissional.');
    }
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
    const affected = conflictsFor(
      blocks.map((block) => ({
        ...block,
        startMs: Math.max(now, block.startMs),
      })),
      before,
      hours,
      zone,
    );
    const affectedIds = new Set(affected.map((block) => block.id));
    const conflicts = blocks.filter((block) => affectedIds.has(block.id));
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
    return { hours, revision, conflicts };
  });
}

async function createBlock(db, actor, professionalId, input) {
  authorize(actor, true);
  return transaction(db, async (conn) => {
    const professional = await lockProfessional(conn, professionalId);
    expectedRevision(professional, input?.revision);
    const zone = await requireTimeZone(conn);
    const startMs = clock.blockInstant(input.startLocal, zone);
    const endMs = clock.blockInstant(input.endLocal, zone);
    if (endMs <= startMs || endMs - startMs > 366 * clock.dayMs)
      throw fail('VALIDATION', 'O bloqueio deve ter fim posterior e duração de até 366 dias.');
    if ((await activeBlocks(conn, professionalId, startMs, endMs)).length)
      throw fail('CONFLICT', 'O período coincide com um bloqueio vigente.');
    const block = randomUUID();
    await query(
      conn,
      'INSERT INTO app_agenda_blocks (id,professional_id,start_ms,end_ms) VALUES (?,?,?,?)',
      [block, professionalId, startMs, endMs],
    );
    const revision = await revise(conn, actor, professional, 'agenda.block_created', block);
    return { id: block, startMs, endMs, revision };
  });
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
    const blocks =
      bounds.startMs < bounds.endMs
        ? await activeBlocks(conn, professionalId, bounds.startMs, bounds.endMs)
        : [];
    return {
      professional,
      date: date.toString(),
      timeZone,
      bounds,
      windows,
      blocks: blocks.map((block) => ({
        ...block,
        outsideHours: !intervalCovered(
          {
            startMs: Math.max(block.startMs, bounds.startMs),
            endMs: Math.min(block.endMs, bounds.endMs),
          },
          windows,
        ),
      })),
      services,
      serviceId: service?.id ?? null,
      offers: service ? offersFor(windows, blocks, service.durationMinutes) : [],
      warnings,
    };
  });
}

module.exports = {
  catalog,
  configureZone,
  createProfessional,
  renameProfessional,
  configuration,
  saveService,
  replaceHours,
  createBlock,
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
