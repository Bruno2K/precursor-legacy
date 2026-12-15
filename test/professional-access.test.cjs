'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAccounts, createAuth } = require('../src/modules/identity');
const { allowsApplication } = require('../src/modules/identity/session-repository');
const { professional } = require('../src/modules/agenda');
test('o perfil profissional só entra pela aplicação própria e não autentica no transporte legado', async () => {
  for (const app of [1, 2, 3, 5, undefined])
    assert.equal(allowsApplication({ perfil: 4 }, app), false);
  assert.equal(allowsApplication({ perfil: 4 }, 4), true);
  for (const role of [1, 2, 3, 5]) assert.equal(allowsApplication({ perfil: role }, 4), false);
  const auth = createAuth({
    query(_sql, _params, done) {
      done(null, [{ perfil: 4, id: 'A' }]);
    },
  });
  await assert.rejects(auth.authenticate({ cookie: 'lm_session=' + '1'.repeat(64) }), {
    code: 'UNAUTHENTICATED',
  });
});
test('gestão exige gestor, vínculo explícito e categoria válida antes de criar a conta', async () => {
  const accounts = createAccounts({
    repository: { create: () => assert.fail('gravação inesperada') },
    hashPassword: () => assert.fail('senha inesperada'),
  });
  for (const role of [2, 3, 4])
    await assert.rejects(accounts.create({ perfil: role }, { perfil: 1 }), { code: 'FORBIDDEN' });
  for (const input of [
    { perfil: 2 },
    { perfil: 4, category: 'medical' },
    { perfil: 4, category: 'medical', createProfessional: true, professionalId: '0'.repeat(36) },
    { perfil: 4, professionalId: '0'.repeat(36), category: 'invalid' },
  ])
    await assert.rejects(
      accounts.create({ perfil: 1 }, { nome: 'Exemplo', usuario: 'exemplo', ...input }),
      { code: 'VALIDATION' },
    );
});
test('consultas profissionais exigem identidade vinculada e escopo próprio', async () => {
  for (const actor of [{ perfil: 3 }, { perfil: 4 }])
    await assert.rejects(professional.bookings(null, actor, {}), { code: 'FORBIDDEN' });
  await assert.rejects(
    professional.bookings(null, { perfil: 4, professional_id: 'A' }, { professionalId: 'B' }),
    { code: 'VALIDATION' },
  );
  await assert.rejects(professional.revoke(null, { perfil: 2 }, 'A', 'B'), { code: 'FORBIDDEN' });
});

test('criar cadastro agendável exige escolha explícita no cadastro da conta', async () => {
  const manager = { id: 'manager', perfil: 1 };
  const input = {
    perfil: 4,
    nome: 'Pessoa QA',
    usuario: 'pessoa.qa',
    senha: 'Senha sintética',
    createProfessional: true,
    category: 'medical',
  };
  const accounts = createAccounts({
    repository: {
      create(values, link, actor) {
        assert.deepEqual(values, [4, 'Pessoa QA', 'pessoa.qa', 'hash']);
        assert.equal(link.createProfessional, true);
        assert.equal(link.professionalId, undefined);
        assert.equal(actor, manager);
      },
      updateDetails: () => assert.fail('edição não pode criar cadastro agendável'),
    },
    hashPassword: async () => 'hash',
  });
  await accounts.create(manager, input);
  await assert.rejects(accounts.update(manager, { ...input, id: 'account' }), {
    code: 'VALIDATION',
  });
});

test('o escopo interno do perfil exige gestor ou o vínculo ativo da própria sessão', async () => {
  const agenda = require('../src/modules/agenda');
  const id = 'a'.repeat(36);
  const createDb = (rows = []) => {
    let stopped = false;
    const conn = {
      beginTransaction(cb) {
        cb(null);
      },
      rollback(cb) {
        stopped = true;
        cb();
      },
      release() {},
      query(sql, _parameters, cb) {
        if (!sql.includes('tab_usuarios') && !sql.includes('app_sessions'))
          return cb(new Error('A operação avançou sem autorização'));
        cb(null, sql.includes('tab_usuarios') ? [{ id: 'A' }] : rows);
      },
    };
    return {
      getConnection(cb) {
        cb(null, conn);
      },
      rolledBack: () => stopped,
    };
  };
  for (const perfil of [2, 3, 4]) {
    const db = createDb();
    await assert.rejects(agenda.configuration(db, { id: 'A', perfil }, id, true), {
      code: 'FORBIDDEN',
    });
    assert.equal(db.rolledBack(), true);
  }
  for (const rows of [[], [{ professional_id: 'outra-agenda' }]]) {
    const db = createDb(rows);
    await assert.rejects(
      agenda.configuration(
        db,
        { id: 'A', perfil: 4, token_hash: 'sessao', professional_id: id },
        undefined,
        true,
      ),
      { code: 'UNAUTHENTICATED' },
    );
    assert.equal(db.rolledBack(), true);
  }
});
