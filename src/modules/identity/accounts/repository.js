'use strict';
const { query, transaction } = require('../../../platform/database');
const { insertProfessional } = require('../../agenda');
const { recoverRevoked } = require('../../teams');
const { publication, clearDelegation } = require('../../access');
const { randomUUID } = require('node:crypto');
const { fail } = require('../../../platform/security');
async function linkProfessional(conn, userId, link) {
  const [row] = await query(conn, 'SELECT id FROM app_agenda_professionals WHERE id=? FOR UPDATE', [
    link.professionalId,
  ]);
  if (!row) throw fail('VALIDATION', 'Cadastro profissional indisponível.');
  try {
    await query(
      conn,
      'INSERT INTO app_professional_access (user_id,professional_id) VALUES (?,?)',
      [userId, link.professionalId],
    );
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY')
      throw fail('CONFLICT', 'Este cadastro já tem uma conta vinculada.');
    throw error;
  }
  await query(conn, 'UPDATE app_agenda_professionals SET category=?,specialty=? WHERE id=?', [
    link.category,
    link.specialty,
    link.professionalId,
  ]);
}
function createRepository(database) {
  const execute = (sql, parameters = []) => query(database, sql, parameters);
  async function change(id, sql, values, before) {
    return transaction(database, async (connection) => {
      const [account] = await query(
        connection,
        'SELECT id,perfil FROM tab_usuarios WHERE id=? AND status=1 FOR UPDATE',
        [id],
      );
      if (!account) return false;
      if (before) await before(connection, account);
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
    create: (values, link, actor) =>
      transaction(database, async (conn) => {
        const id = randomUUID();
        let newProfessionalId;
        if (link?.createProfessional) {
          const professional = await insertProfessional(conn, actor, values[1], {
            fromAccount: true,
          });
          newProfessionalId = professional.id;
        }
        await query(
          conn,
          'INSERT INTO tab_usuarios (id,perfil,nome,usuario,senha) VALUES(?,?,?,?,?)',
          [id, ...values],
        );
        if (link)
          await linkProfessional(
            conn,
            id,
            newProfessionalId ? { ...link, professionalId: newProfessionalId } : link,
          );
      }),
    updateDetails: (id, values, link, expectedRole, expectedProfessionalId) =>
      change(
        id,
        'UPDATE tab_usuarios SET perfil=?,nome=?,usuario=?,userLock=COALESCE(?,userLock) WHERE id=?',
        [...values, id],
        async (conn, account) => {
          const currentRole = Number(account.perfil);
          const nextRole = Number(values[0]);
          if (expectedRole !== undefined && Number(expectedRole) !== currentRole)
            throw fail('CONFLICT', 'O perfil mudou. Reabra o cadastro.');
          const [current] =
            currentRole === 4 || expectedProfessionalId !== undefined
              ? await query(
                  conn,
                  'SELECT professional_id FROM app_professional_access WHERE user_id=? FOR UPDATE',
                  [id],
                )
              : [];
          if (
            expectedProfessionalId !== undefined &&
            (current?.professional_id ?? null) !== expectedProfessionalId
          )
            throw fail('CONFLICT', 'O vínculo mudou. Reabra o cadastro.');
          if (nextRole === 2 && currentRole !== 2)
            throw fail('VALIDATION', 'Supervisor é um perfil legado.');
          if (currentRole === 1 && nextRole !== 1) await publication.protectRecoverer(conn, id);
          if (
            (currentRole !== 4 && nextRole === 4) ||
            (currentRole === 4 &&
              (nextRole !== 4 || current?.professional_id !== link?.professionalId))
          )
            await clearDelegation(conn, id);
          if (currentRole === 4)
            await query(conn, 'DELETE FROM app_professional_access WHERE user_id=?', [id]);
          if (link) await linkProfessional(conn, id, link);
        },
      ),
    updatePassword: (id, password) =>
      change(id, 'UPDATE tab_usuarios SET senha=? WHERE id=?', [password, id]),
    deactivate: (id, actor) =>
      change(id, 'UPDATE tab_usuarios SET status=0 WHERE id=?', [id], async (conn, account) => {
        if (id === actor.id)
          throw fail('FORBIDDEN', 'Outro gestor deve confirmar o desligamento desta conta.');
        const [manager] = await query(
          conn,
          "SELECT id FROM tab_usuarios WHERE id=? AND perfil=1 AND status=1 AND LOWER(bloqueado)<>'sim' FOR UPDATE",
          [actor.id],
        );
        if (!manager) throw fail('FORBIDDEN', 'A conta gestora não está habilitada.');
        if (Number(account.perfil) === 1) await publication.protectRecoverer(conn, id);
        await recoverRevoked(conn, actor, id);
        if (Number(account.perfil) === 4) await clearDelegation(conn, id);
        if (Number(account.perfil) === 4)
          await query(conn, 'DELETE FROM app_professional_access WHERE user_id=?', [id]);
      }),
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
