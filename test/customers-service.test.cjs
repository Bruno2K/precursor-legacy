'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, save } = require('../src/modules/customers');

function database({ owner = 'agent', profile = null, active = true } = {}) {
  const calls = [];
  const db = {
    calls,
    query(sql, params, done) {
      if (typeof params === 'function') {
        done = params;
        params = [];
      }
      calls.push({ sql, params });
      if (sql.startsWith('SELECT') && sql.includes('FROM tab_atendein'))
        return done(
          null,
          active
            ? [{ sessionid: 'session-1', fkto: owner, name: 'Anterior', codigoDoador: 'D-1' }]
            : [],
        );
      if (sql.startsWith('SELECT') && sql.includes('FROM crm_customers'))
        return done(null, profile ? [profile] : []);
      done(null, []);
    },
    getConnection(done) {
      done(null, {
        query: db.query,
        beginTransaction(cb) {
          cb(null);
        },
        commit(cb) {
          cb(null);
        },
        rollback(cb) {
          cb(null);
        },
        release() {},
      });
    },
  };
  return db;
}
const actor = { id: 'agent', perfil: 3 };

test('customer record is read only for the owner of the active conversation', async () => {
  const db = database({ owner: 'another' });
  await assert.rejects(load(db, actor, '5511999999999'), { code: 'FORBIDDEN' });
  assert.equal(db.calls.filter(({ sql }) => sql.includes('crm_customers')).length, 0);
});

test('customer update writes the profile and the legacy display name in one transaction', async () => {
  const db = database();
  const result = await save(db, actor, {
    mobile: '5511999999999',
    fullName: 'Nome Completo',
    codigoDoador: 'D-2',
    email: 'cliente@example.com',
  });
  assert.equal(result.name, 'Nome Completo');
  assert.ok(db.calls.some(({ sql }) => sql.startsWith('UPDATE tab_atendein')));
  assert.ok(db.calls.some(({ sql }) => sql.startsWith('INSERT INTO crm_customers')));
});

test('customer update cannot bypass active ownership or invent a conversation', async () => {
  for (const scenario of [{ owner: 'another' }, { active: false }]) {
    const db = database(scenario);
    await assert.rejects(
      save(db, actor, { mobile: '5511999999999', fullName: 'Nome', codigoDoador: 'D-1' }),
      { code: scenario.active === false ? 'CONFLICT' : 'FORBIDDEN' },
    );
    assert.equal(
      db.calls.filter(({ sql }) => sql.startsWith('INSERT INTO crm_customers')).length,
      0,
    );
  }
});

test('editing the old name-only payload retains previously saved fields', async () => {
  const db = database({
    profile: {
      full_name: 'Antigo',
      birth_date: '1992-03-04',
      email: 'original@example.com',
      relationship_status: 'active',
      contact_preference: 'email',
    },
  });
  await save(db, actor, { mobile: '5511999999999', name: 'Novo Nome', codigoDoador: 'D-1' });
  const insert = db.calls.find(({ sql }) => sql.startsWith('INSERT INTO crm_customers'));
  assert.ok(insert);
  assert.ok(insert.params.includes('original@example.com'));
  assert.ok(insert.params.includes('1992-03-04'));
});
