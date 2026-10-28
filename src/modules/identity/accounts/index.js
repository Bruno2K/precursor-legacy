'use strict';
const {
  fail,
  isSupervisor,
  text,
  hashPassword: defaultHash,
} = require('../../../platform/security');
const { createRepository } = require('./repository');
function supervisor(actor) {
  if (!actor || !isSupervisor(actor)) throw fail('FORBIDDEN');
}
function manager(actor) {
  if (Number(actor?.perfil) !== 1) throw fail('FORBIDDEN');
}
function identifier(value) {
  const id = text(value, 50).trim();
  if (!id) throw fail('VALIDATION');
  return id;
}
function profile(input) {
  const role = Number(input.perfil),
    name = text(input.nome, 100).trim(),
    username = text(input.usuario, 30).trim();
  if (![1, 2, 3].includes(role) || !name || !username)
    throw fail('VALIDATION', 'Perfil, nome ou usuário inválido.');
  return [role, name, username];
}
async function accountWrite(action) {
  try {
    return await action();
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY')
      throw fail('CONFLICT', 'Este login já está cadastrado. Escolha outro.');
    throw error;
  }
}
function createAccounts({
  database,
  repository = createRepository(database),
  hashPassword = defaultHash,
}) {
  return {
    async list(actor) {
      supervisor(actor);
      return repository.list();
    },
    async blocked(actor) {
      supervisor(actor);
      return repository.blocked();
    },
    async create(actor, input) {
      manager(actor);
      const values = profile(input);
      const password = await hashPassword(input.senha);
      await accountWrite(() => repository.create([...values, password]));
    },
    async update(actor, input) {
      manager(actor);
      const id = identifier(input.id);
      const passwordOnly = input.pwd === true || input.pwd === 'true';
      let changed;
      if (passwordOnly) {
        const password = await hashPassword(input.senha);
        changed = await accountWrite(() => repository.updatePassword(id, password));
      } else {
        const values = profile(input);
        if (![0, 1, '0', '1'].includes(input.userLock))
          throw fail('VALIDATION', 'Estado da fila inválido.');
        changed = await accountWrite(() =>
          repository.updateDetails(id, [...values, input.userLock]),
        );
      }
      if (!changed) throw fail('CONFLICT', 'Usuário indisponível.');
      return id;
    },
    async deactivate(actor, input) {
      manager(actor);
      const id = identifier(input.id);
      if (!(await repository.deactivate(id))) throw fail('CONFLICT', 'Usuário indisponível.');
      return id;
    },
    async revoke(actor, id) {
      supervisor(actor);
      return repository.revoke(identifier(id));
    },
    async lock(actor) {
      if (!actor?.id) throw fail('UNAUTHENTICATED');
      return repository.lock(actor.id);
    },
    async setLock(actor, input) {
      supervisor(actor);
      if (![0, 1, '0', '1'].includes(input.userLock)) throw fail('VALIDATION');
      return repository.setLock(identifier(input.userId), input.userLock);
    },
    async track(actor, input) {
      supervisor(actor);
      await repository.track([
        actor.nome,
        actor.id,
        text(input.operador, 100),
        identifier(input.operadorId),
        text(input.acao, 250),
      ]);
    },
    async transferTargets(actor, id) {
      supervisor(actor);
      return repository.transferTargets(identifier(id));
    },
    async audit(actor, status) {
      if (!actor?.id || !['login', 'logout'].includes(status)) throw fail('VALIDATION');
      await repository.audit(actor.id, actor.nome, status);
    },
  };
}
module.exports = { createAccounts };
