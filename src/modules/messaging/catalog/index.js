'use strict';
const { query } = require('../../../platform/database');
const { fail, isSupervisor } = require('../../../platform/security');
const { validate } = require('./validation');
function createCatalog(database) {
  const execute = (sql, parameters = []) => query(database, sql, parameters);
  const checked = (actor, event, input) => {
    if (!isSupervisor(actor)) throw fail('FORBIDDEN');
    return validate(event, input);
  };
  return {
    listTemplates: (coded = false) =>
      execute('SELECT * FROM tab_templates' + (coded ? ' WHERE codigo_template IS NOT NULL' : '')),
    templatesByCode: (code) =>
      code
        ? execute('SELECT * FROM tab_templates WHERE codigo_template=?', [code])
        : execute('SELECT * FROM tab_templates WHERE codigo_template IS NOT NULL'),
    async findTemplate(actor, input) {
      const p = checked(actor, 'del_template', input);
      return execute('SELECT * FROM tab_templates WHERE id=?', [p.id]);
    },
    async addTemplate(actor, input) {
      const p = checked(actor, 'add_template', input);
      await execute(
        'INSERT INTO tab_templates (id,nome_template,texto_template,image_template) VALUES(UUID(),?,?,?)',
        [p.nome_template, p.texto_template, p.image_template],
      );
    },
    async updateTemplate(actor, input) {
      const p = checked(actor, 'upd_template', input);
      try {
        await execute('UPDATE tab_templates SET codigo_template=? WHERE id=?', [
          p.codigo_template,
          p.id,
        ]);
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY')
          throw fail('CONFLICT', 'Este código já está vinculado a outro modelo.');
        throw error;
      }
    },
    async deleteTemplate(actor, input) {
      const p = checked(actor, 'del_template', input);
      await execute('DELETE FROM tab_templates WHERE id=?', [p.id]);
    },
    reasons: () => execute('SELECT * FROM tab_statusen WHERE status=1 ORDER BY descricao'),
    async addReason(actor, input) {
      const p = checked(actor, 'add_sta', input);
      await execute('INSERT INTO tab_statusen (descricao,pedido) VALUES(?,?)', [
        p.descricao,
        p.pedido,
      ]);
    },
    async updateReason(actor, input) {
      const p = checked(actor, 'upd_sta', input);
      await execute('UPDATE tab_statusen SET descricao=?,pedido=? WHERE id=?', [
        p.descricao,
        p.pedido,
        p.id,
      ]);
    },
    async deleteReason(actor, input) {
      const p = checked(actor, 'del_sta', input);
      await execute('UPDATE tab_statusen SET status=0 WHERE id=?', [p.id]);
    },
  };
}
module.exports = { createCatalog };
