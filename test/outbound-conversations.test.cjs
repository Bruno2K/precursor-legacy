'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { startOutbound } = require('../src/services/outbound-conversations');
function database({ failLog = false, active = false, template = true } = {}) {
  let state = { active: [], logs: [], outbox: [], commits: 0, rollbacks: 0 },
    snapshot;
  const conn = {
    beginTransaction(cb) {
      snapshot = structuredClone(state);
      cb();
    },
    commit(cb) {
      state.commits++;
      cb();
    },
    rollback(cb) {
      state = { ...snapshot, rollbacks: state.rollbacks + 1 };
      cb();
    },
    release() {},
    query(sql, p, cb) {
      try {
        if (sql.startsWith('SELECT id FROM tab_usuarios')) return cb(null, [{ id: 'user' }]);
        if (sql.startsWith('SELECT COUNT')) return cb(null, [{ total: 0 }]);
        if (sql.startsWith('SELECT mobile FROM tab_filain')) return cb(null, []);
        if (sql.startsWith('SELECT sessionid FROM tab_atendein'))
          return cb(null, active ? [{ sessionid: 'existing' }] : []);
        if (sql.startsWith('SELECT id,codigo_template'))
          return cb(
            null,
            template
              ? [
                  {
                    id: 'model',
                    codigo_template: 'CODE',
                    texto_template: 'Olá',
                    image_template: null,
                  },
                ]
              : [],
          );
        if (sql.startsWith('INSERT INTO tab_atendein')) {
          state.active.push(p);
          return cb(null, { affectedRows: 1 });
        }
        if (sql.startsWith('INSERT INTO tab_logs')) {
          if (failLog) throw new Error('Falha controlada');
          state.logs.push(p);
          return cb(null, { affectedRows: 1 });
        }
        throw new Error('Consulta inesperada: ' + sql);
      } catch (e) {
        cb(e);
      }
    },
  };
  const pool = { getConnection: (cb) => cb(null, conn) };
  const deps = {
    channel: { infraMobile: '5500000000000' },
    protocol: async () => 'PROTOCOL',
    sendTemplate: async (input, code) => {
      assert.equal(input.dbConn, conn);
      assert.equal(code, 'CODE');
      state.outbox.push(input.clientMessageId);
      return { status: 200, body: JSON.stringify([{ message_id: 'message' }]) };
    },
    sendText: async (input) => {
      assert.equal(input.dbConn, conn);
      assert.equal(input.msg, 'Olá pelo Baileys');
      state.outbox.push(input.clientMessageId);
      return { status: 200, body: JSON.stringify([{ message_id: 'message' }]) };
    },
  };
  return { pool, deps, state: () => state };
}
const user = { id: 'user', nome: 'Pessoa' },
  payload = { mobile: '5500000000001', template: 'CODE' };
test('abertura grava atendimento, intenção e histórico na mesma conexão antes de confirmar', async () => {
  const db = database();
  const result = await startOutbound(db.pool, user, payload, db.deps);
  assert.equal(result.status, '200');
  assert.equal(db.state().commits, 1);
  assert.equal(db.state().active.length, 1);
  assert.equal(db.state().outbox.length, 1);
  assert.equal(db.state().logs.length, 1);
});
test('falha no histórico desfaz atendimento e intenção de envio', async () => {
  const db = database({ failLog: true });
  await assert.rejects(startOutbound(db.pool, user, payload, db.deps), /Falha controlada/);
  assert.equal(db.state().rollbacks, 1);
  assert.equal(db.state().active.length, 0);
  assert.equal(db.state().outbox.length, 0);
  assert.equal(db.state().commits, 0);
});
test('modelo removido e telefone inválido não iniciam atendimento nem envio', async () => {
  const db = database({ template: false });
  await assert.rejects(startOutbound(db.pool, user, payload, db.deps), { code: 'VALIDATION' });
  await assert.rejects(startOutbound(db.pool, user, { ...payload, mobile: 'SQL' }, db.deps), {
    code: 'VALIDATION',
  });
  assert.equal(db.state().active.length, 0);
  assert.equal(db.state().outbox.length, 0);
});
test('contato ativo retorna conflito de negócio sem nova saída', async () => {
  const db = database({ active: true });
  assert.equal((await startOutbound(db.pool, user, payload, db.deps)).status, '400');
  assert.equal(db.state().outbox.length, 0);
});
test('Baileys inicia por texto livre, sem consultar modelo, e grava a origem do canal', async () => {
  const db = database({ template: false });
  const result = await startOutbound(
    db.pool,
    user,
    { mobile: payload.mobile, message: 'Olá pelo Baileys' },
    {
      ...db.deps,
      provider: 'baileys',
      account: 'baileys:5500000000000',
      sendsEnabled: true,
    },
  );
  assert.equal(result.status, '200');
  assert.equal(db.state().active[0].at(-1), 'baileys:5500000000000');
  assert.equal(db.state().outbox.length, 1);
  assert.equal(db.state().logs.length, 1);
});
test('Baileys não cria atendimento ativo quando os envios estão bloqueados', async () => {
  const db = database();
  await assert.rejects(
    startOutbound(
      db.pool,
      user,
      { mobile: payload.mobile, message: 'Olá pelo Baileys' },
      {
        ...db.deps,
        provider: 'baileys',
        account: 'baileys:5500000000000',
        sendsEnabled: false,
      },
    ),
    { code: 'CONFLICT' },
  );
  assert.equal(db.state().active.length, 0);
});

