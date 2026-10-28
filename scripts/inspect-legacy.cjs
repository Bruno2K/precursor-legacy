'use strict';
require('dotenv').config();
const fs = require('node:fs'),
  path = require('node:path');
const { dbcc, end } = require('../database/dbcc'),
  { query } = require('../lib/db');
(async () => {
  const schema = fs.readFileSync(path.join(__dirname, '../database/schema.sql'), 'utf8');
  const expected = [
    ...schema.matchAll(/CREATE TABLE IF NOT EXISTS `([a-zA-Z0-9_]+)` \(([\s\S]*?)\) ENGINE/g),
  ].map((match) => ({
    table: match[1],
    columns: [...match[2].matchAll(/^\s*`([a-zA-Z0-9_]+)`/gm)].map((column) => column[1]),
  }));
  if (!expected.length) throw Error('Schema de referência indisponível.');
  const actual = await query(
    dbcc,
    'SELECT TABLE_NAME,COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()',
  );
  const report = {
    scope: 'Inventário de compatibilidade; leitura apenas. Não certifica sozinho uma importação.',
    missingTables: [],
    missingColumns: [],
    rows: {},
  };
  for (const table of expected) {
    const columns = actual
      .filter((row) => row.TABLE_NAME === table.table)
      .map((row) => row.COLUMN_NAME);
    if (!columns.length) {
      report.missingTables.push(table.table);
      continue;
    }
    for (const column of table.columns)
      if (!columns.includes(column)) report.missingColumns.push(table.table + '.' + column);
    const [result] = await query(dbcc, 'SELECT COUNT(*) AS total FROM `' + table.table + '`');
    report.rows[table.table] = Number(result.total);
  }
  if (!report.missingTables.includes('tab_usuarios')) {
    const [duplicates] = await query(
      dbcc,
      'SELECT COUNT(*) AS total FROM (SELECT usuario FROM tab_usuarios GROUP BY usuario HAVING COUNT(*)>1) duplicate_logins',
    );
    report.duplicateLoginGroups = Number(duplicates.total);
  }
  console.info(JSON.stringify(report, null, 2));
  if (report.missingTables.length || report.missingColumns.length || report.duplicateLoginGroups)
    process.exitCode = 1;
})()
  .catch((error) => {
    console.error('Inventário interrompido:', error.code || error.message);
    process.exitCode = 1;
  })
  .finally(end);
