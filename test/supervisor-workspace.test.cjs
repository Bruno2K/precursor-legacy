'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const contract = require('./supervisor-fields.json');
test('histórico apresenta horário de origem sem subtração manual e escapa texto e URLs', () => {
  const dom = new JSDOM('<div id="history"></div>', {
    url: 'http://localhost',
    runScripts: 'outside-only',
  });
  for (const file of [
    'public/security-client.js',
    'public/ui/operator/audio-messages.js',
    'public/features/attendance/messages.js',
    'public/ui/shared/conversation.js',
  ])
    dom.window.eval(read(file));
  dom.window.eval(read('public/ui/supervisor/history.js'));
  const original = '2026-10-23T00:24:00.000Z';
  dom.window.LMHistory.render(
    [{ mobile: 'Contato' }],
    [
      {
        dt: '2026-10-23T03:24:00.000Z',
        recordedAt: original,
        msgdir: 'i',
        msgtype: 'chat',
        msgtext: '<img src=x onerror=alert(1)>',
      },
      {
        dt: original,
        msgtype: 'document',
        msgurl: 'javascript:alert(1)',
        msgcaption: 'Arquivo indisponível',
      },
    ],
    'history',
  );
  const doc = dom.window.document;
  assert.equal(doc.querySelector('img'), null);
  assert.equal(doc.querySelector('a'), null);
  assert.match(doc.getElementById('history').textContent, /<img/);
  assert.equal(doc.querySelector('time').dateTime, original);
  assert.equal(
    doc.querySelector('time').textContent,
    new dom.window.Date(original).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  );
  dom.window.close();
});
test('API do relatório correlaciona respostas e preserva clientes sem requestId', async () => {
  const handlers = {},
    events = [];
  const socket = {
    user: { id: 'supervisor' },
    on: (name, fn) => {
      handlers[name] = fn;
    },
    emit: (name, payload) => events.push({ name, payload }),
  };
  require('../src/realtime/reports')({
    socket,
    tools: {},
    reporting: { report: async () => ({ count: 0, reportadata: [], messages: {} }) },
  });
  await handlers['bi-report1']({ filters: {}, requestId: 'consulta-2' });
  assert.equal(events[0].payload.requestId, 'consulta-2');
  await handlers['bi-report1']({ filters: {} });
  assert.equal(Object.hasOwn(events[1].payload, 'requestId'), false);
});
test('recomposição preserva todos os filtros e valores existentes do supervisor', () => {
  for (const [page, fields] of Object.entries(contract)) {
    const dom = new JSDOM(read('public/supervisor/' + page + '.html'));
    for (const expected of fields) {
      const field = dom.window.document.getElementById(expected.id);
      assert.ok(field, `${page}: ${expected.id}`);
      if (expected.options)
        assert.deepEqual(
          Array.from(field.options).map((o) => o.value),
          expected.options,
        );
    }
    dom.window.close();
  }
});
function setPeriod(doc, start = '2026-10-01', end = '2026-10-23') {
  doc.getElementById('sup-period-start').value = start;
  doc.getElementById('sup-period-end').value = end;
}
function report() {
  const dom = new JSDOM(read('public/supervisor/report1.html'), {
    url: 'http://localhost/supervisor/report1.html',
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(),
  });
  const win = dom.window;
  const calls = [],
    handlers = {};
  const jq = require('jquery')(win);
  jq.fn.daterangepicker = function () {
    return this;
  };
  jq.fn.modal = function () {
    return this;
  };
  win.jQuery = jq;
  win.io = {
    connect: () => ({
      connected: true,
      emit: (event, payload) => calls.push({ event, payload }),
      on: (event, fn) => {
        const previous = handlers[event];
        handlers[event] = previous
          ? (...args) => {
              previous(...args);
              fn(...args);
            }
          : fn;
      },
      disconnect() {},
    }),
  };
  require('./helpers/browser.cjs').installTransport(win);
  win.eval(read('public/ui/shared/header.js'));
  win.LMHeader.mount(win.document.querySelector('[data-lm-header]'), { role: 'supervisor' });
  win.eval(read('public/ui/shared/records.js'));
  win.eval(read('public/ui/supervisor/reports.js'));
  // Compose the independently tested Team audit panel for the shared export scenarios.
  const team = new JSDOM(read('public/supervisor/agentes.html')).window.document;
  win.document
    .querySelector('.px-content')
    .append(win.document.importNode(team.querySelector('.sup-audit-exports'), true));
  win.socket = win.io.connect();
  win.eval(read('public/ui/supervisor/audit.js'));

  return { dom, win, doc: win.document, calls, handlers };
}

