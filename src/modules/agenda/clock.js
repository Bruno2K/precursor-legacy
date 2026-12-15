'use strict';
const { Temporal } = require('@js-temporal/polyfill');
const { fail } = require('../../platform/security');

const minuteMs = 60_000;
const dayMs = 24 * 60 * minuteMs;
const dateFormat = /^(20\d\d)-\d\d-\d\d$/;

function timeZone(value) {
  if (
    typeof value !== 'string' ||
    value.length > 64 ||
    !/^(UTC|[A-Za-z_]+\/[A-Za-z0-9_+/-]+)$/.test(value)
  )
    throw fail('VALIDATION', 'Informe um fuso IANA, como America/Sao_Paulo.');
  try {
    return new Intl.DateTimeFormat('pt-BR', { timeZone: value }).resolvedOptions().timeZone;
  } catch (_) {
    throw fail('VALIDATION', 'Fuso horário inválido.');
  }
}

function date(value) {
  if (typeof value !== 'string' || !dateFormat.test(value))
    throw fail('VALIDATION', 'Informe a data da agenda entre 2000 e 2099.');
  try {
    return Temporal.PlainDate.from(value);
  } catch (_) {
    throw fail('VALIDATION', 'Data da agenda inválida.');
  }
}

function dateAt(instant, zone) {
  return Temporal.Instant.fromEpochMilliseconds(instant).toZonedDateTimeISO(zone).toPlainDate();
}

function boundaries(day, zone) {
  return {
    startMs: day.toZonedDateTime(zone).epochMilliseconds,
    endMs: day.add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds,
  };
}

function exactInstant(clock, zone) {
  const early = clock.toZonedDateTime(zone, { disambiguation: 'earlier' });
  const late = clock.toZonedDateTime(zone, { disambiguation: 'later' });
  if (early.epochMilliseconds === late.epochMilliseconds) return early.epochMilliseconds;
  if (!early.toPlainDateTime().equals(clock))
    throw fail('VALIDATION', 'Horário inexistente no fuso da clínica. Escolha outro horário.');
  throw fail('VALIDATION', 'Horário ambíguo no fuso da clínica. Escolha outro horário.');
}

function blockInstant(value, zone) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(value))
    throw fail('VALIDATION', 'Informe data e horário locais dos bloqueios.');
  const day = date(value.slice(0, 10));
  const hour = Number(value.slice(11, 13));
  const minute = Number(value.slice(14));
  if (hour > 23 || minute > 59) throw fail('VALIDATION', 'Horário de bloqueio inválido.');
  return exactInstant(day.toPlainDateTime({ hour, minute }), zone);
}

function weeklyBoundary(day, minutes, zone) {
  if (minutes === 0) return day.toZonedDateTime(zone).epochMilliseconds;
  if (minutes === 1440) return day.add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds;
  const time = { hour: Math.floor(minutes / 60), minute: minutes % 60 };
  return exactInstant(day.toPlainDateTime(time), zone);
}

function windowsFor(day, hours, zone) {
  const bounds = boundaries(day, zone);
  const windows = [];
  const warnings = [];
  if (bounds.startMs === bounds.endMs)
    return { bounds, windows, warnings: ['DATA_INEXISTENTE_NO_FUSO'] };
  for (const work of hours.filter((row) => row.weekday === day.dayOfWeek)) {
    try {
      const startMs = weeklyBoundary(day, work.startMinute, zone);
      const endMs = weeklyBoundary(day, work.endMinute, zone);
      if (startMs < endMs) windows.push({ startMs, endMs });
    } catch (error) {
      if (error.code !== 'VALIDATION') throw error;
      warnings.push('LIMITE_DE_EXPEDIENTE_INDEFINIDO_NO_FUSO');
    }
  }
  return { bounds, windows, warnings };
}

module.exports = { minuteMs, dayMs, timeZone, date, dateAt, boundaries, windowsFor, blockInstant };