const { JSDOM } = require('jsdom');
const fs = require('node:fs'),
  path = require('node:path');
function outboundUi(runtime = { messagingProvider: 'otima', providerSendsEnabled: true }) {
  const dom = new JSDOM(
    '<div id="userInputModal"><div class="modal-header-label">Iniciar contato</div><div class="modal-body"><input id="userInputMobile"><select id="userSelectTemplate"><option value="">Escolha</option><option value="CODE">Modelo</option></select><textarea id="userInitialMessage" hidden></textarea><button id="callInputMobile">Enviar modelo e iniciar</button><button id="cancel">Cancelar</button></div></div><button id="callMailingButton">Campanha</button>',
    { runScripts: 'outside-only', url: 'http://localhost' },
  );
  const win = dom.window,
    doc = win.document,
    calls = [];
  win.LMRuntime = runtime;
  win.jQuery = () => ({
    fadeOut() {
      doc.getElementById('userInputModal').hidden = true;
    },
  });
  for (const file of ['public/ui/shared/form-validation.js', 'public/ui/operator/outbound.js'])
    win.eval(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'));
  win.LMOutbound.attach({
    connected: true,
    timeout() {
      return this;
    },
    emit(event, payload, callback) {
      calls.push({ event, payload, callback });
    },
  });
  return { dom, win, doc, calls };
}
test('início de contato mantém campos até confirmação e bloqueia duplicação', () => {
  const { dom, doc, calls } = outboundUi();
  doc.getElementById('userInputMobile').value = '55 11 99999-9999';
  doc.getElementById('userSelectTemplate').value = 'CODE';
  doc.getElementById('callInputMobile').click();
  doc.getElementById('callInputMobile').click();
  assert.equal(calls.length, 1);
  assert.equal(doc.getElementById('cancel').disabled, true);
  calls[0].callback(null, { ok: true, status: '400' });
  assert.equal(doc.getElementById('userInputMobile').value, '55 11 99999-9999');
  assert.equal(doc.getElementById('userInputModal').hidden, false);
  doc.getElementById('callInputMobile').click();
  calls[1].callback(null, { ok: true, status: '200' });
  assert.equal(doc.getElementById('userInputMobile').value, '');
  assert.equal(doc.getElementById('userInputModal').hidden, true);
  assert.equal(calls[2].event, 'bi-atendein');
  dom.window.close();
});
test('início inválido não emite comando e confirmação expirada preserva preenchimento', () => {
  const { dom, doc, calls } = outboundUi();
  doc.getElementById('callInputMobile').click();
  assert.equal(calls.length, 0);
  assert.equal(doc.activeElement.id, 'userInputMobile');
  doc.getElementById('userInputMobile').value = '5511999999999';
  doc.getElementById('userSelectTemplate').value = 'CODE';
  doc.getElementById('callInputMobile').click();
  calls[0].callback(new Error('timeout'));
  assert.equal(doc.getElementById('userInputMobile').value, '5511999999999');
  assert.match(doc.querySelector('.op-outbound-status').textContent, /Confira a carteira/);
  dom.window.close();
});
test('início pelo Baileys troca modelo por texto livre e envia o comando específico', () => {
  const { dom, doc, calls } = outboundUi({
    messagingProvider: 'baileys',
    providerSendsEnabled: true,
  });
  assert.equal(doc.getElementById('userSelectTemplate').hidden, true);
  assert.equal(doc.getElementById('userInitialMessage').hidden, false);
  assert.equal(doc.getElementById('callMailingButton').hidden, true);
  doc.getElementById('userInputMobile').value = '55 11 99999-9999';
  doc.getElementById('userInitialMessage').value = 'Primeiro contato';
  doc.getElementById('callInputMobile').click();
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].payload)), {
    mobile: '5511999999999',
    originalMobile: '5511999999999',
    message: 'Primeiro contato',
  });
  dom.window.close();
});
test('piloto Baileys receptivo explica o fluxo e bloqueia abertura sem envio', () => {
  const { dom, doc, calls } = outboundUi({
    messagingProvider: 'baileys',
    providerSendsEnabled: false,
  });
  assert.equal(doc.getElementById('callInputMobile').disabled, true);
  assert.match(doc.querySelector('.op-outbound-status').textContent, /outro telefone/);
  doc.getElementById('callInputMobile').click();
  assert.equal(calls.length, 0);
  dom.window.close();
});
test('adaptadores de consulta rejeitam falha do banco e motivos vazios resolvem como lista vazia', async () => {
  const tools = require('../database/tools')({
    dbcc: {
      query(sql, p, cb) {
        cb(Object.assign(new Error('unavailable'), { code: 'DB_DOWN' }));
      },
    },
    dbcc_ext: {},
  });
  for (const invoke of [
    () => tools.getAtendein(),
    () => tools.getAtendeinById(['x']),
    () => tools.getStausEnc(),
  ])
    await assert.rejects(invoke(), { code: 'DB_DOWN' });
  const empty = require('../database/tools')({
    dbcc: {
      query(sql, p, cb) {
        cb(null, []);
      },
    },
    dbcc_ext: {},
  });
  assert.equal(await empty.getStausEnc(), '[]');
});

