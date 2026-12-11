'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql');
const assert = require('node:assert/strict');
const { stage, verify, createSource, definitions } = require('../src/modules/data-migration');
const { query } = require('../src/platform/database');
if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw Error('Ensaio exclusivo do Docker local isolado');
const connection = mysql.createConnection({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  dateStrings: true,
  supportBigNumbers: true,
  bigNumberStrings: true,
  charset: 'utf8mb4_general_ci',
});
(async () => {
  await require('../database/preflight').assertCompatible(connection);
  // Connection-local tables shadow the operational tables; the real data is never populated or cleared.
  for (const table of Object.keys(definitions)) {
    const [definition] = await query(connection, 'SHOW CREATE TABLE `' + table + '`');
    const ddl = definition['Create Table'];
    if (!ddl.startsWith('CREATE TABLE `' + table + '`'))
      throw Error('Definição inesperada da tabela de teste');
    await query(connection, ddl.replace(/^CREATE TABLE /, 'CREATE TEMPORARY TABLE '));
  }
  await query(
    connection,
    "INSERT INTO tab_usuarios (id,nome,usuario,senha) VALUES ('legacy-operator','Pessoa fictícia','legacy.operator','not-exported')",
  );
  await query(connection, "INSERT INTO tab_statusen (id,descricao) VALUES (1,'Concluído')");
  await query(
    connection,
    "INSERT INTO tab_atendein (sessionid,mobile,name,fkto,fkname,dtin) VALUES ('legacy-session',5511999999999,'Contato fictício','legacy-operator','Pessoa fictícia','2026-10-27 12:00:00')",
  );
  await query(
    connection,
    "INSERT INTO tab_logs (id,sessionid,msgdir,msgtype,msgtext) VALUES ('legacy-message','legacy-session','i','chat','Mensagem fictícia')",
  );
  const parent = path.resolve('.local/legacy-integration');
  await fs.mkdir(parent, { recursive: true });
  const directory = path.join(parent, 'run-' + Date.now());
  const result = await stage({
    directory,
    source: createSource(connection, { batchSize: 1 }),
    context: {
      organizationId: 'clinica-teste-local',
      sourceId: 'integration-fixtures',
      timeZone: '+00:00',
    },
  });
  assert.equal(result.status, 'validated');
  assert.equal(result.errors, 0);
  assert.equal(result.counts.tab_logs, 1);
  assert.equal((await verify(directory)).valid, true);
  const staff = await fs.readFile(path.join(directory, 'tab_usuarios.ndjson'), 'utf8');
  assert.doesNotMatch(staff, /not-exported|senha|password/);
  const [before] = await query(connection, 'SELECT COUNT(*) AS total FROM tab_atendein');
  assert.equal(Number(before.total), 1);
  console.info(
    'OK: snapshot MariaDB somente leitura, staging canônico, vínculos e checksums reconciliados sem credenciais ou mutação operacional',
  );
})()
  .catch((error) => {
    console.error(error.code || 'ERROR', error.message);
    process.exitCode = 1;
  })
  .finally(() => connection.end());
