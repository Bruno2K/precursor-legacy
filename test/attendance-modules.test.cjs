'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
function fixture() {
  const dom = new JSDOM(read('public/atendente/chat.html'), {
    url: 'http://localhost/atendente/chat.html',
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(),
  });
  const w = dom.window;
  w.eval(read('node_modules/jquery/dist/jquery.js'));
  w.jQuery.fx.off = true;
  w.HTMLElement.prototype.scrollBy = function () {};
  for (const file of [
    'modal-actions',
    'dates',
    'contact-cards',
    'messages',
    'commands',
    'conversation-view',
    'actions',
    'events',
    'recording',
  ]) {
    if (file === 'contact-cards') w.eval(read('public/security-client.js'));
    w.eval(read('public/features/attendance/' + file + '.js'));
  }
  const listeners = new Map(),
    sent = [];
  const socket = {
    connected: true,
    on: (event, handler) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(handler);
    },
    off: (event, handler) => listeners.get(event)?.delete(handler),
    emit: (...args) => sent.push(args),
  };
  const $ = w.jQuery,
    state = { selectedMobile: '', canSwitchConversation: true };
  const elements = {
    atendeUsersDisplay: $('#userAtendeList'),
    inUsersDisplay: $('#userRecList'),
    outUsersDisplay: $('#userAtvList'),
    chatScreen: $('#chatPanel'),
    chatDefault: $('#chatDefault'),
  };
  const deps = {
    state,
    socket,
    agent: { id: '7', name: 'Operador' },
    elements,
    $,
    security: w.LMSecurity,
    renderers: w.LMMessageRenderers,
    cards: w.LMContactCards,
    dates: w.LMAttendanceDates,
    composer: { select() {}, save() {}, sending() {}, notice() {}, confirmed() {} },
  };
  const commands = w.LMAttendanceCommands.create(deps);
  const view = w.LMAttendanceConversationView.create(deps);
  function contact(mobile) {
    $('#userAtendeList').append(w.LMContactCards.userListDiv(mobile, '', '', 'P-1', 'Contato'));
    $('#chatPanel').append(w.LMContactCards.userChatDiv(mobile));
  }
  function receive(event, payload) {
    return Promise.all([...(listeners.get(event) || [])].map((handler) => handler(payload)));
  }
  return { dom, w, $, deps, commands, view, state, socket, sent, listeners, contact, receive };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
