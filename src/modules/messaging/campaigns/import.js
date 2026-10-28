'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { query, withLock, transaction } = require('../../../platform/database');
const { fail, mobile, text } = require('../../../platform/security');

async function importContacts(pool, input) {
  if (!Array.isArray(input) || !input.length || input.length > 1000)
    throw fail('VALIDATION', 'Selecione de 1 a 1000 contatos.');
  const rows = input.map((row, index) => {
    try {
      if (row.commandId && !/^[a-f0-9]{32}$/.test(row.commandId)) throw fail('VALIDATION');
      if (!row.nome?.trim() || !row.filename?.trim()) throw fail('VALIDATION');
      return {
        ...row,
        telefone: mobile(row.telefone),
        nome: text(row.nome, 200),
        banco: text(row.banco || '', 50),
        codigoDoador: text(row.codigoDoador || '', 50),
        filename: text(row.filename, 50),
        codigo_template: text(row.codigo_template, 250),
      };
    } catch (_) {
      throw fail('VALIDATION', `Revise os campos da linha ${index + 2}.`);
    }
  });
  // Serialize imports across workers and commit the whole batch, without a schema change.
  return withLock(pool, 'larmaria:contact-import', () =>
    transaction(pool, async (conn) => {
      for (const code of new Set(rows.map((row) => row.codigo_template))) {
        if (
          !code ||
          !(await query(conn, 'SELECT id FROM tab_templates WHERE codigo_template=?', [code]))
            .length
        )
          throw fail('VALIDATION', 'O modelo selecionado não está mais disponível.');
      }
      const existing = await query(
        conn,
        'SELECT id,mobile,status FROM tab_ativo WHERE status=0 OR id IN (?)',
        [
          rows.map((row) =>
            row.commandId
              ? createHash('sha256')
                  .update(row.commandId + ':' + row.telefone)
                  .digest('hex')
                  .slice(0, 48)
              : '',
          ),
        ],
      );
      const seen = new Set(
        existing.filter((row) => Number(row.status) === 0).map((row) => String(row.mobile)),
      );
      const ids = new Set(existing.map((row) => row.id));
      const fresh = rows.filter((row) => {
        row.importId = row.commandId
          ? createHash('sha256')
              .update(row.commandId + ':' + row.telefone)
              .digest('hex')
              .slice(0, 48)
          : randomUUID();
        if (seen.has(row.telefone) || ids.has(row.importId)) return false;
        seen.add(row.telefone);
        return true;
      });
      const daily = await query(
        conn,
        'SELECT COUNT(*) AS total FROM tab_ativo WHERE dtcadastro>=CURRENT_DATE() AND dtcadastro<CURRENT_DATE()+INTERVAL 1 DAY',
      );
      const limit = Number(process.env.MAX_DAILY_IMPORT_ROWS || 10000);
      if (Number(daily[0].total) + fresh.length > limit)
        throw fail('VALIDATION', 'O lote excede o limite diário. Nenhum contato foi importado.');
      for (const row of fresh) {
        await query(
          conn,
          'INSERT INTO tab_ativo (id,nome,mobile,codigoDoador,banco,filename,quantidade,codigo_template,cpf) VALUES (?,?,?,?,?,?,?,?,?)',
          [
            row.importId,
            row.nome,
            row.telefone,
            row.codigoDoador,
            row.banco,
            row.filename,
            rows.length,
            row.codigo_template,
            '',
          ],
        );
      }
      return { received: rows.length, inserted: fresh.length, skipped: rows.length - fresh.length };
    }),
  );
}
module.exports = { importContacts };
