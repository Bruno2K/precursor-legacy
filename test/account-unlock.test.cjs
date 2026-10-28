'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { unlock } = require('../src/services/account-unlock');
function fake({ wrong = false, failAudit = false } = {}) {
  let blocked = true,
    snapshot,
    rollbacks = 0;
  const conn = {
    release() {},
    beginTransaction(cb) {
      snapshot = blocked;
      cb();
    },
    commit(cb) {
      cb();
    },
    rollback(cb) {
      blocked = snapshot;
      rollbacks++;
      cb();
    },
    query(sql, p, cb) {
      if (sql.startsWith('SELECT'))
        return cb(null, [{ fkid_atendente: wrong ? 'other' : 'operator' }]);
      if (sql.startsWith('UPDATE tab_usuarios')) {
        blocked = false;
        return cb(null, { affectedRows: 1 });
      }
      if (failAudit) return cb(new Error('AUDIT_FAILED'));
      assert.equal(p[0], 'actor');
      assert.equal(p[1], 'Gestor');
      return cb(null, { affectedRows: 1 });
    },
  };
  return {
    pool: { getConnection: (cb) => cb(null, conn) },
    blocked: () => blocked,
    rollbacks: () => rollbacks,
  };
}
const actor = { id: 'actor', nome: 'Gestor', perfil: 1 },
  input = { id: 'block-1', fkid_atendente: 'operator', motivo: 'Motivo informado' };
test('desbloqueio usa o atendente do registro e rejeita associação forjada', async () => {
  const db = fake({ wrong: true });
  await assert.rejects(unlock(db.pool, actor, input), { code: 'CONFLICT' });
  assert.equal(db.blocked(), true);
});
test('falha da auditoria desfaz o desbloqueio e preserva rastreabilidade', async () => {
  const db = fake({ failAudit: true });
  await assert.rejects(unlock(db.pool, actor, input), /AUDIT_FAILED/);
  assert.equal(db.blocked(), true);
  assert.equal(db.rollbacks(), 1);
});
test('desbloqueio confirma alteração e auditoria juntas', async () => {
  const db = fake();
  await unlock(db.pool, actor, input);
  assert.equal(db.blocked(), false);
  assert.equal(db.rollbacks(), 0);
});