test('lista compacta mantém conversa visível e todos os campos nos detalhes do registro', () => {
  const { doc, win, calls, handlers, dom } = report();
  setPeriod(doc);
  doc
    .getElementById('sup-report-form')
    .dispatchEvent(new win.Event('submit', { cancelable: true }));
  handlers['bi-report1']({
    requestId: calls.at(-1).payload.requestId,
    count: 1,
    timezone: '+00:00',
    reportadata: [
      {
        nome: 'Maria',
        mobile: '5500000000001',
        protocolo: 'PROTO-1',
        codigoDoador: 'DOADOR-123',
        atendente: 'Ana',
        situation: 'Encerrado',
        status: 'Contato realizado',
        atendir: 'in',
        filename: 'Lista de outubro',
        data: '23/10/2026',
        hora: '00:30',
        sessionid: 'session-1',
      },
    ],
    messages: {},
  });
  assert.equal(doc.querySelectorAll('#datatables thead th').length, 6);
  assert.ok(doc.querySelector('#tableresult > tr:first-child [data-session]'));
  const toggle = doc.querySelector('#tableresult [aria-controls]'),
    details = doc.getElementById(toggle.getAttribute('aria-controls'));
  assert.equal(details.hidden, true);
  toggle.click();
  assert.equal(details.hidden, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  for (const text of [
    'DOADOR-123',
    'Lista de outubro',
    '23/10/2026',
    '00:30',
    'Contato realizado',
    'Receptivo',
    'PROTO-1',
    'Ana',
  ])
    assert.ok(details.textContent.includes(text), text);
  assert.equal(doc.getElementById('sup-report-form').hidden, true);
  doc.getElementById('sup-filter-toggle').click();
  assert.equal(doc.getElementById('sup-report-form').hidden, false);
  assert.equal(doc.getElementById('sup-period-start').value, '2026-10-01');
  assert.equal(doc.getElementById('sup-period-end').value, '2026-10-23');
  dom.window.close();
});

test('auditoria usa período próprio e não herda filtros da tabela', () => {
  const { doc, calls, handlers, dom } = report();
  setPeriod(doc);
  doc.getElementById('iOper').value = 'Ana';
  doc.getElementById('btnLogins').click();
  assert.equal(calls.length, 0);
  assert.match(doc.getElementById('sup-audit-scope').textContent, /data inicial/);
  doc.getElementById('sup-audit-start').value = '2026-09-01';
  doc.getElementById('sup-audit-end').value = '2026-09-30';
  doc.getElementById('btnLogins').click();
  assert.equal(calls[0].event, 'bi-loginstoxlsx');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].payload.filters)), {
    start: '2026-09-01 00:00:00',
    end: '2026-09-30 23:59:59',
  });
  assert.equal(doc.getElementById('btnLogins').closest('.sup-results'), null);
  assert.ok(doc.getElementById('btnLogins').closest('.px-content'));
  handlers['bi-loginstoxlsx']({ url: '' });
  dom.window.close();
});
test('relatório valida datas antes de consultar e envia filtros tipados sem SQL', () => {
  const ctx = report();
  const { doc, win, calls } = ctx;
  const submit = () =>
    doc
      .getElementById('sup-report-form')
      .dispatchEvent(new win.Event('submit', { cancelable: true }));
  submit();
  assert.equal(calls.length, 0);
  assert.match(doc.getElementById('sup-filter-error').textContent, /período/);
  setPeriod(doc, '2026-02-31', '2026-03-01');
  submit();
  assert.equal(calls.length, 0);
  setPeriod(doc);
  doc.getElementById('iCEL').value = "' OR 1=1";
  submit();
  assert.equal(calls[0].event, 'bi-report1');
  assert.equal(calls[0].payload.filters.mobile, "' OR 1=1");
  assert.equal(calls[0].payload.filters.start, '2026-10-01 00:00:00');
  assert.equal(calls[0].payload.params, undefined);
  ctx.dom.window.close();
});
test('relatório escapa dados, pagina com filtros aplicados e apresenta vazio e erro sem pop-up', () => {
  const { doc, win, handlers, calls, dom } = report();
  setPeriod(doc);
  doc.getElementById('iOper').value = 'Ana';
  doc
    .getElementById('sup-report-form')
    .dispatchEvent(new win.Event('submit', { cancelable: true }));
  handlers['bi-report1']({
    requestId: calls.at(-1).payload.requestId,
    count: 21,
    reportadata: [{ nome: '<img src=x onerror=alert(1)>', sessionid: 'test-session' }],
    messages: { received: 2, sent: 3, read: 1, total: 5 },
  });
  assert.equal(doc.querySelector('#tableresult img'), null);
  assert.match(doc.querySelector('#tableresult').textContent, /<img/);
  assert.equal(doc.getElementById('mensagens-enviadas').textContent, '3');
  doc.getElementById('iOper').value = 'Outro filtro ainda não aplicado';
  doc.getElementById('sup-next').click();
  assert.equal(calls.at(-1).payload.filters.atendente, 'Ana');
  assert.equal(calls.at(-1).payload.limit, 20);
  handlers.operation_error({ event: 'bi-report1', message: 'Erro de consulta' });
  assert.equal(doc.getElementById('btnbusca').disabled, false);
  assert.match(doc.getElementById('sup-report-status').textContent, /Erro/);
  handlers['bi-report1']({
    requestId: calls.at(-1).payload.requestId,
    count: 0,
    reportadata: [],
    messages: {},
  });
  assert.equal(doc.querySelector('#tableresult').children.length, 0);
  assert.equal(doc.getElementById('btnexcel').disabled, true);
  assert.match(doc.getElementById('sup-report-status').textContent, /Nenhum atendimento/);
  dom.window.close();
});

