'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
async function page() {
  const dom = new JSDOM(read('public/atendente/chat.html'), {
    url: 'http://localhost/atendente/chat.html',
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(),
  });
  const win = dom.window;
  win.LMRuntime = { localTestMode: true };
  win.eval(read('public/ui/shared/theme.js'));
  win.eval(read('public/ui/shared/sidebar.js'));
  win.eval(read('public/ui/shared/header.js'));
  win.eval(read('public/ui/operator/navigation.js'));
  win.eval(read('public/features/attendance/workspace.js'));
  win.LMAttendanceWorkspace.mount();
  await new Promise((resolve) =>
    win.document.addEventListener('DOMContentLoaded', resolve, { once: true }),
  );
  return dom;
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
test('Meu trabalho mostra grupos por origem e a busca mantém as conversas no grupo original', async () => {
  const dom = await page(),
    doc = dom.window.document;
  const assigned = doc.getElementById('userAtendeList');
  const received = doc.getElementById('userRecList');
  assigned.innerHTML = '<button class="user-list-item">Maria</button>';
  received.innerHTML = '<button class="user-list-item">Joana</button>';
  await tick();
  assert.equal(assigned.closest('section').hidden, false);
  assert.equal(received.closest('section').hidden, false);
  const input = doc.getElementById('op-contact-search');
  input.value = 'Maria';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(assigned.closest('section').hidden, false);
  assert.equal(received.closest('section').hidden, true);
  assert.equal(assigned.children.length, 1);
  input.value = 'Sem correspondência';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(doc.getElementById('work-search-empty').hidden, false);
  dom.window.close();
});
test('Conta abre preferências fora do catálogo e recupera o foco ao fechar', async () => {
  const dom = await page();
  const doc = dom.window.document;
  const account = doc.querySelector('.lm-account-trigger');
  account.click();
  doc.querySelector('[data-account-options]').click();
  assert.ok(doc.body.classList.contains('op-settings-open'));
  assert.equal(doc.getElementById('sidebar').hidden, true);
  assert.equal(doc.querySelector('.op-scrim').hidden, true);
  doc.querySelector('[data-settings-close]').click();
  assert.ok(!doc.body.classList.contains('op-settings-open'));
  assert.equal(doc.activeElement, account);
  dom.window.close();
});
test('catálogo pesquisa destinos liberados pelo papel e esc devolve o foco', async () => {
  const dom = await page();
  const doc = dom.window.document;
  const trigger = doc.querySelector('[data-nav-toggle]');
  const catalogue = doc.getElementById('sidebar');
  assert.equal(catalogue.hidden, true);
  trigger.click();
  assert.equal(catalogue.hidden, false);
  const search = doc.getElementById('product-destination-search');
  search.value = 'resultados da agenda';
  search.dispatchEvent(new dom.window.Event('input'));
  const visible = [...catalogue.querySelectorAll('nav a:not([hidden])')];
  assert.deepEqual(
    visible.map((link) => link.pathname),
    ['/atendente/indicadores.html'],
  );
  doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(catalogue.hidden, true);
  assert.equal(doc.activeElement, trigger);
  dom.window.close();
});
test('interagir no diálogo preserva as preferências para devolver o foco ao acionador', async () => {
  const dom = await page(),
    doc = dom.window.document;
  doc.querySelector('[data-settings-toggle]').click();
  doc
    .getElementById('editThemeModal')
    .dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  assert.ok(doc.body.classList.contains('op-settings-open'));
  dom.window.close();
});
test('mês exibido nas mensagens usa numeração de calendário', async () => {
  const dom = await page();
  dom.window.eval(read('public/features/attendance/dates.js'));
  const commands = dom.window.LMAttendanceDates;
  assert.match(commands.dateTimeConvert('2026-10-22T10:00:00'), /22\/10$/);
  dom.window.close();
});
test('histórico usa o instante original no dia e horário e separa meses com o mesmo dia', async () => {
  const dom = await page(),
    win = dom.window;
  win.$ = require('jquery')(win);
  const area = win.document.getElementById('chatHistory');
  win.messageLeft = (text, time) => win.$('<p>').text(text + ' ' + time);
  win.messageDate = (day) => win.$('<h3>').text(day)[0].outerHTML;
  win.eval(read('public/features/attendance/dates.js'));
  win.eval(read('public/features/attendance/conversation-view.js'));
  const commands = win.LMAttendanceConversationView.create({
    elements: {},
    $: win.$,
    renderers: { messageLeft: win.messageLeft, messageDate: win.messageDate },
    cards: {},
    dates: win.LMAttendanceDates,
  });
  const logs = ['2026-09-23T10:00:00Z', '2026-10-23T10:00:00Z'].map((recordedAt) => ({
    sessionid: 'test',
    recordedAt,
    dt: '2026-11-24T02:46:00',
    msgdir: 'i',
    msgtype: 'chat',
    msgtext: 'Teste',
  }));
  commands.historyMessage([{ mobile: '5500000000001', sessionid: 'test' }], logs, 'chatHistory');
  assert.deepEqual(
    [...area.querySelectorAll('h3')].map((node) => node.textContent),
    logs.map((log) => win.LMAttendanceDates.convertDate(log.recordedAt)),
  );
  assert.equal(
    area.querySelector('p').textContent,
    'Teste ' + win.LMAttendanceDates.dateTimeConvert(logs[0].recordedAt),
  );
  dom.window.close();
});
test('reestruturação preserva controles usados pelos contratos legados, sem IDs duplicados', async () => {
  const dom = await page();
  const doc = dom.window.document;
  for (const id of JSON.parse(read('docs/operator-dom-contract.json')))
    assert.ok(doc.getElementById(id), id);
  const ids = Array.from(doc.querySelectorAll('[id]'), (element) => element.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(doc.getElementById('messageInputBox').disabled, true);
  assert.equal(doc.getElementById('buttonSignUp').disabled, true);
  dom.window.close();
});
test('seleção atualiza contexto sem comando de negócio e restaura estado ao encerrar', async () => {
  const dom = await page();
  const doc = dom.window.document;
  doc.getElementById('userAtendeList').innerHTML =
    '<button id="list5511000000000" class="user-list-item"><strong id="userInfoName5511000000000">Contato de teste</strong><span id="protocol5511000000000">P-1</span></button>';
  const conversation = doc.createElement('div');
  conversation.id = 'chat5511000000000';
  conversation.className = 'chat-body-messages';
  doc.getElementById('chatPanel').append(conversation);
  await tick();
  assert.equal(doc.getElementById('op-contact-name').textContent, 'Contato de teste');
  assert.equal(doc.getElementById('op-contact-protocol').textContent, 'P-1');
  assert.equal(doc.getElementById('messageInputBox').disabled, false);
  assert.equal(doc.getElementById('list5511000000000').getAttribute('aria-pressed'), 'true');
  const row = doc.getElementById('list5511000000000');
  const input = doc.getElementById('op-contact-search');
  input.value = 'Contato';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(doc.querySelector('.work-conversation').hidden, true);
  row.click();
  assert.equal(doc.querySelector('.work-queue').hidden, true);
  assert.equal(doc.querySelector('.work-conversation').hidden, false);
  assert.equal(doc.activeElement.id, 'userMobileSpan');
  doc.querySelector('[data-inbox-back]').click();
  assert.equal(doc.activeElement, row);
  assert.equal(input.value, 'Contato');
  assert.ok(!doc.body.classList.contains('op-conversation-view'));
  doc.getElementById('list5511000000000').click();
  assert.ok(doc.body.classList.contains('op-conversation-view'));
  conversation.remove();
  await tick();
  assert.equal(doc.getElementById('messageInputBox').disabled, true);
  assert.equal(doc.getElementById('op-contact-name').textContent, 'Nenhum contato selecionado');
  dom.window.close();
});
test('busca local mantém cartões e dados intactos e filtra novos contatos recebidos', async () => {
  const dom = await page();
  const doc = dom.window.document;
  const input = doc.getElementById('op-contact-search');
  input.value = 'ana';
  input.dispatchEvent(new dom.window.Event('input'));
  doc.getElementById('userRecList').innerHTML =
    '<button class="user-list-item">Ana</button><button class="user-list-item">José</button>';
  await tick();
  const cards = doc.querySelectorAll('.user-list-item');
  assert.equal(cards[0].hidden, false);
  assert.equal(cards[1].hidden, true);
  input.value = '';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(cards[1].hidden, false);
  assert.equal(cards[1].textContent, 'José');
  dom.window.close();
});
test('painéis fecham por Escape e devolvem foco ao acionador', async () => {
  const dom = await page();
  const doc = dom.window.document;
  doc.querySelector('.work-conversation').hidden = false;
  const trigger = doc.querySelector('[data-details-toggle]');
  trigger.click();
  assert.ok(doc.body.classList.contains('op-details-open'));
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(doc.activeElement, trigger);
  assert.equal(doc.querySelector('.op-scrim').hidden, true);
  dom.window.close();
});

test('Meu trabalho cabe em páginas curtas sem perder conversas, busca ou ações reais', async () => {
  const dom = await page();
  try {
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerHeight', { configurable: true, value: 450 });
    doc.querySelector('.op-inbox-scroll').getBoundingClientRect = () => ({ top: 240 });
    const names = Array.from({ length: 11 }, (_, index) => 'Contato ' + (index + 1));
    const list = doc.getElementById('userAtendeList');
    list.innerHTML = names
      .map(
        (name, index) =>
          '<button class="user-list-item" id="list' + index + '">' + name + '</button>',
      )
      .join('');
    await tick();
    const visible = () =>
      Array.from(list.querySelectorAll('button:not([hidden])'), (row) => row.textContent);
    const next = doc.querySelector('[data-work-page="1"]');
    assert.deepEqual(visible(), names.slice(0, 1));
    const found = [...visible()];
    for (let guard = 0; guard < 11 && next.getAttribute('aria-disabled') === 'false'; guard++) {
      next.click();
      found.push(...visible());
    }
    assert.deepEqual(found, names);
    assert.equal(doc.getElementById('usersInService').textContent, '11');
    const search = doc.getElementById('op-contact-search');
    search.value = 'Contato 10';
    search.dispatchEvent(new win.Event('input'));
    assert.deepEqual(visible(), ['Contato 10']);
    assert.ok(doc.querySelector('.work-pages').hidden);
    assert.equal(doc.querySelector('a[href^="/local-preview/conversation"]'), null);
    assert.ok(doc.getElementById('op-booking-trigger'));
    assert.ok(doc.getElementById('op-requests'));
  } finally {
    dom.window.close();
  }
});
