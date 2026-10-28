'use strict';
const { transaction, query } = require('../../platform/database');
const { fail, text, isSupervisor } = require('../../platform/security');
async function unlock(pool, actor, input) {
  if (!actor || !isSupervisor(actor)) throw fail('FORBIDDEN');
  const id = text(input.id, 50),
    reason = text(input.motivo, 1000).trim();
  if (!id.trim() || !reason) throw fail('VALIDATION', 'Informe o motivo do desbloqueio.');
  return transaction(pool, async (conn) => {
    const rows = await query(
      conn,
      'SELECT fkid_atendente FROM tab_timeout WHERE id=? AND data_desbloqueio IS NULL FOR UPDATE',
      [id],
    );
    if (rows.length !== 1)
      throw fail('CONFLICT', 'Este bloqueio já foi resolvido ou não está disponível.');
    const target = rows[0].fkid_atendente;
    if (input.fkid_atendente !== target)
      throw fail('CONFLICT', 'O atendente não corresponde ao bloqueio selecionado.');
    const result = await query(
      conn,
      "UPDATE tab_usuarios SET bloqueado='não' WHERE id=? AND status=1",
      [target],
    );
    if (!result.affectedRows) throw fail('CONFLICT', 'O atendente não está disponível.');
    await query(
      conn,
      'UPDATE tab_timeout SET fkid_supervisor=?,nome_supervisor=?,motivo_desbloqueio=?,data_desbloqueio=NOW() WHERE id=? AND data_desbloqueio IS NULL',
      [actor.id, actor.nome, reason, id],
    );
  });
}
module.exports = { unlock };
