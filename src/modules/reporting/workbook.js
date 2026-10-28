'use strict';
const path = require('path'),
  fs = require('fs'),
  crypto = require('crypto'),
  Excel = require('exceljs');
const { fail } = require('../../platform/security');
async function workbook(directory, prefix, sheets) {
  const wb = new Excel.Workbook();
  for (const [name, rows] of sheets) {
    if (rows.length > 50000) throw fail('VALIDATION', 'Reduza o período da exportação');
    const ws = wb.addWorksheet(name);
    if (rows.length) {
      ws.columns = Object.keys(rows[0]).map((key) => ({ header: key, key, width: 22 }));
      ws.addRows(rows);
    }
  }
  const filename = prefix + crypto.randomUUID() + '.xlsx',
    target = path.join(directory, filename);
  try {
    await wb.xlsx.writeFile(target);
    return '/downloads/' + filename;
  } catch (err) {
    await fs.promises.unlink(target).catch(() => {});
    throw err;
  }
}
module.exports = { workbook };
