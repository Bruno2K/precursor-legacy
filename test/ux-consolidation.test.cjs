'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
function team() {
  const dom = new JSDOM(read('public/supervisor/agentes.html'), {
    url: 'http://localhost/supervisor/agentes.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const handlers = {},
    actions = [];
  dom.window.eval(read('public/ui/supervisor/team.js'));
  dom.window.LMTeam.attach(
    {
      on: (name, handler) => {
        handlers[name] = handler;
      },
    },
    { edit: (index) => actions.push(index) },
  );
  return { dom, doc: dom.window.document, handlers, actions };
}
const people = [
  { id: 'a', nome: 'José da Silva', usuario: 'jose.local', perfil: 3, userLock: 1 },
  { id: 'b', nome: 'Maria de Souza', usuario: 'maria.local', perfil: 2, userLock: 0 },
];
test('busca da equipe encontra login, perfil e nome sem acento sem pedir outra lista ao servidor', () => {
  const { dom, doc, handlers, actions } = team();
  handlers['bi-listagents'](JSON.stringify(people));
  assert.ok(doc.querySelector('#tbodyz').closest('table').classList.contains('lm-record-table'));
  const search = doc.getElementById('buscarlista');
  for (const query of ['jose', 'jose.local', 'Atendente']) {
    search.value = query;
    search.dispatchEvent(new dom.window.Event('input'));
    assert.equal(doc.querySelectorAll('#tbodyz .sup-team-action').length, 3);
    assert.match(doc.querySelector('#tbodyz').textContent, /José/);
  }
  search.value = 'maria.local';
  search.dispatchEvent(new dom.window.Event('input'));
  doc.querySelector('#tbodyz button').click();
  assert.deepEqual(actions, [1]);
  assert.equal(doc.getElementById('id1').textContent, 'b');
  dom.window.close();
});
test('equipe escapa conteúdo, preserva foco na atualização e bloqueia ações sem conexão', () => {
  const { dom, doc, handlers } = team();
  const data = [{ ...people[0], nome: '<img src=x onerror=alert(1)>' }];
  handlers['bi-listagents'](JSON.stringify(data));
  assert.equal(doc.querySelector('#tbodyz img'), null);
  const original = doc.querySelector('#tbodyz button');
  original.focus();
  handlers['bi-listagents'](JSON.stringify(data));
  assert.notEqual(doc.activeElement, original);
  assert.equal(doc.activeElement.getAttribute('aria-label'), original.getAttribute('aria-label'));
  handlers.disconnect();
  doc.getElementById('buscarlista').value = 'img';
  doc.getElementById('buscarlista').dispatchEvent(new dom.window.Event('input'));
  assert.ok([...doc.querySelectorAll('#tbodyz button')].every((b) => b.disabled));
  assert.match(doc.getElementById('sup-team-count').textContent, /desatualizadas/);
  dom.window.close();
});
test('menu móvel isola o conteúdo, recupera Tab escapado e restaura o estado anterior ao fechar', () => {
  const dom = new JSDOM(
    '<header class="op-topbar"></header><aside id="sidebar"></aside><main class="op-history"><button id="background">Fundo</button></main>',
    {
      url: 'http://localhost/atendente/consulta.html',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    },
  );
  const { window: w } = dom;
  const doc = w.document;
  w.eval(read('public/ui/shared/sidebar.js'));
  w.LMSidebar.mount(doc.getElementById('sidebar'), 'operator');
  const main = doc.querySelector('main');
  main.inert = false;
  // Layout geometry is supplied because jsdom does not perform layout.
  doc.querySelectorAll('.lm-sidebar a,.lm-sidebar button').forEach((e) => {
    e.getClientRects = () => [{ width: 44, height: 44 }];
  });
  w.LMSidebar.open();
  assert.equal(main.inert, true);
  assert.equal(doc.getElementById('sidebar').getAttribute('aria-modal'), 'true');
  doc.getElementById('background').focus();
  doc.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
  assert.ok(doc.getElementById('sidebar').contains(doc.activeElement));
  w.LMSidebar.close();
  assert.equal(main.inert, false);
  main.inert = true;
  w.LMSidebar.open();
  w.LMSidebar.close();
  assert.equal(main.inert, true);
  w.close();
});
test('histórico não consulta com uma única data e mantém o recorte válido enviado sem SQL', () => {
  const dom = new JSDOM(read('public/atendente/consulta.html'), {
    url: 'http://localhost/atendente/consulta.html',
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(),
    pretendToBeVisual: true,
  });
  const w = dom.window,
    doc = w.document,
    sent = [];
  for (const file of [
    'node_modules/jquery/dist/jquery.js',
    'node_modules/datatables.net/js/dataTables.js',
    'public/security-client.js',
    'public/ui/shared/records.js',
    'public/ui/shared/theme.js',
    'public/ui/shared/sidebar.js',
    'public/ui/shared/header.js',
    'public/ui/operator/navigation.js',
  ])
    w.eval(read(file));
  w.io = {
    connect: () => ({
      on() {},
      emit(...args) {
        sent.push(args);
      },
    }),
  };
  require('./helpers/browser.cjs').installTransport(w);
  require('./helpers/browser.cjs').installHistoryView(w);
  w.eval(read('public/features/history/history.js'));
  const form = doc.getElementById('op-history-filters'),
    start = doc.getElementById('dateSearch'),
    end = doc.getElementById('dateSearchEnd');
  assert.match(doc.querySelector('#dataTable tbody').textContent, /Faça uma busca/);
  const filtersDialog = doc.getElementById('history-filters-dialog');
  filtersDialog.showModal ??= () => filtersDialog.setAttribute('open', '');
  filtersDialog.close ??= () => filtersDialog.removeAttribute('open');
  doc.getElementById('history-filters-open').click();
  start.value = '2026-10-22';
  form.dispatchEvent(new w.Event('submit', { cancelable: true }));
  assert.equal(sent.length, 0);
  assert.equal(end.getAttribute('aria-invalid'), 'true');
  assert.equal(doc.activeElement, end);
  end.value = '2026-10-21';
  form.dispatchEvent(new w.Event('submit', { cancelable: true }));
  assert.equal(sent.length, 0);
  end.value = '2026-10-26';
  form.dispatchEvent(new w.Event('submit', { cancelable: true }));
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].filters.start, '2026-10-22 00:00:00');
  assert.equal(sent[0][1].filters.end, '2026-10-26 23:59:59');
  assert.equal('qry' in sent[0][1], false);
  w.close();
});
