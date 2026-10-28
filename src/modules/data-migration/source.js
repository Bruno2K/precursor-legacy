'use strict';
const { query } = require('../../platform/database');
const { definitions } = require('./model');
function createSource(connection, { batchSize = 500 } = {}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5000)
    throw Error('Lote de migração inválido');
  return {
    async begin() {
      const tables = Object.keys(definitions);
      const engines = await query(
        connection,
        'SELECT TABLE_NAME,ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (' +
          tables.map(() => '?').join(',') +
          ')',
        tables,
      );
      if (
        tables.some(
          (table) => !engines.some((row) => row.TABLE_NAME === table && row.ENGINE === 'InnoDB'),
        )
      )
        throw Object.assign(
          Error('Restaure todas as tabelas do contrato em InnoDB antes do snapshot'),
          { code: 'LEGACY_SNAPSHOT_UNSAFE' },
        );

      await query(connection, 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await query(connection, 'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    },
    end: () => query(connection, 'ROLLBACK'),
    async *rows(table) {
      const definition = definitions[table];
      if (!definition) throw Error('Tabela fora do contrato de migração');
      const columns = definition.columns.map((name) => '`' + name + '`').join(',');
      let last = null;
      while (true) {
        const rows = await query(
          connection,
          'SELECT ' +
            columns +
            ' FROM `' +
            table +
            '`' +
            (last === null ? '' : ' WHERE `' + definition.key + '` > ?') +
            ' ORDER BY `' +
            definition.key +
            '` LIMIT ?',
          last === null ? [batchSize] : [last, batchSize],
        );
        for (const row of rows) yield row;
        if (rows.length < batchSize) break;
        const next = rows.at(-1)[definition.key];
        if (next === null || next === undefined || String(next) === String(last))
          throw Error('Paginação da origem não avançou');
        last = next;
      }
    },
    async duplicateLogins() {
      const groups = await query(
        connection,
        'SELECT usuario,COUNT(*) AS total FROM tab_usuarios GROUP BY usuario HAVING COUNT(*)>1',
      );
      const duplicates = [];
      for (const group of groups) {
        const rows = await query(
          connection,
          'SELECT id FROM tab_usuarios WHERE usuario=? ORDER BY id',
          [group.usuario],
        );
        if (rows.length !== Number(group.total))
          throw Error('Reconciliação de logins inconsistente no snapshot');
        duplicates.push({ total: Number(group.total), ids: rows.map((row) => String(row.id)) });
      }
      return duplicates;
    },
  };
}
module.exports = { createSource };
