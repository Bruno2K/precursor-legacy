'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { planMigrations, migrate } = require('../database/migration-runner');
const files = [{ filename: '001_example.sql', checksum: 'a'.repeat(64), sql: 'ALTER EXAMPLE' }];
function connection({ fail = false } = {}) {
  const rows = new Map(),
    calls = [];
  return {
    rows,
    calls,
    query(sql, params, callback) {
      if (typeof params === 'function') {
        callback = params;
        params = [];
      }
      calls.push(sql);
      try {
        let result = [];
        if (sql.includes('GET_LOCK')) result = [{ acquired: 1 }];
        else if (sql.startsWith('SHOW TABLES')) result = [{ table: 'app_schema_migrations' }];
        else if (sql.startsWith('SELECT filename')) result = [...rows.values()];
        else if (sql.startsWith('INSERT INTO app_schema'))
          rows.set(params[0], { filename: params[0], checksum: params[1], state: 'running' });
        else if (sql.includes("SET state='applied'")) rows.get(params[0]).state = 'applied';
        else if (sql.includes("SET state='failed'")) rows.get(params[1]).state = 'failed';
        else if (sql === 'ALTER EXAMPLE' && fail)
          throw Object.assign(Error('DDL failed'), { code: 'ER_TEST' });
        callback(null, result);
      } catch (error) {
        callback(error);
      }
    },
  };
}
test('migration journal applies once and releases its lock on success', async () => {
  const db = connection();
  assert.deepEqual(await migrate(db, files), ['001_example.sql']);
  assert.deepEqual(await migrate(db, files), []);
  assert.equal(db.calls.filter((sql) => sql === 'ALTER EXAMPLE').length, 1);
  assert.equal(db.rows.get(files[0].filename).state, 'applied');
  assert.match(db.calls.at(-1), /RELEASE_LOCK/);
});
test('failed DDL remains recorded, blocks implicit retry and requires matching checksum', async () => {
  const db = connection({ fail: true });
  await assert.rejects(migrate(db, files), { code: 'ER_TEST' });
  assert.equal(db.rows.get(files[0].filename).state, 'failed');
  assert.match(db.calls.at(-1), /RELEASE_LOCK/);
  await assert.rejects(migrate(db, files), /revisão/);
  assert.throws(
    () =>
      planMigrations([{ ...files[0], checksum: 'b' }], [...db.rows.values()], {
        retryFilename: files[0].filename,
      }),
    /Checksum/,
  );
  assert.deepEqual(
    planMigrations(files, [...db.rows.values()], { retryFilename: files[0].filename }),
    files,
  );
  assert.throws(() => planMigrations([], [...db.rows.values()]), /ausente/);
});
