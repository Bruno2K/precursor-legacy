'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { importContacts } = require('../src/services/contact-import');
const read = (file) => fs.readFileSync(path.join(__dirname, '../', file), 'utf8');
const row = (phone) => ({
  telefone: phone,
  nome: 'Teste',
  banco: '',
  codigoDoador: '',
  filename: 'teste.csv',
  codigo_template: 'MODELO',
});
function database(failInsert = 0) {
  const state = { rows: [], commits: 0, rollbacks: 0 };
  let snapshot,
    inserts = 0;
  const conn = {
    query(sql, values, callback) {
      if (sql.includes('GET_LOCK')) return callback(null, [{ acquired: 1 }]);
      if (sql.includes('RELEASE_LOCK')) return callback(null, []);
      if (sql.includes('FROM tab_templates')) return callback(null, [{ id: 'model' }]);
      if (sql.startsWith('SELECT id,mobile'))
        return callback(
          null,
          state.rows.map((record) => ({ ...record })),
        );
      if (sql.startsWith('SELECT COUNT')) return callback(null, [{ total: state.rows.length }]);
      if (sql.startsWith('INSERT')) {
        if (++inserts === failInsert) return callback(new Error('Banco indisponível'));
        state.rows.push({ id: values[0], mobile: values[2], status: 0 });
        return callback(null, { affectedRows: 1 });
      }
      throw new Error('Consulta inesperada: ' + sql);
    },
    beginTransaction(cb) {
      snapshot = [...state.rows];
      cb();
    },
    commit(cb) {
      state.commits++;
      cb();
    },
    rollback(cb) {
      state.rows = snapshot;
      state.rollbacks++;
      cb();
    },
    release() {},
  };
  return {
    state,
    getConnection(cb) {
      cb(null, conn);
    },
  };
}
test('importação confirma o lote gravado e informa repetidos, inclusive numa tentativa repetida', async () => {
  const db = database();
  const input = [row('5511999999999'), row('5511999999999'), row('5511988888888')];
  assert.deepEqual(await importContacts(db, input), { received: 3, inserted: 2, skipped: 1 });
  assert.deepEqual(await importContacts(db, input), { received: 3, inserted: 0, skipped: 3 });
  assert.equal(db.state.rows.length, 2);
});
test('falha no meio da importação desfaz o lote e não confirma sucesso', async () => {
  const db = database(2);
  await assert.rejects(
    importContacts(db, [row('5511999999999'), row('5511988888888')]),
    /Banco indisponível/,
  );
  assert.equal(db.state.commits, 0);
  assert.equal(db.state.rollbacks, 1);
  assert.deepEqual(db.state.rows, []);
});

test('repetir o mesmo comando após processamento do contato não cria outro registro', async () => {
  const db = database();
  const input = [{ ...row('5511999999999'), commandId: 'a'.repeat(32) }];
  assert.equal((await importContacts(db, input)).inserted, 1);
  db.state.rows[0].status = 1;
  assert.equal((await importContacts(db, input)).inserted, 0);
  assert.equal(db.state.rows.length, 1);
});