test('resposta antiga não substitui o resultado de uma consulta mais recente', () => {
  const { doc, win, handlers, calls, dom } = report();
  const submit = () =>
    doc
      .getElementById('sup-report-form')
      .dispatchEvent(new win.Event('submit', { cancelable: true }));
  setPeriod(doc);
  submit();
  const oldId = calls.at(-1).payload.requestId;
  handlers['bi-report1']({ requestId: oldId, count: 1, reportadata: [], messages: {} });
  submit();
  const newId = calls.at(-1).payload.requestId;
  handlers['bi-report1']({ requestId: oldId, count: 99, reportadata: [], messages: {} });
  assert.equal(doc.getElementById('sup-result-count').textContent, '—');
  handlers['bi-report1']({ requestId: newId, count: 0, reportadata: [], messages: {} });
  assert.equal(doc.getElementById('sup-result-count').textContent, '0');
  dom.window.close();
});

test('histórico usa a consulta da carteira ativa para atendimentos em andamento', () => {
  const { doc, win, handlers, calls, dom } = report();
  setPeriod(doc);
  doc
    .getElementById('sup-report-form')
    .dispatchEvent(new win.Event('submit', { cancelable: true }));
  handlers['bi-report1']({
    requestId: calls.at(-1).payload.requestId,
    count: 1,
    reportadata: [{ sessionid: 'sessao-ativa', nome: 'Ana', situation: 'Atendimento' }],
    messages: {},
  });
  doc.querySelector('#tableresult button').click();
  assert.equal(calls.at(-1).event, 'bi-livehistory');
  assert.equal(calls.at(-1).payload.sessionid, 'sessao-ativa');
  dom.window.close();
});

test('datas ausentes ou invertidas identificam o campo certo sem enviar consulta', () => {
  const { doc, win, calls, dom } = report();
  const submit = () =>
    doc
      .getElementById('sup-report-form')
      .dispatchEvent(new win.Event('submit', { cancelable: true }));
  submit();
  assert.equal(doc.activeElement.id, 'sup-period-start');
  assert.equal(doc.activeElement.getAttribute('aria-invalid'), 'true');
  setPeriod(doc, '2026-10-01', '');
  submit();
  assert.equal(doc.activeElement.id, 'sup-period-end');
  assert.equal(doc.getElementById('sup-period-start').hasAttribute('aria-invalid'), false);
  setPeriod(doc, '2026-10-23', '2026-10-01');
  submit();
  assert.equal(doc.activeElement.id, 'sup-period-end');
  assert.match(doc.getElementById('sup-filter-error').textContent, /posterior/);
  assert.equal(calls.length, 0);
  doc.getElementById('sup-period-end').dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(doc.getElementById('sup-filter-error').textContent, '');
  assert.equal(doc.getElementById('sup-period-end').hasAttribute('aria-invalid'), false);
  dom.window.close();
});

test('período inclui um único dia e aceita 366 dias, rejeitando intervalo maior', () => {
  const { doc, win, calls, handlers, dom } = report();
  const submit = () =>
    doc
      .getElementById('sup-report-form')
      .dispatchEvent(new win.Event('submit', { cancelable: true }));
  setPeriod(doc, '2024-02-29', '2024-02-29');
  submit();
  assert.equal(calls.at(-1).payload.filters.start, '2024-02-29 00:00:00');
  assert.equal(calls.at(-1).payload.filters.end, '2024-02-29 23:59:59');
  handlers['bi-report1']({ requestId: calls.at(-1).payload.requestId, count: 0 });
  setPeriod(doc, '2024-01-01', '2024-12-31');
  submit();
  assert.equal(calls.length, 2);
  handlers['bi-report1']({ requestId: calls.at(-1).payload.requestId, count: 0 });
  setPeriod(doc, '2024-01-01', '2025-01-01');
  submit();
  assert.equal(calls.length, 2);
  assert.match(doc.getElementById('sup-filter-error').textContent, /366 dias/);
  assert.equal(doc.activeElement.id, 'sup-period-end');
  dom.window.close();
});

