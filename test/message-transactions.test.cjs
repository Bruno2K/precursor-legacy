'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { sendText } = require('../lib/conversations'),
  { processIncoming } = require('../lib/messaging');
function pool(handler, state) {
  let snapshot;
  const conn = {
    query(sql, p, cb) {
      try {
        cb(null, handler(sql, p));
      } catch (err) {
        cb(err);
      }
    },
    beginTransaction(cb) {
      snapshot = structuredClone(state);
      cb();
    },
    commit(cb) {
      cb();
    },
    rollback(cb) {
      for (const k of Object.keys(state)) state[k] = snapshot[k];
      cb();
    },
    release() {},
  };
  return { ...conn, getConnection: (cb) => cb(null, conn) };
}
test('texto repetido cria uma intenção e um registro, com vínculo validado dentro da transação', async () => {
  process.env.OTIMA_TEXT_URL = 'https://provider.example/text';
  const state = { outbox: {}, logs: {} },
    user = { id: 'owner', nome: 'Operador', perfil: 3 };
  const db = pool((sql, p) => {
    if (sql.startsWith('SELECT * FROM tab_atendein'))
      return [{ sessionid: 'session', fkto: 'owner', name: 'Doadora' }];
    if (sql.startsWith('INSERT INTO app_outbox')) {
      state.outbox[p[1]] ??= { id: p[0], payload_hash: p[4] };
      return {};
    }
    if (sql.startsWith('SELECT id,payload_hash')) return [state.outbox[p[0]]];
    if (sql.startsWith('INSERT IGNORE INTO tab_logs')) {
      state.logs[p[0]] ??= p;
      return {};
    }
    throw Error('Consulta inesperada');
  }, state);
  const payload = {
    mobile: '5511999999999',
    message: 'Obrigada',
    clientMessageId: '00000000-0000-0000-0000-000000000001',
  };
  await sendText(db, user, payload);
  await sendText(db, user, payload);
  assert.equal(Object.keys(state.logs).length, 1);
  assert.equal(Object.keys(state.outbox).length, 1);
  await assert.rejects(sendText(db, { ...user, id: 'outro' }, payload), { code: 'FORBIDDEN' });
  assert.equal(Object.keys(state.outbox).length, 1);
  delete process.env.OTIMA_TEXT_URL;
});
test('falha ao gravar histórico desfaz também a intenção de envio', async () => {
  process.env.OTIMA_TEXT_URL = 'https://provider.example/text';
  const state = { outbox: {} };
  const db = pool((sql, p) => {
    if (sql.startsWith('SELECT * FROM tab_atendein'))
      return [{ sessionid: 'session', fkto: 'owner', name: 'Doadora' }];
    if (sql.startsWith('INSERT INTO app_outbox')) {
      state.outbox[p[1]] = { id: p[0], payload_hash: p[4] };
      return {};
    }
    if (sql.startsWith('SELECT id,payload_hash')) return [state.outbox[p[0]]];
    throw Error('Disco indisponível');
  }, state);
  await assert.rejects(
    sendText(
      db,
      { id: 'owner', perfil: 3 },
      {
        mobile: '5511999999999',
        message: 'Oi',
        clientMessageId: '00000000-0000-0000-0000-000000000002',
      },
    ),
  );
  assert.deepEqual(state.outbox, {});
  delete process.env.OTIMA_TEXT_URL;
});
test('entrada de mensagem é registrada e consumida mesmo sem operador conectado', async () => {
  const state = { status: 0, logs: [], queued: null, intake: null };
  const msg = {
    id: 'in-1',
    entered_ms: 1796994000000,
    contact_uid: '5511999999999',
    contact_name: 'Maria',
    message_type: 'chat',
    body_text: 'Quero doar',
    serialized: 'provider-in-1',
  };
  const db = pool((sql, p) => {
    if (sql.includes('GET_LOCK')) return [{ acquired: 1 }];
    if (sql.includes('RELEASE_LOCK')) return [];
    if (sql.startsWith('SELECT training FROM tab_treinamento')) return [];
    if (sql.startsWith('SELECT id FROM tab_waboxappin')) return [{ id: msg.id }];
    if (sql.includes('FROM tab_waboxappin') && sql.includes('UNIX_TIMESTAMP')) return [msg];
    if (sql.startsWith('SELECT calendar FROM app_response_calendars')) return [];
    if (sql.startsWith('INSERT INTO app_response_intakes')) {
      state.intake = p;
      return {};
    }
    if (sql.startsWith('SELECT * FROM tab_atendein') || sql.startsWith('SELECT * FROM tab_filain'))
      return [];
    if (sql.startsWith('INSERT INTO tab_filain')) {
      state.queued = p;
      return {};
    }
    if (sql.startsWith('INSERT IGNORE INTO tab_logs')) {
      state.logs.push(p);
      return {};
    }
    if (sql.startsWith('UPDATE tab_waboxappin')) {
      state.status = 1;
      return {};
    }
    throw Error('Consulta inesperada');
  }, state);
  let notification;
  await processIncoming(db, async (result) => {
    notification = result;
  });
  assert.equal(state.status, 1);
  assert.equal(state.logs.length, 1);
  assert.equal(state.logs[0][1], state.queued[2]);
  assert.deepEqual(state.intake, [state.queued[2], msg.entered_ms, null]);
  assert.equal(notification.created, true);
  assert.equal(notification.active, undefined);
});

test('editar contato revalida responsável dentro da transação e mantém dados em falha', async () => {
  const { editContact } = require('../lib/conversations');
  const state = { name: 'Anterior', donor: 'OLD' };
  const db = pool((sql, p) => {
    if (sql.startsWith('SELECT')) return [{ sessionid: 's1', fkto: 'owner' }];
    if (sql.startsWith('UPDATE')) {
      state.name = p[0];
      state.donor = p[1];
      return { affectedRows: 1 };
    }
    throw Error(sql);
  }, state);
  await assert.rejects(
    editContact(
      db,
      { id: 'intruder', perfil: 3 },
      { mobile: '5500000000001', name: 'Outro', codigoDoador: 'NEW' },
    ),
    { code: 'FORBIDDEN' },
  );
  assert.equal(state.name, 'Anterior');
  await editContact(
    db,
    { id: 'owner', perfil: 3 },
    { mobile: '5500000000001', name: 'Nome atualizado', codigoDoador: 'NEW' },
  );
  assert.equal(state.name, 'Nome atualizado');
  assert.equal(state.donor, 'NEW');
});
