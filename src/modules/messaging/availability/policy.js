'use strict';
const { fail } = require('../../../platform/errors');
function defaults() {
  return {
    timezone: 'America/Sao_Paulo',
    manual: {
      enabled: false,
      message:
        'No momento nossa operação está ausente. Retornaremos seu contato assim que possível.',
    },
    schedule: {
      enabled: false,
      week: Array.from({ length: 7 }, (_, day) => ({
        day,
        enabled: day > 0 && day < 6,
        start: '08:00',
        end: '18:00',
      })),
    },
    outsideMessage:
      'Estamos fora do horário de atendimento. Retornaremos seu contato no próximo período de atendimento.',
    weekendMessage:
      'Não estamos atendendo neste fim de semana. Retornaremos seu contato no próximo dia de atendimento.',
    holidayMessage:
      'Hoje nossa operação não está atendendo por motivo de feriado. Retornaremos seu contato no próximo dia de atendimento.',
    holidaysEnabled: false,
    holidays: [],
  };
}
function validate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw fail('VALIDATION', 'Configuração inválida.');
  const text = (s, max = 2000) => {
    if (typeof s !== 'string' || !s.trim() || s.length > max)
      throw fail('VALIDATION', 'Preencha as mensagens com até ' + max + ' caracteres.');
    return s.trim();
  };
  const bool = (b) => {
    if (typeof b !== 'boolean') throw fail('VALIDATION', 'Selecione a ativação das regras.');
    return b;
  };
  let timezone;
  try {
    timezone = new Intl.DateTimeFormat('pt-BR', { timeZone: value.timezone }).resolvedOptions()
      .timeZone;
  } catch (_) {
    throw fail('VALIDATION', 'Fuso horário inválido.');
  }
  if (typeof value.timezone !== 'string' || value.timezone.length > 80)
    throw fail('VALIDATION', 'Fuso horário inválido.');
  if (!Array.isArray(value.schedule?.week) || value.schedule.week.length !== 7)
    throw fail('VALIDATION', 'Configure os sete dias da semana.');
  const seen = new Set();
  const week = value.schedule.week
    .map((row) => {
      if (!row || typeof row !== 'object') throw fail('VALIDATION', 'Dia da semana inválido.');
      if (!Number.isInteger(row.day) || row.day < 0 || row.day > 6 || seen.has(row.day))
        throw fail('VALIDATION', 'Dia da semana inválido ou duplicado.');
      seen.add(row.day);
      const valid = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
      if (!valid(row.start) || !valid(row.end) || (row.enabled && row.start >= row.end))
        throw fail('VALIDATION', 'O início deve ser anterior ao fim, no mesmo dia.');
      return { day: row.day, enabled: bool(row.enabled), start: row.start, end: row.end };
    })
    .sort((a, b) => a.day - b.day);
  if (!Array.isArray(value.holidays) || value.holidays.length > 60)
    throw fail('VALIDATION', 'Cadastre até 60 feriados.');
  const dates = new Set();
  const holidays = value.holidays.map((row) => {
    if (!row || typeof row !== 'object') throw fail('VALIDATION', 'Feriado inválido.');
    if (
      typeof row.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
      !Number.isFinite(Date.parse(row.date)) ||
      new Date(row.date).toISOString().slice(0, 10) !== row.date ||
      dates.has(row.date)
    )
      throw fail('VALIDATION', 'Data de feriado inválida ou duplicada.');
    dates.add(row.date);
    return {
      date: row.date,
      name: text(row.name, 100),
      message: row.message ? text(row.message) : '',
    };
  });
  const settings = {
    timezone,
    manual: { enabled: bool(value.manual?.enabled), message: text(value.manual?.message) },
    schedule: { enabled: bool(value.schedule.enabled), week },
    outsideMessage: text(value.outsideMessage),
    weekendMessage: text(value.weekendMessage),
    holidayMessage: text(value.holidayMessage),
    holidaysEnabled: bool(value.holidaysEnabled),
    holidays,
  };
  if (Buffer.byteLength(JSON.stringify(settings)) > 50000)
    throw fail('VALIDATION', 'Reduza o tamanho das mensagens de feriado.');
  return settings;
}
function evaluate(config, now = new Date()) {
  if (!config?.configured) return { closed: false, reason: 'unconfigured' };
  const s = config.settings;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: s.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value]),
  );
  const date = parts.year + '-' + parts.month + '-' + parts.day,
    time = parts.hour + ':' + parts.minute,
    day = new Date(date + 'T12:00:00Z').getUTCDay();
  let reason, message;
  if (s.manual.enabled) {
    reason = 'manual';
    message = s.manual.message;
  } else {
    const holiday = s.holidaysEnabled ? s.holidays.find((h) => h.date === date) : null,
      hours = s.schedule.week.find((w) => w.day === day);
    if (holiday) {
      reason = 'holiday:' + date;
      message = holiday.message || s.holidayMessage;
    } else if (s.schedule.enabled && (!hours.enabled || time < hours.start || time >= hours.end)) {
      reason = day === 0 || day === 6 ? 'weekend' : 'outside';
      message = reason === 'weekend' ? s.weekendMessage : s.outsideMessage;
    }
  }
  return reason
    ? { closed: true, reason, message, date, revision: config.revision }
    : { closed: false, reason: 'open', date };
}
module.exports = { defaults, validate, evaluate };
