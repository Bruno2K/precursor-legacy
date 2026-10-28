const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
function avatar() {
  const d = new JSDOM(read('public/atendente/chat.html'), {
    url: 'http://localhost/atendente/chat.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const w = d.window,
    doc = w.document,
    sent = [];
  w.sessionStorage.setItem('fkid', 'user-a');
  w.sessionStorage.setItem('avatar', 'AVT-1');
  for (const f of [
    'node_modules/jquery/dist/jquery.js',
    'public/ui/shared/theme.js',
    'public/ui/shared/sidebar.js',
    'public/ui/shared/header.js',
    'public/ui/operator/navigation.js',
  ])
    w.eval(read(f));
  w.jQuery.fn.fadeIn = function () {
    this.css('display', 'block');
    return this;
  };
  w.jQuery.fn.fadeOut = function () {
    this.css('display', 'none');
    return this;
  };
  w.eval(read('public/features/attendance/modal-actions.js'));
  w.LMAttendanceModals.mount(w.jQuery);
  w.eval(read('public/ui/operator/avatar.js'));
  const socket = {
    connected: true,
    lmInlineErrors: new Set(),
    timeout() {
      return this;
    },
    emit(event, payload, callback) {
      sent.push({ event, payload, callback });
    },
  };
  w.LMAvatar.attach(socket);
  return { w, doc, sent, socket };
}
test('avatar preview and cancel do not mutate the account or persist any selection', () => {
  const { w, doc, sent } = avatar();
  doc.querySelector('.engrenagem-icon').click();
  doc.querySelector('[data-avatar="AVT-3"]').click();
  assert.match(doc.getElementById('lm-avatar-preview').src, /AVT-3.png$/);
  assert.equal(doc.querySelectorAll('[data-avatar][aria-pressed="true"]').length, 1);
  assert.equal(w.sessionStorage.getItem('avatar'), 'AVT-1');
  assert.match(doc.getElementById('user-profile-pic').src, /AVT-1.png$/);
  doc.querySelector('#avatarModal .close').click();
  assert.equal(sent.length, 0);
  w.close();
});
test('avatar applies only after acknowledgement and failed saves preserve the selection', () => {
  const { w, doc, sent } = avatar();
  doc.querySelector('.engrenagem-icon').click();
  doc.querySelector('[data-avatar="AVT-4"]').click();
  doc.getElementById('lm-avatar-save').click();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].event, 'upd_avatar');
  assert.equal(sent[0].payload.avatar, 'AVT-4');
  assert.equal(w.sessionStorage.getItem('avatar'), 'AVT-1');
  doc.getElementById('lm-avatar-save').click();
  assert.equal(sent.length, 1);
  sent[0].callback(null, { ok: false, message: 'Falha no banco' });
  assert.equal(w.sessionStorage.getItem('avatar'), 'AVT-1');
  assert.match(doc.querySelector('.lm-avatar-status').textContent, /Falha no banco/);
  assert.equal(doc.querySelector('[data-avatar="AVT-4"]').getAttribute('aria-pressed'), 'true');
  doc.getElementById('lm-avatar-save').click();
  sent[1].callback(null, { ok: true });
  assert.equal(w.sessionStorage.getItem('avatar'), 'AVT-4');
  assert.match(doc.getElementById('user-profile-pic').src, /AVT-4.png$/);
  w.close();
});
test('offline avatar save does not emit; keyboard moves across the grid without saving', () => {
  const { w, doc, sent, socket } = avatar();
  doc.querySelector('.engrenagem-icon').click();
  doc
    .querySelector('[data-avatar="AVT-1"]')
    .dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(doc.activeElement.dataset.avatar, 'AVT-4');
  socket.connected = false;
  doc.getElementById('lm-avatar-save').click();
  assert.equal(sent.length, 0);
  assert.equal(w.sessionStorage.getItem('avatar'), 'AVT-1');
  assert.match(doc.querySelector('.lm-avatar-status').textContent, /Sem conexão/);
  w.close();
});
function calendar() {
  const d = new JSDOM(
    '<body class="lm-operator"><main class="op-history"><label>Data inicial<input type="date" id="dateSearch" aria-describedby="help"></label><p id="help">Período da consulta</p></main></body>',
    {
      url: 'http://localhost',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      virtualConsole: new VirtualConsole(),
    },
  );
  const w = d.window;
  for (const f of [
    'node_modules/flatpickr/dist/flatpickr.js',
    'node_modules/flatpickr/dist/l10n/pt.js',
    'public/ui/operator/calendar.js',
  ])
    w.eval(read(f));
  return w;
}
test('calendar presents Portuguese dates while preserving ISO filter values and change events', () => {
  const w = calendar(),
    input = w.document.getElementById('dateSearch'),
    picker = input._flatpickr;
  let changed = 0;
  input.addEventListener('change', () => changed++);
  picker.setDate('2026-10-26', true);
  assert.equal(input.value, '2026-10-26');
  assert.equal(picker.altInput.value, '26/10/2026');
  assert.equal(picker.altInput.getAttribute('aria-label'), 'Data inicial');
  assert.equal(picker.altInput.getAttribute('aria-describedby'), 'help');
  assert.equal(changed, 1);
  picker.open();
  assert.equal(picker.altInput.getAttribute('aria-expanded'), 'true');
  picker.calendarContainer.querySelector('.lm-calendar-footer button:last-child').click();
  assert.equal(input.value, '');
  assert.equal(picker.altInput.value, '');
  assert.equal(picker.altInput.getAttribute('aria-expanded'), 'false');
  picker.destroy();
  w.close();
});
test('native date field remains usable when the optional calendar script is unavailable', () => {
  const d = new JSDOM('<main class="op-history"><input type="date" id="dateSearch"></main>', {
    runScripts: 'outside-only',
  });
  d.window.eval(read('public/ui/operator/calendar.js'));
  assert.equal(d.window.document.querySelector('input').type, 'date');
  d.window.close();
});
test('clock and delivery statuses use one footer and never label an unknown state as read', () => {
  const d = new JSDOM('<main></main>', { url: 'http://localhost', runScripts: 'outside-only' }),
    w = d.window;
  w.eval(read('public/security-client.js'));
  w.eval(read('public/features/attendance/messages.js'));
  const root = w.document.querySelector('main');
  for (const [ack, label] of [
    [undefined, 'Aguardando envio'],
    [1, 'Enviada'],
    [2, 'Entregue'],
    [3, 'Lida'],
    [4, 'Aguardando envio'],
  ]) {
    root.innerHTML = w.LMMessageRenderers.messageRight('Teste', '09:42', ack, 'Você');
    const status = root.querySelector('.lm-message-receipt');
    assert.equal(status.getAttribute('aria-label'), label);
    assert.equal(
      status
        .closest('.lm-message-footer')
        .querySelector('.chat-body-messages-block-right-time')
        .textContent.trim(),
      '09:42',
    );
    assert.equal(status.querySelector('svg').getAttribute('viewBox'), '0 0 24 24');
  }
  w.close();
});
