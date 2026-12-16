'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assertCompatible, requiredTables } = require('../database/preflight');
const migrations = [{ filename: '001_fixture.sql', checksum: 'a' }];
function database(patch = {}) {
  const queries = [];
  const db = {
    queries,
    query(sql, params, callback) {
      if (typeof params === 'function') {
        callback = params;
        params = [];
      }
      queries.push(sql);
      let rows = [];
      if (sql.includes('information_schema.TABLES'))
        rows = requiredTables
          .filter((table) => table !== patch.missingTable)
          .map((TABLE_NAME) => ({ TABLE_NAME, ENGINE: 'InnoDB' }));
      else if (sql.startsWith('SHOW TABLES')) rows = [{ exists: 1 }];
      else if (sql.startsWith('SELECT filename'))
        rows = patch.history ?? [{ filename: '001_fixture.sql', checksum: 'a', state: 'applied' }];
      else if (sql.includes('information_schema.COLUMNS'))
        rows = [
          { TABLE_NAME: 'tab_usuarios', COLUMN_NAME: 'senha', CHARACTER_MAXIMUM_LENGTH: 255 },
          ...['user_id', 'position', 'message'].map((COLUMN_NAME) => ({
            TABLE_NAME: 'app_quick_replies',
            COLUMN_NAME,
          })),
          { TABLE_NAME: 'tab_ativo', COLUMN_NAME: 'codigo_template' },
          { TABLE_NAME: 'tab_atendein', COLUMN_NAME: 'work_team_id' },
          { TABLE_NAME: 'tab_usuarios', COLUMN_NAME: 'work_absent' },
          { TABLE_NAME: 'app_teams', COLUMN_NAME: 'retired_at' },
          { TABLE_NAME: 'app_audit', COLUMN_NAME: 'details' },
          { TABLE_NAME: 'tab_atendein', COLUMN_NAME: 'work_revision' },
        ].filter((entry) => entry.COLUMN_NAME !== patch.missingColumn);
      else if (sql.includes('information_schema.STATISTICS'))
        rows = patch.indexes ?? [{ COLUMN_NAME: 'usuario', NON_UNIQUE: 0 }];
      callback(null, rows);
    },
  };
  return db;
}
test('pré-publicação confirma migrações, colunas e unicidade sem DDL ou gravação', async () => {
  const db = database();
  assert.equal((await assertCompatible(db, { migrations })).compatible, true);
  assert.ok(db.queries.every((sql) => /^(SELECT|SHOW)/.test(sql)));
});
test('pré-publicação recusa schema parcialmente migrado, journal divergente e índice incompleto', async () => {
  for (const patch of [
    { missingTable: 'app_quick_replies' },
    { missingColumn: 'message' },
    { missingColumn: 'work_revision' },
    { history: [] },
    { history: [{ filename: '001_fixture.sql', checksum: 'other', state: 'applied' }] },
    { history: [{ filename: '001_fixture.sql', checksum: 'a', state: 'failed' }] },
    { indexes: [{ COLUMN_NAME: 'usuario', NON_UNIQUE: 1 }] },
    {
      indexes: [
        { COLUMN_NAME: 'usuario', NON_UNIQUE: 0 },
        { COLUMN_NAME: 'status', NON_UNIQUE: 0 },
      ],
    },
  ])
    await assert.rejects(assertCompatible(database(patch), { migrations }));
});
