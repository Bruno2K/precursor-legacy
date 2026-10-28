'use strict';
const { query } = require('../../platform/database');
const { fail } = require('../../platform/errors');
const { filters } = require('./filters');
function bounded(rows) {
  if (rows.length > 10000) throw fail('VALIDATION', 'Limite de exportação: 10000 registros');
  return rows;
}
function createOperations(database) {
  return {
    agentCounts: () =>
      query(
        database,
        "SELECT fkto,'atendein' AS atendimentos,COUNT(*) AS total FROM tab_atendein GROUP BY fkto UNION ALL SELECT fkto,'encerrain',COUNT(*) FROM tab_encerrain WHERE dten>=CURRENT_DATE() AND dten<CURRENT_DATE()+INTERVAL 1 DAY GROUP BY fkto",
      ),
    messagesToday: async () => {
      const [row] = await query(
        database,
        "SELECT COALESCE(SUM(msgdir='o'),0) AS total,COALESCE(SUM(msgdir='i'),0) AS msgIn,(SELECT COUNT(*) FROM tab_atendein) AS atendeIn FROM tab_logs WHERE dt>=CURRENT_DATE() AND dt<CURRENT_DATE()+INTERVAL 1 DAY",
      );
      return row;
    },
    async logins(input, actor) {
      const period = filters(input, actor);
      return bounded(
        await query(
          database,
          `SELECT fkid,fkname,DATE_FORMAT(MIN(\`date\`),'%d/%m/%Y') AS dateForm,MIN(CASE WHEN status='login' THEN \`date\` END) AS minLogin,MAX(CASE WHEN status='logout' THEN \`date\` END) AS maxLogout,COUNT(CASE WHEN status='logout' THEN 1 END) AS contLogout FROM tab_logins WHERE \`date\` BETWEEN ? AND ? GROUP BY fkid,fkname,DATE(\`date\`) LIMIT 10001`,
          [period.start, period.end],
        ),
      );
    },
    async blocks(dates, actor) {
      if (!Array.isArray(dates) || dates.length !== 2) throw fail('VALIDATION', 'Datas inválidas');
      const period = filters({ start: dates[0], end: dates[1] }, actor);
      return bounded(
        await query(
          database,
          'SELECT * FROM tab_timeout WHERE data_bloqueio BETWEEN ? AND ? ORDER BY data_bloqueio DESC LIMIT 10001',
          [period.start, period.end],
        ),
      );
    },
  };
}
function filterPresence(rows, presence, onlineIds) {
  if (!['all', 'online', 'offline', 'unassigned'].includes(presence))
    throw fail('VALIDATION', 'Filtro de disponibilidade inválido');
  const online = new Set(onlineIds);
  return rows.filter(
    (row) =>
      presence === 'all' ||
      (presence === 'unassigned'
        ? !row.fkto
        : presence === 'online'
          ? online.has(row.fkto)
          : row.fkto && !online.has(row.fkto)),
  );
}
module.exports = { createOperations, filterPresence };
