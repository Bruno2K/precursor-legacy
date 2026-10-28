'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { query } = require('../src/platform/database');
const JOURNAL = 'app_schema_migrations';
function loadMigrations(directory) {
  const migrations = fs
    .readdirSync(directory)
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .sort((left, right) => {
      const a = BigInt(left.match(/^\d+/)[0]),
        b = BigInt(right.match(/^\d+/)[0]);
      return a < b ? -1 : a > b ? 1 : left.localeCompare(right);
    })
    .map((filename) => {
      const sql = fs.readFileSync(path.join(directory, filename), 'utf8');
      return { filename, sql, checksum: crypto.createHash('sha256').update(sql).digest('hex') };
    });
  const versions = migrations.map((m) => BigInt(m.filename.match(/^\d+/)[0]).toString());
  if (new Set(versions).size !== versions.length) throw Error('Versão duplicada de migração.');
  return migrations;
}
function planMigrations(migrations, history, { retryFilename } = {}) {
  const files = new Map(migrations.map((m) => [m.filename, m]));
  for (const row of history) {
    const file = files.get(row.filename);
    if (!file) throw Error('Migração registrada ausente no código: ' + row.filename);
    if (file.checksum !== row.checksum) throw Error('Checksum alterado: ' + row.filename);
    if (!['applied', 'running', 'failed'].includes(row.state))
      throw Error('Estado inválido: ' + row.filename);
    if (row.state !== 'applied' && retryFilename !== row.filename)
      throw Error('Migração incompleta exige revisão e repetição explícita: ' + row.filename);
  }
  if (retryFilename && !history.some((r) => r.filename === retryFilename && r.state !== 'applied'))
    throw Error('A migração indicada não está incompleta.');
  return migrations.filter(
    (m) => !history.some((r) => r.filename === m.filename && r.state === 'applied'),
  );
}
async function history(connection) {
  const tables = await query(connection, 'SHOW TABLES LIKE ?', [JOURNAL]);
  return tables.length
    ? query(
        connection,
        'SELECT filename,checksum,state,started_at,applied_at,error_code FROM app_schema_migrations ORDER BY filename',
      )
    : [];
}
async function migrate(connection, migrations, { retryFilename } = {}) {
  const [lock] = await query(connection, "SELECT GET_LOCK('lm:schema-migrations',10) AS acquired");
  if (Number(lock.acquired) !== 1) throw Error('Outra migração está em andamento.');
  try {
    await query(
      connection,
      `CREATE TABLE IF NOT EXISTS app_schema_migrations (
   filename VARCHAR(200) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
   checksum CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
   state VARCHAR(12) NOT NULL, started_at DATETIME(3) NOT NULL,
   applied_at DATETIME(3) NULL, error_code VARCHAR(60) NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    );
    const pending = planMigrations(migrations, await history(connection), { retryFilename });
    for (const migration of pending) {
      await query(
        connection,
        `INSERT INTO app_schema_migrations (filename,checksum,state,started_at) VALUES (?,?,'running',UTC_TIMESTAMP(3))
    ON DUPLICATE KEY UPDATE state='running',started_at=UTC_TIMESTAMP(3),error_code=NULL`,
        [migration.filename, migration.checksum],
      );
      try {
        await query(connection, migration.sql);
        await query(
          connection,
          "UPDATE app_schema_migrations SET state='applied',applied_at=UTC_TIMESTAMP(3),error_code=NULL WHERE filename=?",
          [migration.filename],
        );
      } catch (error) {
        await query(
          connection,
          "UPDATE app_schema_migrations SET state='failed',error_code=? WHERE filename=?",
          [String(error.code || 'MIGRATION_ERROR').slice(0, 60), migration.filename],
        );
        throw error;
      }
    }
    return pending.map((m) => m.filename);
  } finally {
    await query(connection, "SELECT RELEASE_LOCK('lm:schema-migrations')");
  }
}
module.exports = { loadMigrations, planMigrations, history, migrate };
