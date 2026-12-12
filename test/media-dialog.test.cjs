'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
function setup() {
  const dom = new JSDOM(read('public/atendente/chat.html'), {
    url: 'http://localhost/atendente/chat.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const w = dom.window,
    doc = w.document;
  doc.querySelectorAll('.modal').forEach((e) => {
    e.style.display = 'none';
  });
  w.HTMLElement.prototype.getClientRects = function () {
    return this.closest('.modal')?.style.display === 'none' ? [] : [{ width: 44, height: 44 }];
  };
  w.eval(read('node_modules/jquery/dist/jquery.js'));
  w.jQuery.fx.off = true;
  w.currentUserMobile = '5500000000001';
  const commands = [];
  w.socket = { connected: true, emit: (...args) => commands.push(args) };
  w.eval(read('public/ui/operator/media-dialog.js'));
  w.eval(read('public/ui/operator/dialogs.js'));
  w.eval(read('public/features/attendance/modal-actions.js'));
  w.LMAttendanceModals.mount(w.jQuery);
  w.eval(read('public/features/attendance/actions.js'));
  w.LMAttendanceActions.mount({
    state: { selectedMobile: '5500000000001' },
    socket: w.socket,
    agent: { id: 'test' },
    $: w.jQuery,
    commands: {},
    mediaDialog: w.LMMediaDialog,
    dates: {},
    renderers: {},
  });
  return { dom, w, doc, commands };
}
test('cada cartão do modal abre o seletor original correto sem enviar ou trocar o tipo', () => {
  const { dom, doc, commands } = setup();
  for (const [button, input] of [
    ['insertImage', 'imageInput'],
    ['insertVideo', 'videoInput'],
    ['insertAudio', 'audioInput'],
    ['insertDoc', 'docInput'],
  ]) {
    const clicks = [];
    const listeners = [];
    for (const id of ['imageInput', 'videoInput', 'audioInput', 'docInput']) {
      const element = doc.getElementById(id),
        handler = () => clicks.push(id);
      element.addEventListener('click', handler);
      listeners.push([element, handler]);
    }
    doc.getElementById(button).click();
    assert.ok(clicks.length);
    assert.ok(clicks.every((id) => id === input));
    listeners.forEach(([element, handler]) => element.removeEventListener('click', handler));
  }
  assert.equal(commands.length, 0);
  assert.equal(doc.getElementById('videoInput').accept, 'video/mp4');
  dom.window.close();
});
test('modal mostra o contato como texto seguro e explica corretamente o envio automático ou bloqueado', () => {
  const { dom, w, doc } = setup();
  doc.getElementById('userMobileSpan').textContent = '<img src=x> Pessoa';
  w.LMMediaDialog.prepare();
  assert.match(doc.getElementById('lm-media-recipient').textContent, /<img src=x> Pessoa/);
  assert.equal(doc.querySelector('#lm-media-recipient img'), null);
  assert.match(doc.getElementById('lm-media-flow').textContent, /automaticamente/);
  w.LMRuntime = { localTestMode: true };
  w.LMMediaDialog.prepare();
  assert.match(doc.getElementById('lm-media-flow').textContent, /desativados/);
  assert.equal(doc.getElementById('mediaModal').getAttribute('aria-labelledby'), 'lm-media-title');
  dom.window.close();
});
test('abrir anexos coloca foco na primeira opção e cancelar retorna ao clipe sem emitir comandos', async () => {
  const { dom, w, doc, commands } = setup();
  doc.querySelector('.work-conversation').hidden = false;
  const trigger = doc.getElementById('attachMediaButton');
  trigger.focus();
  trigger.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(doc.activeElement.id, 'insertImage');
  doc.querySelector('.lm-media-cancel').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(doc.getElementById('mediaModal').style.display, 'none');
  assert.equal(doc.activeElement, trigger);
  assert.equal(commands.length, 0);
  dom.window.close();
});
