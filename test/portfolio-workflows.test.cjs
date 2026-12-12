'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
test('carteira distingue ações e não remove atendimento antes de confirmação ou em falha', async () => {
  const dom = new JSDOM(read('public/supervisor/atendein.html'), {
      runScripts: 'outside-only',
      url: 'http://localhost/supervisor/atendein.html',
      virtualConsole: new VirtualConsole(),
    }),
    win = dom.window,
    doc = win.document,
    handlers = {},
    commands = [];
  let options;
  win.sessionStorage.setItem('fkname', 'Gestor');
  win.eval(read('node_modules/jquery/dist/jquery.js'));
  win.eval(read('node_modules/datatables.net/js/dataTables.js'));
  win.eval(read('public/security-client.js'));
  win.eval(read('public/ui/shared/records.js'));
  const socket = {
    connected: true,
    on: (e, f) => (handlers[e] = f),
    timeout() {
      return this;
    },
    emit(event, payload, callback) {
      commands.push({ event, payload, callback });
    },
  };
  win.io = { connect: () => socket };
  require('./helpers/browser.cjs').installTransport(win);
  win.Swal = {
    fire(value) {
      options = value;
      return new Promise(() => {});
    },
    showValidationMessage(message) {
      options.error = message;
    },
    isLoading: () => false,
  };
  win.eval(read('public/ui/supervisor/live-conversations.js'));
  const row = {
    fkto: 'owner',
    sessionid: 'session',
    mobile: '5500000000001',
    name: 'Contato fictício',
    fkname: 'Atendente',
    protocolo: 'LOCAL',
    codigoDoador: 'CODE',
  };
  doc.getElementById('sup-live-search').value = 'Contato fictício';
  handlers['bi-getatendein'](JSON.stringify([row]));
  assert.equal(doc.querySelector('.dt-paging').hidden, true);
  const table = win.jQuery('#tbodyNew').DataTable();
  assert.equal(table.search(), 'Contato fictício');
  table.search('SEM-CORRESPONDENCIA').draw();
  assert.match(doc.querySelector('.dt-info').textContent, /Nenhum atendimento no resultado/);
  table.search('').draw();
  assert.match(doc.querySelector('.dt-info').textContent, /1.1 de 1 atendimentos/);
  doc.querySelector('#tbodyNew [data-open-record]').click();
  assert.equal(doc.getElementById('sup-carteira-panel').hidden, true);
  assert.equal(doc.activeElement.id, 'portfolio-contact');
  const buttons = () =>
    Object.fromEntries(
      Array.from(doc.querySelectorAll('#portfolio-record [data-conversation-action]'), (button) => [
        button.dataset.conversationAction,
        button,
      ]),
    );
  assert.deepEqual(Object.keys(buttons()), ['history', 'requests', 'transfer', 'close']);
  assert.match(buttons().history.getAttribute('aria-label'), /^Ver conversa:/);
  assert.match(buttons().requests.getAttribute('aria-label'), /^Solicitações:/);
  assert.match(buttons().transfer.getAttribute('aria-label'), /^Transferir:/);
  assert.match(buttons().close.getAttribute('aria-label'), /^Encerrar:/);
  let selected;
  win.LMStaffRequests = {
    open: (input) => {
      selected = input;
    },
  };
  buttons().requests.click();
  assert.equal(selected.sessionId, row.sessionid);
  assert.equal(selected.trigger, buttons().requests);
  buttons().close.click();
  handlers['bi-statusen'](JSON.stringify({ status: [{ id: 1, descricao: 'Finalizado' }] }));
  const pending = options.preConfirm('1');
  const command = commands.at(-1);
  assert.equal(command.event, 'bi-close_chat_super');
  assert.equal(doc.querySelectorAll('#tbodyNew tbody tr').length, 1);
  handlers['bi-getatendein']('[]');
  assert.deepEqual(Object.keys(buttons()), ['history', 'requests', 'transfer', 'close']);
  command.callback(null, { ok: false, message: 'Falha controlada' });
  assert.equal(await pending, false);
  assert.equal(options.error, 'Falha controlada');
  doc.getElementById('portfolio-return').click();
  assert.equal(doc.getElementById('sup-carteira-panel').hidden, false);
  assert.equal(doc.activeElement.dataset.openRecord, '');
  assert.deepEqual(Object.keys(buttons()), ['history', 'requests', 'transfer', 'close']);
  dom.window.close();
});