test('fábricas de comandos isolam seleção e respeitam bloqueio de gravação', () => {
  const f = fixture();
  try {
    f.contact('5511000000001');
    f.contact('5511000000002');
    const state2 = { selectedMobile: '', canSwitchConversation: true };
    const other = f.w.LMAttendanceCommands.create({ ...f.deps, state: state2 });
    f.commands.openChat('list5511000000001');
    assert.equal(f.state.selectedMobile, '5511000000001');
    assert.equal(state2.selectedMobile, '');
    other.openChat('5511000000002');
    assert.equal(state2.selectedMobile, '5511000000002');
    assert.equal(f.state.selectedMobile, '5511000000001');
    f.state.canSwitchConversation = false;
    f.commands.openChat('list5511000000002');
    assert.equal(f.state.selectedMobile, '5511000000001');
    assert.equal(f.w.currentUserMobile, undefined);
    assert.equal(f.w.messageRight, undefined);
    assert.equal(f.w.userListDiv, undefined);
  } finally {
    f.dom.window.close();
  }
});
test('ACK de texto atualiza a conversa original após trocar seleção', async () => {
  const f = fixture();
  try {
    f.contact('5511000000001');
    f.contact('5511000000002');
    f.state.selectedMobile = '5511000000001';
    const confirmed = [];
    const dispose = f.w.LMAttendanceActions.mount({
      ...f.deps,
      commands: f.commands,
      composer: { ...f.deps.composer, confirmed: (...args) => confirmed.push(args) },
    });
    f.$('#messageInputBox').val('Mensagem de teste');
    f.$('#sendMessageButton').trigger('click');
    const request = f.sent.find(([event]) => event === 'send_chat');
    assert.equal(request[1].mobile, '5511000000001');
    f.state.selectedMobile = '5511000000002';
    request[2]({ ok: true });
    await tick();
    assert.match(f.$('#chat5511000000001').text(), /Mensagem de teste/);
    assert.doesNotMatch(f.$('#chat5511000000002').text(), /Mensagem de teste/);
    assert.equal(confirmed[0][0], '5511000000001');
    dispose();
  } finally {
    f.dom.window.close();
  }
});
test('falha de ACK preserva texto e reutiliza chave na repetição; desmontagem cancela espera', async () => {
  const f = fixture();
  try {
    f.contact('5511000000001');
    f.state.selectedMobile = '5511000000001';
    const dispose = f.w.LMAttendanceActions.mount({ ...f.deps, commands: f.commands });
    f.$('#messageInputBox').val('Preservar');
    f.$('#sendMessageButton').trigger('click');
    const first = f.sent.find(([event]) => event === 'send_chat');
    first[2]({ ok: false });
    await tick();
    assert.equal(f.$('#messageInputBox').val(), 'Preservar');
    assert.equal(f.$('#chat5511000000001').text().trim(), '');
    f.$('#sendMessageButton').trigger('click');
    const second = f.sent.filter(([event]) => event === 'send_chat')[1];
    assert.equal(second[1].clientMessageId, first[1].clientMessageId);
    dispose();
    second[2]({ ok: true });
    await tick();
    assert.equal(f.$('#chat5511000000001').text().trim(), '');
    const count = f.sent.length;
    f.$('#filaButton').trigger('click');
    assert.equal(f.sent.length, count);
  } finally {
    f.dom.window.close();
  }
});
test('encerrar só exibe sucesso após evento do servidor e não limpa outra seleção', async () => {
  const f = fixture();
  try {
    f.contact('5511000000001');
    f.contact('5511000000002');
    f.state.selectedMobile = '5511000000001';
    f.$('#interactionEndedModal').hide();
    f.$('#endOptions').append('<option value="1">Concluído</option>').val('1');
    f.$('#endFormcodigoDoador').val('123');
    const disposeActions = f.w.LMAttendanceActions.mount({ ...f.deps, commands: f.commands });
    const disposeEvents = f.w.LMAttendanceEvents.mount({
      ...f.deps,
      commands: f.commands,
      view: f.view,
    });
    f.$('#confirmEnd').trigger('click');
    assert.equal(f.$('#interactionEndedModal').css('display'), 'none');
    assert.ok(f.sent.some(([name]) => name === 'bi-close_chat'));
    f.state.selectedMobile = '5511000000002';
    await f.receive('bi-close_chat', { mobile: '5511000000001' });
    assert.equal(f.state.selectedMobile, '5511000000002');
    assert.equal(f.$('#chat5511000000001').length, 0);
    assert.notEqual(f.$('#interactionEndedModal').css('display'), 'none');
    await f.receive('bi-transferRemove', { mobile: '5511000000002' });
    assert.equal(f.state.selectedMobile, '');
    disposeActions();
    disposeEvents();
  } finally {
    f.dom.window.close();
  }
});
test('eventos sincronizam socket já conectado, atualizam presença e liberam listeners e polling', async () => {
  const f = fixture();
  try {
    let active = new Set(),
      sequence = 0;
    f.w.setInterval = () => {
      active.add(++sequence);
      return sequence;
    };
    f.w.clearInterval = (id) => active.delete(id);
    const mount = () =>
      f.w.LMAttendanceEvents.mount({ ...f.deps, commands: f.commands, view: f.view });
    const dispose = mount();
    assert.equal(active.size, 1);
    assert.ok(f.sent.some(([event]) => event === 'bi-atendein'));
    await f.receive(
      'sentinel_clients_alive',
      JSON.stringify([
        { fkid: '7', fkname: 'Eu' },
        { fkid: '8', fkname: 'Disponível' },
      ]),
    );
    assert.equal(f.$('#atendentesOnline option').length, 2);
    await f.receive('sentinel_clients_alive', '[]');
    assert.equal(f.$('#atendentesOnline option').length, 1);
    f.w.dispatchEvent(new f.w.Event('pagehide'));
    assert.equal(active.size, 0);
    f.w.dispatchEvent(new f.w.Event('pageshow'));
    assert.equal(active.size, 1);
    dispose();
    assert.equal(active.size, 0);
    assert.ok([...f.listeners.values()].every((handlers) => handlers.size === 0));
    f.w.dispatchEvent(new f.w.Event('pageshow'));
    assert.equal(active.size, 0);
    const dispose2 = mount();
    assert.equal(f.listeners.get('receive_chat').size, 1);
    dispose2();
  } finally {
    f.dom.window.close();
  }
});
test('lista de chamadas usa dados e delegação, sem executar telefone como JavaScript', async () => {
  const f = fixture();
  try {
    let table;
    f.$.fn.dataTable = function (options) {
      table = options;
      return this;
    };
    f.w.DataTable = { render: { text: () => () => '' } };
    const a = f.w.LMAttendanceActions.mount({ ...f.deps, commands: f.commands });
    const e = f.w.LMAttendanceEvents.mount({ ...f.deps, commands: f.commands, view: f.view });
    const mobile = '5511" onclick="alert(1)';
    await f.receive('bi-mailativo', JSON.stringify([{ nome: 'Pessoa', mobile }]));
    f.$('#table_id').html('<tbody><tr><td>' + table.data[0][4] + '</td></tr></tbody>');
    const button = f.w.document.querySelector('[data-call-mobile]');
    assert.equal(button.getAttribute('onclick'), null);
    assert.equal(button.dataset.callMobile, mobile);
    button.click();
    assert.equal(f.sent.find(([event]) => event === 'bi-atendemail')[1].mobile, mobile);
    a();
    e();
  } finally {
    f.dom.window.close();
  }
});
test('histórico normaliza anexos legados sem alterar o payload recebido', () => {
  const f = fixture();
  try {
    const logs = [
      {
        sessionid: 's',
        recordedAt: '2026-10-27T12:00:00Z',
        msgdir: 'i',
        msgtype: 'chat',
        msgtext: '{"mime_type":"application/pdf","file":"https://filemanager.gupshup.io/a.pdf"}',
      },
    ];
    const original = JSON.stringify(logs);
    f.view.historyMessage([{ mobile: '5511000000001', sessionid: 's' }], logs, 'chatHistory');
    assert.equal(JSON.stringify(logs), original);
    assert.ok(f.$('#chatHistory a').length);
  } finally {
    f.dom.window.close();
  }
});
test('composição inicia só uma vez e conecta seleção de cartões e gravação ao mesmo estado', async () => {
  const f = fixture();
  try {
    f.w.eval(read('public/features/attendance/workspace.js'));
    f.w.sessionStorage.setItem('fkid', '7');
    f.w.sessionStorage.setItem('fkname', 'Operador');
    f.w.LMTransport = { getSocket: () => f.socket };
    f.w.LMRuntime = { localTestMode: true };
    let attached = 0,
      options;
    f.w.LMAudioRecorder = {
      attach: (value) => {
        attached++;
        options = value;
      },
    };
    f.w.LMComposer = f.deps.composer;
    f.w.eval(read('public/features/attendance/application.js'));
    f.w.LMAttendanceApplication.start();
    f.w.LMAttendanceApplication.start();
    await tick();
    assert.equal(attached, 1);
    assert.equal(f.listeners.get('receive_chat').size, 1);
    f.contact('5511000000001');
    f.contact('5511000000002');
    f.w.document.getElementById('list5511000000001').click();
    assert.equal(
      f.w.document.getElementById('chat5511000000001').classList.contains('closedChat'),
      false,
    );
    options.lock(true);
    f.w.document.getElementById('list5511000000002').click();
    assert.equal(
      f.w.document.getElementById('chat5511000000002').classList.contains('closedChat'),
      true,
    );
    options.lock(false);
    f.w.document.getElementById('list5511000000002').click();
    assert.equal(
      f.w.document.getElementById('chat5511000000002').classList.contains('closedChat'),
      false,
    );
    assert.equal(f.w.attendanceState, undefined);
    assert.equal(f.w.socket, undefined);
  } finally {
    f.dom.window.close();
  }
});
test('horário de mensagem de outro mês mantém a data mesmo no mesmo dia do mês', () => {
  const f = fixture();
  try {
    const now = new Date();
    const previous = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate(), 10, 30);
    assert.match(
      f.w.LMAttendanceDates.dateTimeConvert(previous),
      new RegExp(' ' + previous.getDate() + '/' + (previous.getMonth() + 1) + '$'),
    );
  } finally {
    f.dom.window.close();
  }
});
