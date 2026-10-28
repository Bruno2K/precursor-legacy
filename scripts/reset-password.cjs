'use strict';
require('dotenv').config();
const { hashPassword } = require('../lib/security');
const { query, transaction } = require('../lib/db');
const { dbcc, end } = require('../database/dbcc');
// Pipe the password through standard input; never put it in command arguments or logs.
(async () => {
  const username = process.argv[2];
  if (!username || username.length > 30)
    throw new Error(
      'Informe um nome de usuário de até 30 caracteres. A senha vem pela entrada padrão.',
    );
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 300) throw new Error('Senha longa demais');
  }
  const hash = await hashPassword(input.replace(/\r?\n$/, ''));
  await transaction(dbcc, async (conn) => {
    const users = await query(conn, 'SELECT id FROM tab_usuarios WHERE usuario=? FOR UPDATE', [
      username,
    ]);
    if (users.length === 0 && process.argv.includes('--create-manager')) {
      const [count] = await query(conn, 'SELECT COUNT(*) AS total FROM tab_usuarios');
      if (Number(count.total) !== 0)
        throw new Error('Criação inicial exige tabela de usuários vazia.');
      const id = require('crypto').randomUUID();
      await query(
        conn,
        'INSERT INTO tab_usuarios (id,perfil,nome,usuario,senha) VALUES (?,1,?,?,?)',
        [id, username, username, hash],
      );
      await query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
        'maintenance',
        'manager.bootstrap',
        id,
      ]);
      return;
    }
    if (users.length !== 1)
      throw new Error('Usuário inexistente ou duplicado; revise antes de continuar.');
    await query(conn, 'UPDATE tab_usuarios SET senha=? WHERE id=?', [hash, users[0].id]);
    await query(conn, 'DELETE FROM app_sessions WHERE user_id=?', [users[0].id]);
    await query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
      'maintenance',
      'password.reset',
      users[0].id,
    ]);
  });
  console.info(
    'Senha atualizada e sessões revogadas. Reinicie o serviço para encerrar conexões abertas.',
  );
})()
  .catch((err) => {
    console.error(err.code || err.message);
    process.exitCode = 1;
  })
  .finally(end);
