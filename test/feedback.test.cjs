'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const { JSDOM } = require('jsdom');
function create(file) {
  const dom = new JSDOM('<button id="trigger">Abrir</button>', {
    url: 'http://localhost/',
    runScripts: 'outside-only',
  });
  dom.window.eval(fs.readFileSync(path.resolve(__dirname, '../public/' + file), 'utf8'));
  return dom;
}
test('avisos escapam conteúdo, enfileiram mensagens e devolvem foco sem confirmar ações de negócio', async () => {
  const dom = create('feedback.js'),
    win = dom.window,
    doc = win.document;
  doc.getElementById('trigger').focus();
  const first = win.LMFeedback.notice('<img src=x onerror=alert(1)>');
  const second = win.LMFeedback.notice('Segundo aviso');
  assert.equal(doc.querySelectorAll('.lm-feedback').length, 1);
  assert.equal(doc.querySelector('.lm-feedback img'), null);
  assert.equal(
    doc.getElementById('lm-feedback-description').textContent,
    '<img src=x onerror=alert(1)>',
  );
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await first;
  assert.equal(doc.getElementById('lm-feedback-description').textContent, 'Segundo aviso');
  doc.querySelector('.lm-feedback button').click();
  await second;
  assert.equal(doc.querySelector('.lm-feedback'), null);
  assert.equal(doc.activeElement.id, 'trigger');
  win.close();
});
test('aviso sobre formulário permanece dentro do modal ativo para preservar o foco Bootstrap', async () => {
  const dom = create('feedback.js'),
    win = dom.window,
    doc = win.document;
  doc.body.className = 'lm-supervisor';
  const modal = doc.createElement('div');
  modal.className = 'modal show';
  doc.body.append(modal);
  const notice = win.LMFeedback.notice('Preencha os campos');
  assert.equal(doc.querySelector('.lm-feedback-overlay').parentElement, modal);
  doc.querySelector('.lm-feedback button').click();
  await notice;
  win.close();
});

test('ações da tabela usam colunas visíveis mesmo quando o legado inclui campos ocultos', async () => {
  const dom = new JSDOM(
    '<body class="lm-supervisor"><div class="px-content"><table><thead><tr><th>#</th><th>Nome</th><th>Deletar</th></tr></thead><tbody><tr><td style="display:none">id-interno</td><td>1</td><td>Maria</td><td><button>×</button></td></tr></tbody></table></div></body>',
    { runScripts: 'outside-only' },
  );
  dom.window.eval(fs.readFileSync(path.resolve(__dirname, '../public/table-controls.js'), 'utf8'));
  await new Promise((resolve) =>
    dom.window.document.addEventListener('DOMContentLoaded', resolve, { once: true }),
  );
  assert.equal(
    dom.window.document.querySelector('button').getAttribute('aria-label'),
    'Excluir: Maria',
  );
  dom.window.close();
});
