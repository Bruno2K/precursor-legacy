'use strict';
const { query } = require('../../platform/database');
const { parseTimestamp } = require('../../platform/dates');
const { fail } = require('../../platform/errors');
const definitions = [
  ['/filain/', 'SELECT * FROM tab_filain ORDER BY dtin'],
  ['/atendein/', 'SELECT * FROM tab_atendein ORDER BY dtin'],
  [
    '/timeout/:datein/:datefn',
    'SELECT * FROM tab_timeoutlogs WHERE dtout BETWEEN ? AND ? ORDER BY dtout',
    true,
  ],
  [
    '/encerrain/:datein/:datefn',
    'SELECT * FROM tab_encerrain WHERE dten BETWEEN ? AND ? ORDER BY dten',
    true,
  ],
  ['/status/encerramentos/', 'SELECT * FROM tab_statusen ORDER BY id'],
  ['/json/fila/', 'SELECT * FROM tab_filain WHERE status<>2 ORDER BY dtin', false, true],
  ['/json/atende/', 'SELECT * FROM tab_atendein ORDER BY dtin', false, true],
  [
    '/json/encerra/:datein/:datefn',
    'SELECT * FROM tab_encerrain WHERE dten BETWEEN ? AND ? ORDER BY dten',
    true,
    true,
  ],
];
function dates(start, end) {
  if (
    ![start, end].every(
      (value) => typeof value === 'string' && value.length === 10 && parseTimestamp(value) !== null,
    )
  )
    throw fail('INVALID_DATES');
  const distance = parseTimestamp(end) - parseTimestamp(start);
  if (distance < 0 || distance > 366 * 86400000) throw fail('INVALID_DATES');
  return [start + ' 00:00:00', end + ' 23:59:59'];
}
function createLegacyExports(database) {
  return {
    routes: definitions.map(([path, , , json]) => ({ path, json: !!json })),
    async read(path, { datein, datefn } = {}) {
      const entry = definitions.find((definition) => definition[0] === path);
      if (!entry) throw fail('NOT_FOUND');
      const rows = await query(
        database,
        entry[1] + ' LIMIT 10001',
        entry[2] ? dates(datein, datefn) : [],
      );
      if (rows.length > 10000)
        throw fail('EXPORT_LIMIT', 'Máximo de 10000 registros; reduza o período.');
      return rows;
    },
  };
}
module.exports = { createLegacyExports, dates };
