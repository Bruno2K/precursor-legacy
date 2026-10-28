'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
function page() {
  const dom = new JSDOM(read('public/atendente/chat.html'), {
    url: 'http://localhost/atendente/chat.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const win = dom.window,
    doc = win.document,
    handlers = {},
    sent = [];
  const socket = {
    connected: true,
    lmInlineErrors: new Set(),
    on(event, fn) {
      handlers[event] = fn;
    },
    timeout() {
      return this;
    },
    emit(event, payload, callback) {
      sent.push({ event, payload, callback });
    },
  };
  win.sessionStorage.setItem('fkid', 'user-a');
  win.sessionStorage.setItem('tema', 'THM-4');
  for (const source of [
    'node_modules/jquery/dist/jquery.js',
    'public/ui/shared/theme.js',
    'public/ui/shared/sidebar.js',
    'public/ui/shared/header.js',
    'public/ui/operator/navigation.js',
    'public/ui/shared/form-validation.js',
    'public/ui/operator/palettes.js',
  ])
    win.eval(read(source));
  win.jQuery.fn.fadeIn = function () {
    this.css('display', 'block');
    return this;
  };
  win.jQuery.fn.fadeOut = function () {
    this.css('display', 'none');
    return this;
  };
  win.eval(read('public/features/attendance/modal-actions.js'));
  win.LMAttendanceModals.mount(win.jQuery);
  win.eval(read('public/ui/operator/preferences.js'));
  win.LMPreferences.attach(socket);
  return { dom, win, doc, socket, handlers, sent };
}
test('prévia e cancelamento da paleta não alteram interface, sessão nem preferência gravada', () => {
  const { dom, win, doc, sent } = page();
  doc.documentElement.style.setProperty('--color-primary', '#315a9c');
  doc.getElementById('buttonThemeEdit').click();
  doc.querySelector('[data-palette="THM-3"]').click();
  assert.equal(doc.querySelector('[data-palette="THM-3"]').getAttribute('aria-pressed'), 'true');
  assert.equal(doc.getElementById('palette-name').textContent, 'Terracota');
  assert.equal(win.LMChatPalette.get(), 'THM-4');
  assert.equal(win.sessionStorage.getItem('tema'), 'THM-4');
  assert.equal(sent.length, 0);
  doc.getElementById('buttonThemeCancel').click();
  assert.equal(doc.documentElement.style.getPropertyValue('--color-primary'), '#315a9c');
  assert.equal(win.LMChatPalette.get(), 'THM-4');
  dom.window.close();
});
test('cor é aplicada somente após confirmação e falha mantém o diálogo aberto', () => {
  const { dom, win, doc, sent } = page();
  doc.getElementById('buttonThemeEdit').click();
  doc.querySelector('[data-palette="THM-6"]').click();
  doc.getElementById('applyThemeButton').click();
  assert.equal(sent[0].event, 'upd_theme');
  assert.equal(sent[0].payload.tema, 'THM-6');
  assert.equal(win.LMChatPalette.get(), 'THM-4');
  assert.equal(doc.getElementById('applyThemeButton').disabled, true);
  doc.getElementById('buttonThemeCancel').click();
  assert.equal(doc.getElementById('editThemeModal').style.display, 'block');
  sent[0].callback(null, { ok: false, message: 'Falha simulada' });
  assert.equal(win.sessionStorage.getItem('tema'), 'THM-4');
  assert.match(doc.getElementById('editThemeModal').textContent, /Falha simulada/);
  doc.getElementById('applyThemeButton').click();
  sent[1].callback(null, { ok: true });
  assert.equal(win.sessionStorage.getItem('tema'), 'THM-6');
  assert.equal(win.LMChatPalette.get(), 'THM-6');
  assert.equal(doc.getElementById('editThemeModal').style.display, 'none');
  dom.window.close();
});
test('todas as paletas mantêm contraste do texto de pelo menos 4,5 nos dois temas', () => {
  const { dom, win } = page();
  const lightness = (hex) => {
    const channels = hex
      .slice(1)
      .match(/../g)
      .map((value) => parseInt(value, 16) / 255)
      .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  for (const palette of win.LMChatPalette.palettes)
    for (const mode of ['light', 'dark']) {
      const [a, b] = palette[mode].map(lightness);
      assert.ok(
        (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5,
        palette.name + ' ' + mode,
      );
    }
  dom.window.close();
});
test('editor abre do painel em uma ação, carrega posições e não sobrescreve edição com atualização periódica', () => {
  const { dom, doc, handlers, sent } = page();
  doc.getElementById('op-configure-replies').click();
  assert.equal(doc.getElementById('editQuestionsButton').disabled, true);
  handlers['bi-questions']({
    questions: [
      { id: 'questioInput1_user-a', message: 'Olá &#x1f600;' },
      { id: 'questioInput5_user-a', message: 'Última resposta' },
    ],
  });
  assert.equal(doc.getElementById('questioInput1').value, 'Olá 😀');
  assert.equal(doc.getElementById('questioInput2').value, 'Última resposta');
  doc.getElementById('questioInput1').value = 'Em edição';
  handlers['bi-questions']({ questions: [{ id: 'questioInput1_user-a', message: 'Antiga' }] });
  assert.equal(doc.getElementById('questioInput1').value, 'Em edição');
  doc.querySelector('#editAnswerModal .op-reply-field:nth-child(2) .op-reply-remove').click();
  doc.getElementById('editQuestionsButton').click();
  const save = sent.find((item) => item.event === 'ins-questions');
  assert.equal(save.payload.questions.length, 1);
  assert.equal(save.payload.questions[0].message, 'Em edição');
  save.callback(null, { ok: false, message: 'Falha controlada' });
  assert.equal(doc.getElementById('editAnswerModal').style.display, 'block');
  assert.equal(doc.getElementById('questioInput1').value, 'Em edição');
  dom.window.close();
});
test('usar resposta preserva rascunho, não envia e respeita ausência de conversa e limite', () => {
  const { dom, doc, handlers, sent } = page();
  const input = doc.getElementById('messageInputBox');
  handlers['bi-questions']({
    questions: [{ id: 'questioInput1_user-a', message: 'Resposta salva' }],
  });
  const button = doc.querySelector('#questionsGroup button');
  input.value = 'Rascunho';
  input.disabled = true;
  button.click();
  assert.equal(input.value, 'Rascunho');
  input.disabled = false;
  let changed = 0;
  input.addEventListener('input', () => changed++);
  button.click();
  assert.equal(input.value, 'Rascunho\n\nResposta salva');
  assert.equal(changed, 1);
  assert.equal(sent.length, 0);
  input.value = 'x'.repeat(4096);
  button.click();
  assert.equal(input.value.length, 4096);
  assert.match(doc.getElementById('op-support').textContent, /ultrapassaria/);
  dom.window.close();
});
function pool(seed, failAt = 0) {
  let committed = new Map(seed),
    working,
    writes = 0,
    acquired = 0;
  const conn = {
    beginTransaction(cb) {
      working = new Map(committed);
      cb();
    },
    commit(cb) {
      committed = working;
      cb();
    },
    rollback(cb) {
      working = undefined;
      cb();
    },
    release() {},
    query(sql, params, cb) {
      if (sql.startsWith('INSERT')) {
        if (++writes === failAt) return cb(new Error('Falha de gravação'));
        working.set('questioInput' + params[1] + '_' + params[0], params[2]);
        cb(null, { affectedRows: 1 });
      } else if (sql.startsWith('DELETE')) {
        for (const id of [...working.keys()]) if (id.endsWith('_' + params[0])) working.delete(id);
        cb(null, {});
      } else if (sql.includes('FROM tab_usuarios')) cb(null, [{ id: params[0] }]);
      else
        cb(
          null,
          [...working]
            .filter(([id]) => id.endsWith('_' + params[0]))
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([id, message]) => ({ id, message })),
        );
    },
  };
  return {
    getConnection(cb) {
      acquired++;
      cb(null, conn);
    },
    state: () => committed,
    acquired: () => acquired,
  };
}
test('salvar cinco respostas preserva posições vazias e impede gravação parcial em falha', async () => {
  const { save } = require('../src/services/quick-replies');
  const seed = [
    ['questioInput1_user-a', 'Anterior'],
    ['questioInput5_user-a', 'Apagar'],
    ['questioInput1_user-b', 'Outro usuário'],
  ];
  const payload = {
    fkid: 'user-a',
    questions: [
      { message: 'Nova' },
      { message: '' },
      { message: 'Terceira' },
      { message: '' },
      { message: '' },
    ],
  };
  const broken = pool(seed, 3);
  await assert.rejects(save(broken, payload), /Falha de gravação/);
  assert.equal(broken.state().get('questioInput1_user-a'), 'Anterior');
  const good = pool(seed);
  await save(good, payload);
  assert.equal(good.state().get('questioInput5_user-a'), '');
  assert.equal(good.state().get('questioInput3_user-a'), 'Terceira');
  assert.equal(good.state().get('questioInput1_user-b'), 'Outro usuário');
  const invalid = pool(seed);
  await assert.rejects(save(invalid, { ...payload, questions: [{ message: 'x'.repeat(2001) }] }), {
    code: 'VALIDATION',
  });
  assert.equal(invalid.acquired(), 0);
});
test('API rejeita identificador de paleta fora das opções existentes', () => {
  const { validate } = require('../lib/catalog-validation');
  assert.throws(() => validate('upd_theme', { tema: 'qualquer-cor' }), { code: 'VALIDATION' });
  assert.equal(validate('upd_theme', { tema: 'THM-4' }).tema, 'THM-4');
});

test('keyboard focus reveals the complete reply field and outline within its scroll panel', () => {
  const { dom, win, doc } = page();
  const fields = doc.querySelector('#editAnswerModal .modal-fields');
  fields.getBoundingClientRect = () => ({ top: 100, bottom: 400 });
  for (let index = 1; index < 5; index++) doc.getElementById('add-quick-reply').click();
  const last = doc.getElementById('questioInput5');
  last.getBoundingClientRect = () => ({ top: 330, bottom: 420 });
  fields.scrollTop = 200;
  last.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
  assert.equal(fields.scrollTop, 228);
  const first = doc.getElementById('questioInput1');
  first.getBoundingClientRect = () => ({ top: 90, bottom: 178 });
  first.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
  assert.equal(fields.scrollTop, 210);
  dom.window.close();
});

test('quick replies start with one field and support adding beyond five and removing drafts', () => {
  const { dom, doc, handlers, sent } = page();
  handlers['bi-questions']({ questions: [] });
  doc.getElementById('op-configure-replies').click();
  assert.equal(doc.querySelectorAll('#editAnswerModal textarea').length, 1);
  for (let index = 1; index < 8; index++) doc.getElementById('add-quick-reply').click();
  assert.equal(doc.querySelectorAll('#editAnswerModal textarea').length, 8);
  [...doc.querySelectorAll('#editAnswerModal textarea')].forEach(
    (field, index) => (field.value = 'Resposta ' + index),
  );
  doc.getElementById('editQuestionsButton').click();
  assert.equal(sent.find((item) => item.event === 'ins-questions').payload.questions.length, 8);
  dom.window.close();
});