test('ACK do adaptador só confirma depois do handler e inclui resultado, sem vazar erro interno', async () => {
  const { guardSocket } = require('../lib/socket-policy');
  const events = {},
    responses = [];
  const socket = {
    handshake: { headers: {} },
    on(name, fn) {
      events[name] = fn;
    },
    emit() {},
  };
  guardSocket(
    socket,
    { authenticate: async () => ({ id: 'manager', nome: 'Gestor', perfil: 1 }) },
    {},
  );
  let resolve;
  socket.on(
    'bi-addativo',
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const pending = events['bi-addativo']([row('5511999999999')], (value) => responses.push(value));
  await new Promise((done) => setImmediate(done));
  assert.equal(responses.length, 0);
  resolve({ inserted: 1, skipped: 0 });
  await pending;
  assert.deepEqual(responses, [{ ok: true, inserted: 1, skipped: 0 }]);
});
test('limite diário é validado antes de qualquer inserção', async () => {
  const old = process.env.MAX_DAILY_IMPORT_ROWS;
  process.env.MAX_DAILY_IMPORT_ROWS = '1';
  try {
    const db = database();
    await assert.rejects(
      importContacts(db, [row('5511999999999'), row('5511988888888')]),
      /limite diário/,
    );
    assert.deepEqual(db.state.rows, []);
  } finally {
    if (old === undefined) delete process.env.MAX_DAILY_IMPORT_ROWS;
    else process.env.MAX_DAILY_IMPORT_ROWS = old;
  }
});
function importPage() {
  const dom = new JSDOM(read('public/supervisor/mailing.html'), { runScripts: 'outside-only' });
  const win = dom.window,
    doc = win.document;
  doc.getElementById('template_dropdown').add(new win.Option('Modelo teste', 'MODELO'));
  doc.getElementById('template_dropdown').value = 'MODELO';
  let ack,
    sends = 0;
  win.socket = {
    connected: true,
    on() {},
    emit() {},
    timeout() {
      return {
        emit(event, rows, callback) {
          sends++;
          ack = callback;
        },
      };
    },
  };
  win.Papa = {
    parse(file, opts) {
      opts.complete({
        errors: [],
        data: [
          ['telefone', 'nome', 'codigocliente', 'banco'],
          ['11999999999', 'Exemplo', '', ''],
        ],
      });
    },
  };
  win.LMTransport = { getSocket: () => win.socket };
  win.eval(read('public/ui/supervisor/contact-import.js'));
  return { dom, win, doc, ack: (...args) => ack(...args), sends: () => sends };
}
test('CSV aceita BOM e espaços, rejeita linhas com instruções úteis', () => {
  const p = importPage();
  const rows = p.win.LMContactImport.parseRows(
    [
      ['\uFEFFtelefone', ' nome ', 'CODIGODOADOR', 'banco'],
      ['(11) 99999-9999', 'Exemplo', '', ''],
    ],
    'teste.csv',
    'MODELO',
  );
  assert.equal(rows[0].telefone, '5511999999999');
  assert.throws(
    () =>
      p.win.LMContactImport.parseRows(
        [
          ['telefone', 'nome', 'codigocliente', 'banco'],
          ['123', 'Exemplo', '', ''],
        ],
        'teste.csv',
        'MODELO',
      ),
    /Linha 2: telefone inválido/,
  );
  p.dom.window.close();
});
test('UI exige confirmação, bloqueia clique duplo e aguarda o ACK para apresentar sucesso', () => {
  const p = importPage();
  Object.defineProperty(p.doc.getElementById('csvFile'), 'files', {
    value: [{ name: 'teste.CSV', size: 10 }],
  });
  p.doc.getElementById('csvFile').dispatchEvent(new p.win.Event('change'));
  assert.equal(p.sends(), 0);
  const button = p.doc.getElementById('sup-import-confirm');
  button.click();
  button.click();
  assert.equal(p.sends(), 1);
  assert.match(p.doc.getElementById('sup-import-status').textContent, /Aguarde a confirmação/);
  p.ack(null, { ok: true, inserted: 1, skipped: 0 });
  assert.match(p.doc.getElementById('sup-import-status').textContent, /Importação confirmada: 1/);
  assert.equal(button.hidden, true);
  p.dom.window.close();
});
test('timeout da importação não apaga a seleção nem anuncia sucesso', () => {
  const p = importPage();
  Object.defineProperty(p.doc.getElementById('csvFile'), 'files', {
    value: [{ name: 'teste.csv', size: 10 }],
  });
  p.doc.getElementById('csvFile').dispatchEvent(new p.win.Event('change'));
  p.doc.getElementById('sup-import-confirm').click();
  p.ack(new Error('timeout'));
  assert.match(
    p.doc.getElementById('sup-import-status').textContent,
    /Resultado ainda não confirmado/,
  );
  assert.equal(p.doc.getElementById('sup-import-confirm').hidden, false);
  p.dom.window.close();
});
test('formulário associa erros aos campos, preserva valores e aponta o primeiro erro', () => {
  const dom = new JSDOM(
    '<section id="form"><input id="name" value="Rascunho"><input id="login"></section>',
    { runScripts: 'outside-only' },
  );
  dom.window.eval(read('public/ui/shared/form-validation.js'));
  const doc = dom.window.document;
  assert.equal(
    dom.window.LMForms.validate(doc.getElementById('form'), [['login', 'Informe o login.']]),
    false,
  );
  assert.equal(doc.activeElement.id, 'login');
  assert.equal(doc.getElementById('login').getAttribute('aria-describedby'), 'login-error');
  assert.equal(doc.getElementById('name').value, 'Rascunho');
  doc.getElementById('login').dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(doc.getElementById('login-error'), null);
  dom.window.close();
});
test('equipe tem nomes acessíveis de perfil e IDs de título únicos', () => {
  const dom = new JSDOM(read('public/supervisor/agentes.html'));
  const doc = dom.window.document;
  const ids = [...doc.querySelectorAll('[id]')].map((el) => el.id);
  assert.equal(ids.length, new Set(ids).size, 'IDs duplicados');
  for (const group of ['tcnew', 'tcedt']) {
    for (const field of doc.querySelectorAll(`[name="${group}"]`)) {
      assert.ok(field.labels.length);
      assert.match(field.labels[0].textContent, /Gestor|Supervisor|Atendente|Profissional/);
      assert.equal(
        field.closest('fieldset').querySelector('legend').textContent,
        'Perfil de acesso',
      );
    }
  }
  dom.window.close();
});
test('conexão exibe reconexão e impede ação antes de sincronizar conversas e fila', () => {
  const dom = new JSDOM(
    '<header class="op-topbar"><div id="op-account-host"></div></header><button id="sendMessageButton">Enviar</button>',
    { runScripts: 'outside-only' },
  );
  const events = {},
    socket = {
      connected: false,
      on(name, fn) {
        events[name] = fn;
      },
    };
  dom.window.eval(read('public/ui/shared/connection.js'));
  dom.window.LMConnection.attach(socket);
  assert.equal(
    dom.window.document.querySelector('.op-topbar').lastElementChild.id,
    'op-account-host',
  );
  assert.equal(dom.window.document.querySelector('.op-connection').tabIndex, 0);
  let clicked = 0;
  const button = dom.window.document.getElementById('sendMessageButton');
  button.addEventListener('click', () => clicked++);
  button.click();
  assert.equal(clicked, 0);
  socket.connected = true;
  events.connect();
  events['bi-atendein']();
  button.click();
  assert.equal(clicked, 0);
  events.sentinel_clients_queue();
  button.click();
  assert.equal(clicked, 1);
  socket.connected = false;
  events.disconnect();
  button.click();
  assert.equal(clicked, 1);
  assert.match(
    dom.window.document.querySelector('[role=status]').textContent,
    /Sem conexão.*última atualização/,
  );
  dom.window.close();
});
