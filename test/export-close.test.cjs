'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('fs/promises'),
  os = require('os'),
  path = require('path');
const { workbook } = require('../lib/exports'),
  { close, transfer } = require('../lib/conversations');
test('exportação só retorna depois de criar XLSX e texto não vira fórmula', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-export-'));
  let target;
  try {
    const url = await workbook(directory, 'report', [
      ['Dados', [{ nome: '=1+1', valor: '<img>' }]],
    ]);
    target = path.join(directory, path.basename(url));
    assert.ok((await fs.stat(target)).size > 0);
    const wb = new (require('exceljs').Workbook)();
    await wb.xlsx.readFile(target);
    assert.equal(wb.worksheets[0].getCell('A2').value, '=1+1');
  } finally {
    if (target) await fs.unlink(target);
    await fs.rmdir(directory);
  }
});
function db(handler) {
  const conn = {
    query(sql, p, cb) {
      try {
        cb(null, handler(sql, p));
      } catch (err) {
        cb(err);
      }
    },
    beginTransaction: (cb) => cb(),
    commit: (cb) => cb(),
    rollback: (cb) => cb(),
    release() {},
  };
  return { getConnection: (cb) => cb(null, conn) };
}
test('planilha com formatação estendida continua válida com UUID corrigido', async () => {
  const Excel = require('exceljs');
  const wb = new Excel.Workbook(),
    ws = wb.addWorksheet('Valores');
  ws.addRows([[10], [20], [30]]);
  ws.addConditionalFormatting({
    ref: 'A1:A3',
    rules: [
      {
        type: 'iconSet',
        iconSet: '3Stars',
        cfvo: [
          { type: 'percent', value: 0 },
          { type: 'percent', value: 33 },
          { type: 'percent', value: 67 },
        ],
      },
    ],
  });
  const buffer = await wb.xlsx.writeBuffer();
  const loaded = new Excel.Workbook();
  await loaded.xlsx.load(buffer);
  assert.equal(loaded.worksheets[0].getCell('A2').value, 20);
  assert.equal(loaded.worksheets[0].conditionalFormattings.length, 1);
});
test('supervisor encerra por sessionid e protocolo vem do registro, não do navegador', async () => {
  let closed;
  const pool = db((sql, p) => {
    if (sql.startsWith('SELECT * FROM tab_atendein')) {
      assert.match(sql, /sessionid=\?/);
      assert.equal(p[0], 'session-1');
      return [
        { sessionid: 'session-1', mobile: '5511999999999', fkto: 'owner', protocolo: 'original' },
      ];
    }
    if (sql.startsWith('SELECT id FROM tab_statusen')) return [{ id: 1 }];
    if (sql.startsWith('INSERT INTO tab_encerrain')) closed = p[0];
    return {};
  });
  await close(
    pool,
    { id: 'manager', perfil: 1 },
    { sessionid: 'session-1', status: 1, protocolo: 'forjado' },
    true,
  );
  assert.equal(closed.protocolo, 'original');
});
test('transferência valida proprietário dentro da transação antes de mudar responsável', async () => {
  let updated = false;
  const pool = db((sql) => {
    if (sql.startsWith('SELECT id,nome')) return [{ id: 'target', nome: 'Destino' }];
    if (sql.startsWith('SELECT *')) return [{ sessionid: 'session', fkto: 'owner' }];
    if (sql.startsWith('UPDATE')) updated = true;
    return [];
  });
  await assert.rejects(
    transfer(pool, { id: 'intruder' }, { mobile: '5511999999999', targetId: 'target' }),
    { code: 'FORBIDDEN' },
  );
  assert.equal(updated, false);
});
