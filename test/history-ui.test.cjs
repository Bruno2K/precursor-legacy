'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.resolve(__dirname, '..');
const source = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('histórico busca páginas no servidor com o filtro aplicado e ignora resposta antiga', () => {
  const dom = new JSDOM(source('public/atendente/consulta.html'), {
    url: 'http://localhost/atendente/consulta.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const win = dom.window,
    events = {},
    sent = [];
  for (const file of [
    'node_modules/jquery/dist/jquery.js',
    'node_modules/datatables.net/js/dataTables.js',
    'node_modules/moment/moment.js',
    'node_modules/daterangepicker/daterangepicker.js',
    'public/security-client.js',
    'public/ui/shared/records.js',
    'public/ui/shared/theme.js',
    'public/ui/shared/sidebar.js',
    'public/ui/shared/header.js',
    'public/ui/operator/navigation.js',
  ])
    win.eval(source(file));
  win.io = {
    connect: () => ({ on: (name, fn) => (events[name] = fn), emit: (...args) => sent.push(args) }),
  };
  require('./helpers/browser.cjs').installTransport(win);
  require('./helpers/browser.cjs').installHistoryView(win);
  Object.defineProperty(win, 'innerHeight', { value: 720 });
  win.document.getElementById('tableBody').getBoundingClientRect = () => ({ top: 335 });
  win.eval(source('public/features/history/history.js'));
  const doc = win.document;
  doc.getElementById('protocolSearch').value = 'APLICADO';
  doc.getElementById('codigoDoadorSearch').value = 'DOADOR-ABC.001';
  doc
    .getElementById('op-history-filters')
    .dispatchEvent(new win.Event('submit', { cancelable: true }));
  const first = sent.at(-1)[1];
  assert.equal(first.filters.codigoDoador, 'DOADOR-ABC.001');
  assert.equal(first.pageSize, 5);
  events['bi-report2']({
    requestId: first.requestId,
    count: 45,
    reportadata: Array.from({ length: first.pageSize }, (_, index) => ({
      nome: 'Contato ' + index,
      mobile: '5500000000001',
      protocolo: 'APLICADO',
      data: '23/10/2026',
      hora: '10:00',
      status: 'Teste',
      sessionid: 'session-' + index,
    })),
  });
  const table = win.jQuery('#dataTable').DataTable();
  assert.equal(table.page.info().pages, 9);
  doc.getElementById('protocolSearch').value = 'EDITADO';
  table.page(1).draw('page');
  const second = sent.at(-1)[1];
  assert.equal(second.limit, 5);
  assert.equal(second.pageSize, 5);
  assert.equal(second.filters.protocolo, 'APLICADO');
  events['bi-report2']({ requestId: first.requestId, count: 1, reportadata: [] });
  assert.match(doc.getElementById('op-history-status').textContent, /Buscando/);
  events['bi-report2']({ requestId: second.requestId, count: 45, reportadata: [] });
  assert.equal(doc.getElementById('op-history-status').textContent, '45 atendimentos encontrados.');
  dom.window.close();
});
test('consulta usa filtros tipados, escapa dados e limpa resultados anteriores quando resposta está vazia', () => {
  const dom = new JSDOM(source('public/atendente/consulta.html'), {
    url: 'http://localhost/atendente/consulta.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const win = dom.window,
    events = {},
    sent = [];
  try {
    for (const file of [
      'node_modules/jquery/dist/jquery.js',
      'node_modules/datatables.net/js/dataTables.js',
      'node_modules/moment/moment.js',
      'node_modules/daterangepicker/daterangepicker.js',
      'public/security-client.js',
      'public/ui/shared/records.js',
      'public/ui/shared/theme.js',
      'public/ui/shared/sidebar.js',
      'public/ui/shared/header.js',
      'public/ui/operator/navigation.js',
    ])
      win.eval(source(file));
    win.io = {
      connect: () => ({
        on: (name, callback) => {
          events[name] = callback;
        },
        emit: (...args) => sent.push(args),
      }),
    };
    require('./helpers/browser.cjs').installTransport(win);
    require('./helpers/browser.cjs').installHistoryView(win);
    win.eval(source('public/features/history/history.js'));
    win.document.getElementById('codigoDoadorSearch').value = '123.456.789-00';
    win.document.getElementById('protocolSearch').value = 'PROTO-1';
    win.document.getElementById('dateSearch').value = '2026-10-01';
    win.document.getElementById('dateSearchEnd').value = '2026-10-23';
    win.document
      .getElementById('op-history-filters')
      .dispatchEvent(new win.Event('submit', { cancelable: true }));
    assert.equal(sent[0][0], 'bi-report2');
    assert.equal(sent[0][1].filters.codigoDoador, '12345678900');
    assert.equal(sent[0][1].filters.start, '2026-10-01 00:00:00');
    assert.equal(sent[0][1].filters.protocolo, 'PROTO-1');
    assert.ok(!('qry' in sent[0][1]));
    const hostile = '<img src=x onerror=alert(1)>';
    events['bi-report2']({
      requestId: sent[0][1].requestId,
      reportadata: [
        {
          nome: hostile,
          mobile: '5500000000001',
          codigoDoador: 'X',
          protocolo: 'P',
          hora: '10:00',
          data: '23/10/2026',
          status: 'Teste',
          sessionid: 'session-1',
        },
      ],
    });
    assert.equal(win.document.querySelector('#dataTable tbody img'), null);
    assert.ok(win.document.querySelector('#dataTable tbody').textContent.includes(hostile));
    const dialog = win.document.getElementById('historicoModal');
    // JSDOM does not implement the modal dialog methods.
    dialog.showModal ??= () => dialog.setAttribute('open', '');
    win.document.querySelector('[data-history]').click();
    assert.equal(dialog.open, true);
    assert.match(win.document.getElementById('history-dialog-context').textContent, /Protocolo P/);
    assert.equal(sent.at(-1)[0], 'bi-historyone');
    assert.equal(sent.at(-1)[1].sessionid, 'session-1');
    win.document
      .getElementById('op-history-filters')
      .dispatchEvent(new win.Event('submit', { cancelable: true }));
    events['bi-report2']({ requestId: sent.at(-1)[1].requestId, reportadata: [] });
    assert.ok(!win.document.querySelector('#dataTable tbody').textContent.includes(hostile));
    assert.equal(
      win.document.getElementById('op-history-status').textContent,
      'Nenhum atendimento corresponde aos filtros.',
    );
  } finally {
    win.close();
  }
});
