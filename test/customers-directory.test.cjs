'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const directory = require('../src/modules/customers/directory');

function database({ duplicate = false, missing = false } = {}) {
  const calls = [];
  const db = {
    calls,
    query(sql, params, done) {
      if (typeof params === 'function') {
        done = params;
        params = [];
      }
      calls.push({ sql, params });
      if (sql.includes('FROM crm_customers') && sql.includes('FOR UPDATE'))
        return done(null, missing ? [] : [{ mobile: '5511999999999' }]);
      if (sql.startsWith('INSERT INTO crm_customers') && duplicate)
        return done(Object.assign(Error('duplicate'), { code: 'ER_DUP_ENTRY' }));
      done(null, []);
    },
    getConnection(done) {
      done(null, {
        query: db.query,
        beginTransaction(callback) {
          callback(null);
        },
        commit(callback) {
          callback(null);
        },
        rollback(callback) {
          callback(null);
        },
        release() {},
      });
    },
  };
  return db;
}
const actor = { id: 'supervisor', perfil: 1 };
const data = { mobile: '5511999999999', fullName: 'Cliente Novo' };

test('customer search limits page sizes and rejects unbounded offsets', async () => {
  const db = database();
  const result = await directory.list(db, { page: 1, search: 'Cliente' });
  assert.equal(result.page, 1);
  const call = db.calls.find(({ sql }) => sql.includes('FROM crm_customers'));
  assert.deepEqual(call.params.slice(-2), [26, 25]);
  await assert.rejects(directory.list(db, { page: 2001 }), { code: 'VALIDATION' });
  await assert.rejects(directory.list(db, { search: 'x'.repeat(101) }), {
    code: 'VALIDATION',
  });
});

test('customer creation rejects a duplicate primary phone', async () => {
  const db = database({ duplicate: true });
  await assert.rejects(directory.create(db, actor, data), { code: 'CONFLICT' });
  assert.equal(db.calls.filter(({ sql }) => sql.startsWith('UPDATE tab_atendein')).length, 0);
});

test('customer updates only existing profiles and synchronizes legacy display name', async () => {
  const absent = database({ missing: true });
  await assert.rejects(directory.update(absent, actor, data.mobile, data), {
    code: 'CONFLICT',
  });
  const db = database();
  const result = await directory.update(db, actor, data.mobile, data);
  assert.equal(result.mobile, data.mobile);
  assert.ok(db.calls.some(({ sql }) => sql.startsWith('UPDATE tab_atendein')));
  assert.ok(db.calls.some(({ sql }) => sql.startsWith('INSERT INTO app_audit')));
});
