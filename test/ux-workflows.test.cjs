'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
function composer(user = 'user-a', saved = {}) {
  const dom = new JSDOM(
    '<textarea id="messageInputBox"></textarea><button id="sendMessageButton"><span>Enviar</span></button><p id="op-compose-status"></p><small id="op-compose-count"></small>',
    {
      url: 'http://localhost/atendente/chat.html',
      runScripts: 'outside-only',
      virtualConsole: new VirtualConsole(),
    },
  );
  const win = dom.window;
  win.sessionStorage.setItem('fkid', user);
  Object.entries(saved).forEach(([key, value]) => win.localStorage.setItem(key, value));
  win.eval(read('public/ui/operator/composer.js'));
  const input = win.document.getElementById('messageInputBox');
  return {
    dom,
    win,
    input,
    api: win.LMComposer,
    type(text) {
      input.value = text;
      input.dispatchEvent(new win.Event('input'));
    },
    saved() {
      return Object.fromEntries(
        Object.keys(win.localStorage).map((key) => [key, win.localStorage.getItem(key)]),
      );
    },
  };
}
test('rascunho sobrevive à recriação da página e fica isolado por usuário, contato e protocolo', () => {
  const first = composer();
  first.api.select('5500000000001', 'P-1');
  first.type('Olá\nPodemos conversar?');
  const saved = first.saved();
  first.dom.window.close();
  const same = composer('user-a', saved);
  same.api.select('5500000000001', 'P-1');
  assert.equal(same.input.value, 'Olá\nPodemos conversar?');
  same.api.select('5500000000001', 'P-2');
  assert.equal(same.input.value, '');
  same.api.select('5500000000002', 'P-1');
  assert.equal(same.input.value, '');
  same.dom.window.close();
  const other = composer('user-b', saved);
  other.api.select('5500000000001', 'P-1');
  assert.equal(other.input.value, '');
  other.dom.window.close();
});
test('apagar rascunho não o ressuscita ao trocar de conversa e rascunho vencido não reaparece', () => {
  const ctx = composer();
  ctx.api.select('5500000000001', 'P-1');
  ctx.type('Antigo');
  ctx.type('');
  ctx.api.select('5500000000002', 'P-2');
  ctx.api.select('5500000000001', 'P-1');
  assert.equal(ctx.input.value, '');
  const old = {
    'lm:draft:user-a:5500000000001:P-1': JSON.stringify({
      text: 'Vencido',
      updatedAt: Date.now() - 25 * 3600000,
    }),
  };
  const expired = composer('user-a', old);
  expired.api.select('5500000000001', 'P-1');
  assert.equal(expired.input.value, '');
  assert.equal(Object.keys(expired.saved()).length, 0);
  ctx.dom.window.close();
  expired.dom.window.close();
});
test('confirmação limpa somente o texto confirmado e preserva o texto digitado enquanto aguardava', () => {
  const ctx = composer();
  ctx.api.select('5500000000001', 'P-1');
  ctx.type('Primeira');
  ctx.api.sending(true);
  ctx.type('Segunda, ainda em edição');
  ctx.api.confirmed('5500000000001', 'P-1', 'Primeira');
  assert.equal(ctx.input.value, 'Segunda, ainda em edição');
  ctx.api.select('5500000000002', 'P-2');
  ctx.type('Outro contato');
  ctx.api.confirmed('5500000000001', 'P-1', 'Segunda, ainda em edição');
  assert.equal(ctx.input.value, 'Outro contato');
  ctx.api.select('5500000000001', 'P-1');
  assert.equal(ctx.input.value, '');
  ctx.dom.window.close();
});
test('Shift+Enter e composição IME não enviam; Enter envia uma vez e evita repetição de tecla', () => {
  const ctx = composer();
  let clicks = 0;
  ctx.win.document.getElementById('sendMessageButton').addEventListener('click', () => clicks++);
  for (const options of [{ shiftKey: true }, { isComposing: true }, { repeat: true }])
    ctx.input.dispatchEvent(
      new ctx.win.KeyboardEvent('keydown', { key: 'Enter', cancelable: true, ...options }),
    );
  assert.equal(clicks, 0);
  const enter = new ctx.win.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
  ctx.input.dispatchEvent(enter);
  assert.equal(clicks, 1);
  assert.equal(enter.defaultPrevented, true);
  ctx.dom.window.close();
});
test('falha do armazenamento mantém rascunho nesta aba e informa a limitação', () => {
  const ctx = composer();
  ctx.win.Storage.prototype.setItem = function () {
    throw new Error('Storage bloqueado');
  };
  ctx.api.select('5500000000001', 'P-1');
  ctx.type('Ainda existe');
  ctx.api.select('5500000000002', 'P-2');
  ctx.api.select('5500000000001', 'P-1');
  assert.equal(ctx.input.value, 'Ainda existe');
  ctx.type('Texto preservado');
  assert.match(
    ctx.win.document.getElementById('op-compose-status').textContent,
    /apenas nesta aba/,
  );
  ctx.dom.window.close();
});
test('sair da conta remove somente seus rascunhos e pagehide não os recria', async () => {
  const ctx = composer();
  ctx.api.select('5500000000001', 'P-1');
  ctx.type('Texto privado');
  ctx.win.localStorage.setItem(
    'lm:draft:user-b:5500000000002:P-2',
    JSON.stringify({ text: 'Outra conta', updatedAt: Date.now() }),
  );
  ctx.win.fetch = async () => ({ ok: true });
  ctx.win.eval(read('public/security-client.js'));
  await ctx.win.LMLogout();
  ctx.win.dispatchEvent(new ctx.win.Event('pagehide'));
  assert.equal(
    Object.keys(ctx.saved()).filter((key) => key.startsWith('lm:draft:user-a:')).length,
    0,
  );
  assert.equal(
    Object.keys(ctx.saved()).filter((key) => key.startsWith('lm:draft:user-b:')).length,
    1,
  );
  ctx.dom.window.close();
});
test('atalho da carteira usa a mesma disponibilidade do dashboard e separa sem responsável de offline', async () => {
  const handlers = {},
    events = [];
  const socket = {
    on: (name, fn) => (handlers[name] = fn),
    emit: (name, payload) => events.push({ name, payload }),
  };
  const rows = [
    { mobile: '1', fkto: 'online' },
    { mobile: '2', fkto: 'offline' },
    { mobile: '3', fkto: null },
  ];
  require('../src/realtime/reports')({
    socket,
    io: { sockets: { sockets: new Map([['a', { user: { id: 'online', perfil: 3 } }]]) } },
    modules: { conversationReads: { all: async () => rows } },
    reporting: {},
  });
  await handlers['bi-getatendein']({ presence: 'offline' });
  assert.deepEqual(JSON.parse(events[0].payload), [rows[1]]);
  assert.equal(events[1].payload.total, 3);
  events.length = 0;
  await handlers['bi-getatendein']({ presence: 'unassigned' });
  assert.deepEqual(JSON.parse(events[0].payload), [rows[2]]);
  await assert.rejects(handlers['bi-getatendein']({ presence: 'desconhecido' }), {
    code: 'VALIDATION',
  });
});