test('paginação e resultado vazio levam o foco ao resultado e sinalizam carregamento', () => {
  const { doc, win, calls, handlers, dom } = report();
  setPeriod(doc);
  doc
    .getElementById('sup-report-form')
    .dispatchEvent(new win.Event('submit', { cancelable: true }));
  assert.equal(doc.getElementById('sup-report-results').getAttribute('aria-busy'), 'true');
  handlers['bi-report1']({ requestId: calls.at(-1).payload.requestId, count: 21 });
  assert.equal(doc.activeElement.id, 'sup-results-title');
  doc.getElementById('sup-next').focus();
  doc.getElementById('sup-next').click();
  assert.equal(calls.at(-1).payload.limit, 20);
  assert.equal(doc.getElementById('sup-prev').disabled, true);
  handlers['bi-report1']({ requestId: calls.at(-1).payload.requestId, count: 0 });
  assert.equal(doc.activeElement.id, 'sup-results-title');
  assert.equal(doc.getElementById('sup-report-results').getAttribute('aria-busy'), 'false');
  assert.match(doc.getElementById('sup-report-status').textContent, /Nenhum atendimento/);
  dom.window.close();
});

test('auditoria aponta a data final e limpar filtros preserva o recorte da exportação', () => {
  const { doc, win, calls, handlers, dom } = report();
  setPeriod(doc);
  doc.getElementById('iOper').value = 'Ana';
  doc
    .getElementById('sup-report-form')
    .dispatchEvent(new win.Event('submit', { cancelable: true }));
  handlers['bi-report1']({ requestId: calls.at(-1).payload.requestId, count: 1 });
  doc.getElementById('sup-filter-toggle').click();
  doc.getElementById('sup-report-form').reset();
  assert.equal(doc.getElementById('sup-period-start').value, '');
  assert.equal(doc.getElementById('sup-dirty').hidden, false);
  doc.getElementById('btnexcel').click();
  assert.equal(calls.at(-1).payload.filters.atendente, 'Ana');
  assert.equal(calls.at(-1).payload.filters.start, '2026-10-01 00:00:00');
  handlers['bi-report1toxlsx']({ url: '' });
  doc.getElementById('sup-audit-start').value = '2026-10-24';
  doc.getElementById('sup-audit-end').value = '2026-10-01';
  doc.getElementById('btnLogins').click();
  assert.equal(doc.activeElement.id, 'sup-audit-end');
  assert.equal(doc.activeElement.getAttribute('aria-invalid'), 'true');
  assert.match(doc.getElementById('sup-audit-scope').textContent, /posterior/);
  dom.window.close();
});

test('resultado do relatório preserva o foco quando a pessoa abre o menu da conta', () => {
  const { dom, doc, calls, handlers } = report();
  setPeriod(doc);
  doc.getElementById('sup-report-form').dispatchEvent(new dom.window.Event('submit'));
  const control = doc.createElement('button');
  control.textContent = 'Menu da conta';
  doc.body.append(control);
  control.focus();
  handlers['bi-report1']({
    requestId: calls.at(-1).payload.requestId,
    count: 0,
    reportadata: [],
  });
  assert.equal(doc.activeElement, control);
  dom.window.close();
});

test('atalhos preenchem datas sem consultar e mantêm a auditoria separada do relatório', () => {
  const { dom, doc, calls } = report();
  const before = calls.length;
  doc.querySelector('[data-period-prefix="sup-period-"][data-period-days="7"]').click();
  const start = doc.getElementById('sup-period-start').value,
    end = doc.getElementById('sup-period-end').value;
  assert.equal((Date.parse(end) - Date.parse(start)) / 86400000, 6);
  assert.equal(doc.getElementById('sup-audit-start').value, '');
  doc.querySelector('[data-period-prefix="sup-audit-"][data-period-days="30"]').click();
  assert.equal(
    (Date.parse(doc.getElementById('sup-audit-end').value) -
      Date.parse(doc.getElementById('sup-audit-start').value)) /
      86400000,
    29,
  );
  assert.equal(doc.getElementById('sup-period-start').value, start);
  assert.equal(calls.length, before);
  dom.window.close();
});

test('reconexão do relatório substitui o aviso de queda sem fingir atualização dos dados', () => {
  const { dom, doc, handlers } = report();
  handlers.disconnect();
  assert.match(doc.getElementById('sup-report-status').textContent, /interrompida/);
  handlers.connect();
  assert.match(doc.getElementById('sup-report-status').textContent, /restabelecida/);
  assert.match(doc.getElementById('sup-report-status').textContent, /Consulte novamente/);
  assert.equal(doc.getElementById('sup-report-status').dataset.error, 'false');
  dom.window.close();
});
