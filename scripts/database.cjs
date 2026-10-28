'use strict';
require('dotenv').config();
const fs = require('fs'),
  path = require('path');
const mysql = require('mysql');
const mode = process.argv[2];
if (!['setup', 'migrate', 'status'].includes(mode))
  throw new Error('Use setup (banco vazio), migrate ou status.');
if (!process.env.DB_DATABASE) throw new Error('DB_DATABASE obrigatório.');
const db = mysql.createConnection({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  multipleStatements: true,
  charset: 'utf8mb4',
});
const query = (sql) =>
  new Promise((resolve, reject) =>
    db.query(sql, (err, rows) => (err ? reject(err) : resolve(rows))),
  );
(async () => {
  if (mode === 'setup') {
    const tables = await query('SHOW TABLES');
    if (tables.length) throw new Error('setup exige banco vazio; não será aplicado.');
    await query(fs.readFileSync(path.join(__dirname, '../database/schema.sql'), 'utf8'));
  }
  const runner = require('../database/migration-runner');
  const migrations = runner.loadMigrations(path.join(__dirname, '../database/migrations'));
  if (mode === 'status') {
    const history = await runner.history(db);
    for (const migration of migrations) {
      const record = history.find((row) => row.filename === migration.filename);
      console.info(
        migration.filename +
          ': ' +
          (record?.state || 'pending') +
          (record && record.checksum !== migration.checksum ? ' CHECKSUM_CHANGED' : ''),
      );
    }
    runner.planMigrations(migrations, history);
    return;
  }
  const retryIndex = process.argv.indexOf('--retry-failed');
  const retryFilename = retryIndex >= 0 ? process.argv[retryIndex + 1] : undefined;
  if (retryIndex >= 0 && !retryFilename) throw Error('Informe o arquivo após --retry-failed.');
  const applied = await runner.migrate(db, migrations, { retryFilename });
  console.info(
    applied.length ? 'Migrações aplicadas: ' + applied.join(', ') : 'Nenhuma migração pendente.',
  );
})()
  .catch((err) => {
    console.error('Falha ao aplicar estrutura:', err.code || err.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
