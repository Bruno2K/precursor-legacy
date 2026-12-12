'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM } = require('jsdom');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
function dashboard() {
  const dom = new JSDOM(read('public/supervisor/dashboard.html'), {
      runScripts: 'outside-only',
      url: 'http://localhost',
    }),
    win = dom.window,
    doc = win.document,
    handlers = {},
    sent = [];
  const socket = {
    connected: true,
    on: (name, fn) => (handlers[name] = fn),
    emit: (event, payload) => sent.push({ event, payload }),
    disconnect() {},
  };
  win.io = { connect: () => socket };
  require('./helpers/browser.cjs').installTransport(win);
  win.jQuery = () => ({ modal() {} });
  let reviewHost;
  win.LMStaffRequests = {
    openReview(_from, _request, host) {
      reviewHost = host;
    },
  };
  win.eval(read('public/ui/supervisor/dashboard.js'));
  assert.equal(reviewHost, doc.getElementById('operation-review'));
  doc.getElementById('operation-situation').open = true;
  const row = {
    fkid: '00000000-0000-4000-8000-000000000001',
    fkname: 'Pessoa fictícia',
    socketid: 'test-socket',
    fkon: new Date().toISOString(),
  };
  return { dom, win, doc, handlers, sent, socket, row };
}
test('dashboard preserva foco durante atualização e dá destino quando a sessão desaparece', () => {
  const { dom, doc, handlers, row } = dashboard();
  handlers.sentinel_clients_alive([row]);
  doc.querySelector('[data-socket]').focus();
  handlers.sentinel_clients_alive([row]);
  assert.equal(doc.activeElement.dataset.socket, 'test-socket');
  handlers.sentinel_clients_alive([]);
  assert.equal(doc.activeElement.id, 'sup-team-title');
  dom.window.close();
});
test('desconexão identifica a pessoa e bloqueia sessão que saiu ou perdeu conexão', () => {
  const { dom, doc, handlers, sent, socket, row } = dashboard();
  handlers.sentinel_clients_alive([row]);
  doc.querySelector('[data-socket]').click();
  assert.match(doc.getElementById('sup-disconnect-context').textContent, /Pessoa fictícia/);
  assert.equal(doc.getElementById('confirmadeslogar').disabled, false);
  handlers.sentinel_clients_alive([]);
  assert.equal(doc.getElementById('confirmadeslogar').disabled, true);
  doc.getElementById('confirmadeslogar').click();
  assert.equal(sent.length, 0);
  handlers.sentinel_clients_alive([row]);
  socket.connected = false;
  handlers.disconnect();
  assert.equal(doc.querySelector('[data-socket]').disabled, true);
  assert.equal(doc.getElementById('confirmadeslogar').disabled, true);
  dom.window.close();
});
test('links da distribuição mantêm foco após métricas atualizadas', () => {
  const { dom, doc, handlers } = dashboard();
  const metrics = {
    active: 3,
    assigned_online: 1,
    assigned_offline: 1,
    unassigned: 1,
    updated_at: new Date().toISOString(),
    timezone: '+00:00',
  };
  handlers.dashboard_metrics(metrics);
  doc.querySelector('[data-tone=offline]').focus();
  handlers.dashboard_metrics({ ...metrics, assigned_offline: 2 });
  assert.equal(doc.activeElement.dataset.tone, 'offline');
  assert.match(doc.activeElement.getAttribute('aria-label'), /2/);
  dom.window.close();
});
