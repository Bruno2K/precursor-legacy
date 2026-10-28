'use strict';
const { query } = require('../../platform/database');
const { fail } = require('../../platform/security');
const { filters } = require('./filters');
const unified = `SELECT a.sessionid,a.mobile,a.name AS nome,a.fkto,a.fkname AS atendente,a.codigoDoador,a.protocolo,a.banco,a.origem,a.atendir,
  a.dten AS dtatendimento,a.dtin,a.dtat,a.dten,s.descricao AS status,'Encerrado' AS situation,
  (SELECT m.filename FROM tab_ativo m WHERE m.mobile=a.mobile ORDER BY m.dtcadastro DESC,m.id DESC LIMIT 1) AS filename
  FROM tab_encerrain a LEFT JOIN tab_statusen s ON s.id=a.status
 UNION ALL SELECT a.sessionid,a.mobile,a.name,a.fkto,a.fkname,a.codigoDoador,a.protocolo,NULL,a.origem,a.atendir,a.dtat,a.dtin,a.dtat,NULL,'-','Atendimento','-' FROM tab_atendein a
 UNION ALL SELECT a.sessionBotCcs,a.mobile,a.name,NULL,'-',NULL,a.protocolo,NULL,a.origem,'in',a.dtin,a.dtin,NULL,NULL,'-','Fila','-' FROM tab_filain a`;
async function report(db, payload, user, { exporting = false, closedOnly = false } = {}) {
  if (payload.params !== undefined || payload.transbordoDt !== undefined)
    throw fail('VALIDATION', 'Atualize a página para usar os novos filtros');
  const f = filters(payload.filters || {}, user);
  let sql = f.sql;
  if (closedOnly) sql += " AND r.situation='Encerrado'";
  const offset = Number(payload.limit || 0);
  const pageSize = payload.pageSize === undefined ? 20 : Number(payload.pageSize);
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100)
    throw fail('VALIDATION', 'Tamanho de página inválido');
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) throw fail('VALIDATION');
  const counts = await query(
    db,
    `SELECT COUNT(*) AS total FROM (${unified}) r WHERE ${sql}`,
    f.params,
  );
  if (exporting && Number(counts[0].total) > 10000)
    throw fail('VALIDATION', 'Limite de exportação: 10000 conversas. Reduza o período/filtros.');
  const rows = await query(
    db,
    `SELECT r.*,DATE_FORMAT(r.dtatendimento,'%H:%i') AS hora,DATE_FORMAT(r.dtatendimento,'%d/%m/%Y') AS data,
    DATE(r.dtin) AS dtatende,TIME(r.dtin) AS hratende,DATE(r.dten) AS dtencerra,TIME(r.dten) AS hrencerra
    FROM (${unified}) r WHERE ${sql} ORDER BY r.dtatendimento DESC,r.sessionid DESC LIMIT ? OFFSET ?`,
    [...f.params, exporting ? 10000 : pageSize, exporting ? 0 : offset],
  );
  const stats = await query(
    db,
    `SELECT COALESCE(SUM(l.msgdir='i'),0) AS received,COALESCE(SUM(l.msgdir='o'),0) AS sent,COALESCE(SUM(l.msgdir='o' AND l.ack=3),0) AS read_count,COUNT(*) AS total
    FROM tab_logs l JOIN (${unified}) r ON r.sessionid=l.sessionid WHERE ${sql}`,
    f.params,
  );
  let logs = [];
  if (exporting && rows.length) {
    logs = await query(
      db,
      'SELECT sessionid,fromid,fromname,toid,toname,msgdir,msgtype,msgtext,msgurl,msgcaption FROM tab_logs WHERE sessionid IN (?) ORDER BY sessionid,dt LIMIT 50001',
      [rows.map((r) => r.sessionid)],
    );
    if (logs.length > 50000)
      throw fail('VALIDATION', 'Limite de exportação: 50000 mensagens. Reduza o período.');
  }
  return {
    timezone: process.env.DB_TIMEZONE_OFFSET || '+00:00',
    count: Number(counts[0].total),
    reportadata: rows,
    messages: { ...stats[0], read: stats[0].read_count },
    logs,
  };
}
async function dashboard(db, onlineIds = []) {
  const [totals] = await query(
    db,
    `SELECT (SELECT COUNT(*) FROM tab_atendein) AS active,
    (SELECT COUNT(*) FROM tab_filain WHERE status=1) AS waiting,
    (SELECT COUNT(*) FROM tab_encerrain WHERE dten>=CURRENT_DATE() AND dten<CURRENT_DATE()+INTERVAL 1 DAY) AS closed,
    (SELECT AVG(TIMESTAMPDIFF(SECOND,dtat,dten)) FROM tab_encerrain WHERE dten>=CURRENT_DATE() AND dten<CURRENT_DATE()+INTERVAL 1 DAY AND dtat IS NOT NULL AND dten>=dtat) AS tma_seconds,
    (SELECT MAX(TIMESTAMPDIFF(SECOND,dtin,NOW())) FROM tab_filain WHERE status=1) AS oldest_wait_seconds`,
  );
  const rows = await query(db, 'SELECT fkto,COUNT(*) AS total FROM tab_atendein GROUP BY fkto');
  const online = new Set(onlineIds);
  let assignedOnline = 0,
    assignedOffline = 0,
    unassigned = 0;
  for (const row of rows) {
    if (!row.fkto) unassigned += Number(row.total);
    else if (online.has(row.fkto)) assignedOnline += Number(row.total);
    else assignedOffline += Number(row.total);
  }
  return {
    ...totals,
    active: Number(totals.active),
    assigned_online: assignedOnline,
    assigned_offline: assignedOffline,
    unassigned,
    updated_at: new Date().toISOString(),
    timezone: process.env.DB_TIMEZONE_OFFSET || '+00:00',
    tma_definition:
      'Média de dten-dtat dos atendimentos encerrados hoje (segundos). Esperas assíncronas estão incluídas.',
  };
}
module.exports = {
  filters,
  report,
  dashboard,
  unified,
  ...require('./operations'),
  ...require('./legacy-exports'),
  ...require('./workbook'),
};
