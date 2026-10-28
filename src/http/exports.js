'use strict';
const express = require('express');
const excel = require('exceljs');
const { equal, isSupervisor } = require('../platform/security');
function createExportRouter({ auth, exports }) {
  const router = express.Router();
  router.use(async (req, res, next) => {
    try {
      const service = process.env.EXPORT_SERVICE_TOKEN,
        supplied = String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (service && equal(supplied, service)) return next();
      if (!isSupervisor(await auth.authenticate(req.headers))) return res.sendStatus(403);
      next();
    } catch {
      res.status(401).json({ error: 'UNAUTHENTICATED' });
    }
  });
  for (const route of exports.routes)
    router.get(route.path, async (req, res) => {
      try {
        const rows = await exports.read(route.path, req.params);
        res.setHeader('Cache-Control', 'no-store');
        if (route.json) return res.json(rows);
        const workbook = new excel.Workbook(),
          sheet = workbook.addWorksheet('Relatório');
        if (rows.length) {
          sheet.columns = Object.keys(rows[0]).map((key) => ({ header: key, key, width: 22 }));
          sheet.addRows(rows);
        }
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
        res.setHeader('Content-Disposition', 'attachment; filename="relatorio.xlsx"');
        await workbook.xlsx.write(res);
        res.end();
      } catch (error) {
        if (res.headersSent) return res.end();
        const status =
          error.code === 'INVALID_DATES' ? 400 : error.code === 'EXPORT_LIMIT' ? 422 : 503;
        res.status(status).json({
          error: status === 503 ? 'EXPORT_FAILED' : error.code,
          ...(status === 422 ? { message: error.message } : {}),
        });
      }
    });
  return router;
}
module.exports = { createExportRouter };
