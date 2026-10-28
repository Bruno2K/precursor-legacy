'use strict';
const { parseTimestamp } = require('../../platform/dates');
const { fail, isSupervisor } = require('../../platform/security');
const fields = {
  mobile: ['mobile', 'like'],
  codigoDoador: ['codigoDoador', '='],
  protocolo: ['protocolo', '='],
  nome: ['nome', 'like'],
  atendente: ['atendente', 'like'],
  status: ['status', '='],
  situation: ['situation', '='],
  atendir: ['atendir', '='],
  origem: ['origem', '='],
};
function filters(input = {}, user) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw fail('VALIDATION', 'Filtros inválidos');
  const clauses = [],
    params = [];
  for (const [key, value] of Object.entries(input)) {
    if (!Object.prototype.hasOwnProperty.call(fields, key) && !['start', 'end'].includes(key))
      throw fail('VALIDATION', 'Filtro desconhecido');
    if (!fields[key] || value === '' || value == null) continue;
    if (typeof value !== 'string' || value.length > 250) throw fail('VALIDATION');
    const [column, op] = fields[key];
    clauses.push(`r.${column} ${op === 'like' ? 'LIKE' : '='} ?`);
    params.push(op === 'like' ? `%${value.replace(/[\\%_]/g, '\\$&')}%` : value);
  }
  const start =
    input.start || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10) + ' 00:00:00';
  const end = input.end || new Date().toISOString().slice(0, 10) + ' 23:59:59';
  const startTime = parseTimestamp(start),
    endTime = parseTimestamp(end);
  if (
    startTime === null ||
    endTime === null ||
    endTime < startTime ||
    endTime - startTime > 366 * 86400000
  )
    throw fail('VALIDATION', 'Selecione um período de até 366 dias');
  clauses.push('r.dtatendimento BETWEEN ? AND ?');
  params.push(start, end);
  if (user && !isSupervisor(user)) {
    clauses.push('r.fkto=?');
    params.push(user.id);
  }
  return { sql: clauses.join(' AND '), params, start, end };
}
module.exports = { filters };
