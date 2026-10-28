'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const { JSDOM } = require('jsdom');
test('diálogo ganha rótulos e Escape cancela sem confirmar comando', async () => {
  const dom = new JSDOM(
    '<button id="trigger">Abrir</button><div id="dialog" class="modal" style="display:none"><span class="modal-header-label">Cadastro</span><span class="close-icon">×</span><input id="userNome" placeholder="Nome"><button id="cancel" class="modal-button close">Cancelar</button><button id="save" class="modal-button close">Gravar</button></div>',
    { runScripts: 'outside-only' },
  );
  const win = dom.window,
    doc = win.document;
  let saved = 0,
    cancelled = 0;
  doc.getElementById('save').addEventListener('click', () => saved++);
  doc.getElementById('cancel').addEventListener('click', () => {
    cancelled++;
    doc.getElementById('dialog').style.display = 'none';
  });
  win.eval(fs.readFileSync(path.resolve(__dirname, '../public/ui/operator/dialogs.js'), 'utf8'));
  assert.equal(doc.getElementById('dialog').getAttribute('role'), 'dialog');
  assert.equal(doc.getElementById('dialog').getAttribute('aria-label'), 'Cadastro');
  assert.equal(doc.getElementById('userNome').labels[0].textContent, 'Nome do contato');
  assert.equal(doc.querySelector('.close-icon').tagName, 'BUTTON');
  doc.getElementById('dialog').style.display = 'block';
  await new Promise((resolve) => setTimeout(resolve, 0));
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(saved, 0);
  assert.equal(cancelled, 1);
  dom.window.close();
});

function dialogStack() {
  const dom = new JSDOM(
    '<main id="main-content" tabindex="-1"></main><button id="opener">Abrir</button><div class="modal" id="first" style="display:none"><span class="modal-header-label">Primeiro</span><button id="close-first">Cancelar</button><input id="field"><button id="next">Próximo</button></div><div class="modal" id="second" style="display:none"><span class="modal-header-label">Segundo</span><button id="close-second">Cancelar</button></div>',
    { runScripts: 'outside-only', pretendToBeVisual: true },
  );
  const win = dom.window,
    doc = win.document;
  win.HTMLElement.prototype.getClientRects = function () {
    return this.hidden || this.type === 'hidden' ? [] : [{ width: 10, height: 10 }];
  };
  for (const id of ['first', 'second'])
    doc.getElementById('close-' + id).onclick = () =>
      (doc.getElementById(id).style.display = 'none');
  doc.getElementById('next').onclick = () => (doc.getElementById('second').style.display = 'block');
  win.eval(fs.readFileSync(path.resolve(__dirname, '../public/ui/operator/dialogs.js'), 'utf8'));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { dom, win, doc, settle };
}

test('diálogos sobrepostos mantêm foco no último e restauram o contexto ao fechar', async () => {
  const { dom, doc, settle } = dialogStack();
  doc.getElementById('opener').focus();
  doc.getElementById('first').style.display = 'block';
  await settle();
  assert.equal(doc.activeElement.id, 'field');
  doc.getElementById('next').focus();
  doc.getElementById('next').click();
  await settle();
  assert.equal(doc.activeElement.id, 'close-second');
  doc.getElementById('close-second').click();
  await settle();
  assert.equal(doc.activeElement.id, 'next');
  doc.getElementById('close-first').click();
  await settle();
  assert.equal(doc.activeElement.id, 'opener');
  assert.equal(doc.body.classList.contains('op-dialog-open'), false);
  dom.window.close();
});

test('Tab corrige foco externo e Escape não fecha enquanto aguarda confirmação', async () => {
  const { dom, win, doc, settle } = dialogStack();
  doc.getElementById('first').style.display = 'block';
  await settle();
  doc.getElementById('opener').focus();
  const tab = new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  doc.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, true);
  assert.equal(doc.activeElement.id, 'close-first');
  const root = doc.getElementById('first');
  root.dataset.pending = 'true';
  doc.dispatchEvent(
    new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
  assert.equal(root.style.display, 'block');
  root.querySelectorAll('button,input').forEach((e) => (e.disabled = true));
  doc.dispatchEvent(
    new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
  );
  assert.equal(doc.activeElement.id, 'first');
  dom.window.close();
});

test('origem removida devolve foco ao conteúdo e não a um elemento desconectado', async () => {
  const { dom, doc, settle } = dialogStack();
  doc.getElementById('opener').focus();
  doc.getElementById('first').style.display = 'block';
  await settle();
  doc.getElementById('opener').remove();
  doc.getElementById('close-first').click();
  await settle();
  assert.equal(doc.activeElement.id, 'main-content');
  dom.window.close();
});
