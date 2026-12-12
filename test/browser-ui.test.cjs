'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('fs'),
  path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.resolve(__dirname, '..');
const source = (name) => fs.readFileSync(path.join(root, name), 'utf8');
function dom(html = '') {
  return new JSDOM('<!doctype html><html><body>' + html + '</body></html>', {
    url: 'http://localhost:8085/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
}
function load(win, file) {
  win.eval(source(file));
}
test('telas não carregam scripts de CDN, jQuery duplicado ou os bundles aposentados', () => {
  for (const section of ['atendente', 'supervisor'])
    for (const name of fs
      .readdirSync(path.join(root, 'public', section))
      .filter((n) => n.endsWith('.html'))) {
      const html = source('public/' + section + '/' + name),
        scripts = [...html.matchAll(/<script\b[^>]*src=["']([^"']+)/gi)].map((m) => m[1]);
      assert.ok(
        scripts.every((url) => !/^https?:\/\/|^\/\//.test(url)),
        name,
      );
      assert.ok(
        !scripts.some((url) =>
          /pixeladmin|datatables-main|html2canvas|jspdf|jquery-3\.6/.test(url),
        ),
        name,
      );
      assert.equal(
        scripts.filter((url) => url === '/vendor/jquery.min.js').length,
        ['index.html', 'agenda.html', 'indicadores.html', 'regras.html'].includes(name) ? 0 : 1,
        name,
      );
    }
});
test('jQuery atualizado rejeita poluição de protótipo e tabelas tratam nomes como texto', () => {
  const page = dom(source('public/supervisor/atendein.html')),
    win = page.window;
  try {
    load(win, 'node_modules/jquery/dist/jquery.js');
    load(win, 'node_modules/datatables.net/js/dataTables.js');
    win.jQuery.extend(true, {}, JSON.parse('{"__proto__":{"polluted":true}}'));
    assert.equal(win.Object.prototype.polluted, undefined);
    const handlers = {};
    win.io = {
      connect: () => ({
        on(event, handler) {
          handlers[event] = handler;
        },
        emit() {},
      }),
    };
    require('./helpers/browser.cjs').installTransport(win);
    win.sessionStorage.setItem('fkname', 'Teste');
    load(win, 'public/security-client.js');
    load(win, 'public/ui/supervisor/live-conversations.js');
    const name = '<img src=x onerror="alert(1)">';
    handlers['bi-getatendein'](
      JSON.stringify([
        {
          name,
          mobile: '5500000000001',
          codigoDoador: 'TESTE',
          fkname: 'Operador',
          protocolo: 'LOCAL',
          fkto: 'operator',
          sessionid: 'session',
        },
      ]),
    );
    const first = win.document.querySelector('tbody td');
    assert.equal(first.querySelector('strong').textContent, name);
    assert.equal(first.querySelector('img'), null);
    first.closest('tr').querySelector('[data-open-record]').click();
    assert.equal(win.document.querySelector('#portfolio-contact').textContent, name);
    assert.equal(win.document.querySelector('#portfolio-record img'), null);
    assert.deepEqual(
      Array.from(
        win.document.querySelectorAll('#portfolio-record [data-conversation-action]'),
        (button) => button.dataset.conversationAction,
      ),
      ['history', 'requests', 'transfer', 'close'],
    );
  } finally {
    win.close();
  }
});
test('modais antigos continuam abrindo e fechando com Bootstrap 5 sem deixar backdrop', () => {
  const page = dom(
      '<div id="example" class="modal" tabindex="-1"><div class="modal-dialog"><div class="modal-content"><button data-bs-dismiss="modal">Fechar</button></div></div></div>',
    ),
    win = page.window;
  try {
    load(win, 'node_modules/jquery/dist/jquery.js');
    load(win, 'node_modules/bootstrap/dist/js/bootstrap.bundle.js');
    load(win, 'public/ui-compat.js');
    win.document.dispatchEvent(new win.Event('DOMContentLoaded'));
    win.jQuery('#example').modal();
    assert.equal(win.document.getElementById('example').getAttribute('aria-modal'), 'true');
    assert.equal(win.document.querySelectorAll('.modal-backdrop').length, 1);
    win.jQuery('#example').modal('hide');
    assert.equal(win.document.getElementById('example').style.display, 'none');
    assert.equal(win.document.querySelectorAll('.modal-backdrop').length, 0);
  } finally {
    win.close();
  }
});
test('seletor de período funciona com Moment e jQuery fixados', () => {
  const page = dom('<input id="range">'),
    win = page.window;
  try {
    load(win, 'node_modules/jquery/dist/jquery.js');
    load(win, 'node_modules/moment/moment.js');
    load(win, 'node_modules/daterangepicker/daterangepicker.js');
    win.jQuery('#range').daterangepicker({
      startDate: '01/10/2026',
      endDate: '22/10/2026',
      locale: { format: 'DD/MM/YYYY' },
    });
    const picker = win.jQuery('#range').data('daterangepicker');
    assert.equal(picker.startDate.format('YYYY-MM-DD'), '2026-10-01');
    picker.show();
    assert.equal(picker.isShowing, true);
    picker.hide();
    assert.equal(picker.isShowing, false);
  } finally {
    win.close();
  }
});
test('impressão de histórico não interpreta conteúdo nem injeta scripts', () => {
  const page = dom('<div id="chathistory"></div>'),
    popup = dom(),
    win = page.window;
  let printed = 0;
  try {
    win.document.getElementById('chathistory').textContent =
      'Nome <script>alert(1)</script>\nMensagem fictícia';
    win.open = () => popup.window;
    popup.window.print = () => printed++;
    load(win, 'public/print-history.js');
    win.LMPrintHistory();
    assert.equal(popup.window.document.querySelectorAll('script').length, 0);
    assert.match(
      popup.window.document.querySelector('pre').textContent,
      /<script>alert\(1\)<\/script>/,
    );
    popup.window.document.querySelector('button').click();
    assert.equal(printed, 1);
  } finally {
    win.close();
    popup.window.close();
  }
});

test('cadastros divide lotes e volta à última parte do lote anterior', async (t) => {
  const page = new JSDOM(source('public/supervisor/clientes.html'), {
    url: 'http://localhost/supervisor/clientes.html',
    runScripts: 'outside-only',
  });
  t.after(() => page.window.close());
  const { window } = page;
  const doc = window.document;
  const pages = [];
  window.fetch = async (url) => {
    const batch = Number(new URL(url, window.location.href).searchParams.get('page'));
    pages.push(batch);
    const customers = Array.from({ length: batch ? 2 : 13 }, (_, i) => ({
      fullName: 'Contato ' + (13 * batch + i),
      mobile: String(5511000000000 + 13 * batch + i),
    }));
    return { ok: true, json: async () => ({ customers, hasMore: batch === 0 }) };
  };
  load(window, 'public/ui/supervisor/customers.js');
  const rows = () => doc.querySelectorAll('#crm-results li');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(rows().length, 10);
  doc.getElementById('crm-next').click();
  assert.equal(rows().length, 3);
  doc.getElementById('crm-next').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(rows().length, 2);
  assert.equal(doc.getElementById('crm-next').disabled, true);
  doc.getElementById('crm-previous').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(rows()[0].querySelector('strong').textContent, 'Contato 10');
  assert.deepEqual(pages, [0, 1, 0]);
});
