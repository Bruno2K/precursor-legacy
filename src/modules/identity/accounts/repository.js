'use strict';
const { query, transaction } = require('../../../platform/database');
function createRepository(database) {
  const execute = (sql, parameters = []) => query(database, sql, parameters);
  async function change(id, sql, values) {
    return transaction(database, async (connection) => {
      const [account] = await query(
        connection,
        'SELECT id FROM tab_usuarios WHERE id=? AND status=1 FOR UPDATE',
        [id],
      );
      if (!account) return false;
      await query(connection, sql, values);
      await query(connection, 'DELETE FROM app_sessions WHERE user_id=?', [id]);
      return true;
    });
  }
  return {
    list: () =>
      execute(
        'SELECT id,perfil,nome,usuario,status,bloqueado,userLock FROM tab_usuarios WHERE status=1 ORDER BY nome',
      ),
    blocked: () =>
      execute('SELECT * FROM tab_timeout WHERE data_desbloqueio IS NULL ORDER BY nome_atendente'),
    create: (values) =>
      execute(
        'INSERT INTO tab_usuarios (id,perfil,nome,usuario,senha) VALUES(UUID(),?,?,?,?)',
        values,
      ),
    updateDetails: (id, values) =>
      change(id, 'UPDATE tab_usuarios SET perfil=?,nome=?,usuario=?,userLock=? WHERE id=?', [
        ...values,
        id,
      ]),
    updatePassword: (id, password) =>
      change(id, 'UPDATE tab_usuarios SET senha=? WHERE id=?', [password, id]),
    deactivate: (id) => change(id, 'UPDATE tab_usuarios SET status=0 WHERE id=?', [id]),
    revoke: (id) => execute('DELETE FROM app_sessions WHERE user_id=?', [id]),
    lock: (id) => execute('SELECT userLock FROM tab_usuarios WHERE id=?', [id]),
    setLock: (id, value) => execute('UPDATE tab_usuarios SET userLock=? WHERE id=?', [value, id]),
    track: (values) =>
      execute(
        'INSERT INTO tab_gestao_usuarios (supervisor,supervisorId,operador,operadorId,acao) VALUES(?,?,?,?,?)',
        values,
      ),
    transferTargets: (id) =>
      execute(
        'SELECT id,nome,usuario,perfil,status FROM tab_usuarios WHERE id != ? AND status=1 AND perfil=3',
        [id],
      ),
    audit: (id, name, status) =>
      execute('INSERT INTO tab_logins (id,fkid,fkname,status) VALUES(UUID(),?,?,?)', [
        id,
        name,
        status,
      ]),
  };
}
module.exports = { createRepository };