test('editor de contato não antecipa nome e preserva preenchimento na recusa', () => {
  const dom = new JSDOM(
    '<div id="userInfoName5500000000001">Anterior</div><div id="signupModal"><div class="modal-body"><input id="customer-fullName" data-customer-field="fullName"><input id="usercodigoDoador"><button id="singupButton">Salvar dados</button></div></div>',
    { runScripts: 'outside-only' },
  );
  const win = dom.window,
    doc = win.document,
    calls = [];
  win.jQuery = () => ({
    fadeOut() {
      doc.getElementById('signupModal').hidden = true;
    },
  });
  for (const file of [
    'public/ui/shared/form-validation.js',
    'public/ui/operator/contact-editor.js',
  ])
    win.eval(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'));
  win.LMContactEditor.attach(
    {
      connected: true,
      timeout() {
        return this;
      },
      emit(event, payload, callback) {
        calls.push({ event, payload, callback });
      },
    },
    () => '5500000000001',
  );
  doc.getElementById('customer-fullName').value = 'Atualizado';
  doc.getElementById('usercodigoDoador').value = 'NEW';
  doc.getElementById('singupButton').click();
  assert.equal(doc.getElementById('userInfoName5500000000001').textContent, 'Anterior');
  calls[0].callback(null, { ok: false, message: 'Conversa transferida' });
  assert.equal(doc.getElementById('customer-fullName').value, 'Atualizado');
  assert.equal(doc.getElementById('signupModal').hidden, false);
  doc.getElementById('singupButton').click();
  calls[1].callback(null, { ok: true });
  assert.equal(doc.getElementById('userInfoName5500000000001').textContent, 'Atualizado');
  assert.equal(doc.getElementById('signupModal').hidden, true);
  dom.window.close();
});
