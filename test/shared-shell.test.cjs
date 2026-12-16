'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM } = require('jsdom');
const read = (name) => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');
function page(role, user = 'user-1', saved = {}) {
  const dom = new JSDOM('<header class="op-topbar"></header><aside id="sidebar"></aside>', {
      url:
        'http://localhost/' +
        (role === 'operator' ? 'atendente/chat.html' : 'supervisor/dashboard.html'),
      runScripts: 'outside-only',
    }),
    win = dom.window;
  win.sessionStorage.setItem('fkid', user);
  for (const [key, value] of Object.entries(saved)) win.localStorage.setItem(key, value);
  win.eval(read('ui/shared/theme.js'));
  win.eval(read('ui/shared/sidebar.js'));
  win.LMSidebar.mount(win.document.getElementById('sidebar'), role);
  return dom;
}
test('os dois perfis usam o mesmo componente e controles, com menus próprios', () => {
  const operator = page('operator'),
    supervisor = page('supervisor');
  for (const dom of [operator, supervisor]) {
    const doc = dom.window.document;
    assert.equal(doc.querySelectorAll('.lm-sidebar').length, 1);
    assert.equal(doc.querySelectorAll('[data-theme-toggle]').length, 1);
    assert.ok(doc.querySelector('.lm-sidebar-collapse'));
    assert.ok(doc.querySelector('.lm-sidebar-mobile'));
    assert.equal(
      doc.querySelector('a[href="/atendente/agenda.html"]').textContent,
      'Dia da clínica',
    );
  }
  assert.deepEqual(
    Array.from(
      operator.window.document.querySelectorAll('.lm-sidebar-links a'),
      (link) => link.pathname,
    ),
    [
      '/atendente/chat.html',
      '/atendente/agenda.html',
      '/jornada',
      '/atendente/consulta.html',
      '/atendente/indicadores.html',
    ],
  );
  assert.equal(supervisor.window.document.querySelectorAll('.lm-sidebar-links a').length, 15);
  assert.ok(supervisor.window.document.querySelector('a[href="/supervisor/canal.html"]'));
  assert.equal(operator.window.document.querySelector('.lm-sidebar a[href*="supervisor"]'), null);
  assert.equal(
    supervisor.window.document.querySelector('.lm-sidebar a[aria-current]').pathname,
    '/supervisor/dashboard.html',
  );
  operator.window.close();
  supervisor.window.close();
});
test('tema persiste após reentrada e navegação, sem aplicar preferência de outro usuário', () => {
  const initial = page('operator');
  initial.window.document.querySelector('[data-theme-toggle]').click();
  assert.equal(initial.window.document.documentElement.dataset.theme, 'dark');
  assert.equal(
    initial.window.document.querySelector('[data-theme-toggle]').getAttribute('aria-checked'),
    'true',
  );
  const saved = Object.fromEntries(
    Object.keys(initial.window.localStorage).map((key) => [
      key,
      initial.window.localStorage.getItem(key),
    ]),
  );
  const next = page('supervisor', 'user-1', saved),
    other = page('supervisor', 'user-2', saved);
  assert.equal(next.window.document.documentElement.dataset.theme, 'dark');
  assert.equal(other.window.document.documentElement.dataset.theme, 'light');
  next.window.document.querySelector('[data-theme-toggle]').click();
  assert.equal(next.window.localStorage.getItem('lm:appearance:user-1'), 'light');
  for (const dom of [initial, next, other]) dom.window.close();
});
test('recolhimento é compartilhado entre áreas e o menu móvel fecha por Escape e sobreposição', () => {
  const dom = page('operator');
  dom.window.document.querySelector('.lm-sidebar-collapse').click();
  assert.equal(dom.window.localStorage.getItem('lm:sidebar:user-1'), 'collapsed');
  const next = page('supervisor', 'user-1', { 'lm:sidebar:user-1': 'collapsed' });
  assert.ok(next.window.document.body.classList.contains('lm-sidebar-collapsed'));
  const doc = next.window.document;
  doc.querySelector('.lm-sidebar-mobile').click();
  assert.equal(doc.querySelector('.lm-sidebar-scrim').hidden, false);
  assert.equal(doc.querySelector('.lm-sidebar-mobile').getAttribute('aria-expanded'), 'true');
  doc.dispatchEvent(new next.window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(doc.querySelector('.lm-sidebar-scrim').hidden, true);
  assert.equal(doc.activeElement, doc.querySelector('.lm-sidebar-mobile'));
  doc.querySelector('.lm-sidebar-mobile').click();
  doc.querySelector('.lm-sidebar-scrim').click();
  assert.ok(!doc.body.classList.contains('lm-sidebar-open'));
  dom.window.close();
  next.window.close();
});
test('troca em outra aba só altera o tema da conta correspondente', () => {
  const dom = page('operator');
  dom.window.dispatchEvent(
    new dom.window.StorageEvent('storage', { key: 'lm:appearance:other', newValue: 'dark' }),
  );
  assert.equal(dom.window.LMTheme.get(), 'light');
  dom.window.dispatchEvent(
    new dom.window.StorageEvent('storage', { key: 'lm:appearance:user-1', newValue: 'dark' }),
  );
  assert.equal(dom.window.LMTheme.get(), 'dark');
  dom.window.close();
});
test('nenhuma tela do supervisor contém notificação fictícia nem carrega sidebar antiga', () => {
  for (const name of fs
    .readdirSync(path.join(__dirname, '../public/supervisor'))
    .filter((name) => name.endsWith('.html') && name !== 'index.html')) {
    const dom = new JSDOM(read('supervisor/' + name)),
      doc = dom.window.document;
    assert.equal(doc.querySelector('.fa-bullhorn'), null, name);
    assert.equal(doc.querySelector('.px-nav'), null, name);
    assert.ok(doc.querySelector('script[src="/ui/shared/sidebar.js"]'), name);
    assert.ok(doc.querySelector('script[src="/ui/shared/theme.js"]'), name);
    dom.window.close();
  }
});

test('gestor mantém navegação completa dentro do atendimento após validação da sessão', async () => {
  const d = new JSDOM('<header class="op-topbar"></header><aside id="sidebar"></aside>', {
      url: 'http://localhost/atendente/chat.html',
      runScripts: 'outside-only',
    }),
    w = d.window;
  w.sessionStorage.setItem('fkid', 'manager');
  w.fetch = async () => ({ ok: true, json: async () => ({ id: 'manager', perfil: 1 }) });
  w.eval(read('ui/shared/sidebar.js'));
  w.LMSidebar.mount(w.document.getElementById('sidebar'), 'operator');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.document.querySelectorAll('.lm-sidebar-links a').length, 17);
  assert.ok(w.document.querySelector('.lm-sidebar-links a[href="/jornada?modo=edicao"]'));
  assert.ok(w.document.querySelector('.lm-sidebar-links a[href="/jornada?modo=fila"]'));
  assert.ok(w.document.querySelector('a[href="/atendente/agenda.html"]'));
  assert.equal(w.document.querySelector('[aria-current="page"]').pathname, '/atendente/chat.html');
  assert.equal(w.document.querySelectorAll('.lm-sidebar-group').length, 4);
  assert.ok(w.document.querySelector('a[href="/supervisor/dashboard.html"]'));
  w.close();
});

test('explicit login theme overrides an older preference once, then stays per user', () => {
  for (const choice of ['light', 'dark']) {
    const dom = new JSDOM('', { url: 'http://localhost', runScripts: 'outside-only' }),
      w = dom.window;
    w.sessionStorage.setItem('fkid', '42');
    w.localStorage.setItem('lm:appearance:42', choice === 'light' ? 'dark' : 'light');
    w.sessionStorage.setItem('lm:appearance:login', choice);
    w.eval(read('ui/shared/theme.js'));
    assert.equal(w.document.documentElement.dataset.theme, choice);
    assert.equal(w.localStorage.getItem('lm:appearance:42'), choice);
    assert.equal(w.sessionStorage.getItem('lm:appearance:login'), null);
    w.LMTheme.set(choice === 'light' ? 'dark' : 'light');
    assert.equal(w.localStorage.getItem('lm:entry-appearance'), w.LMTheme.get());
    w.close();
  }
});

test('destinos têm título acessível, busca sem acento e ações fora dos resultados', () => {
  const dom = page('supervisor');
  const doc = dom.window.document;
  const trigger = doc.querySelector('.lm-sidebar-mobile');
  trigger.click();
  const dialog = doc.querySelector('#sidebar');
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(
    doc.getElementById(dialog.getAttribute('aria-labelledby')).textContent,
    'Todos os destinos',
  );
  assert.equal(doc.activeElement, dialog.querySelector('.lm-sidebar-close'));
  const search = doc.querySelector('#product-destination-search');
  search.value = 'clinica';
  search.dispatchEvent(new dom.window.Event('input'));
  const matches = [...dialog.querySelectorAll('.lm-sidebar-links a:not([hidden])')];
  assert.deepEqual(
    matches.map((link) => link.textContent),
    ['Dia da clínica', 'Regras da clínica'],
  );
  search.value = 'sem destino cadastrado';
  search.dispatchEvent(new dom.window.Event('input'));
  assert.equal(dialog.querySelector('[role=status]').hidden, false);
  assert.ok(!dialog.querySelector('.lm-sidebar-footer').hidden);
  dialog.querySelector('.lm-sidebar-close').click();
  assert.equal(doc.activeElement, trigger);
  trigger.click();
  assert.equal(search.value, '');
  assert.equal(dialog.querySelector('[role=status]').hidden, true);
  dom.window.close();
});

test('barra lateral reflete o perfil e mantém a preferência ao trocar de área', () => {
  const operator = page('operator');
  const manager = page('supervisor');
  const document = manager.window.document;
  const rail = document.querySelector('.lm-product-rail');
  const toggle = rail.querySelector('button');
  assert.equal(rail.querySelectorAll('nav a').length, 15);
  assert.equal(rail.querySelectorAll('[aria-current=page]').length, 1);
  const config = rail.querySelector('[data-route="/atendente/agenda.html?tarefa=configuracao"]');
  assert.equal(config, null);
  assert.ok(rail.querySelector('[data-route="/supervisor/regras.html"]'));
  assert.equal(
    operator.window.document.querySelector('.lm-rail-links [href*="configuracao"]'),
    null,
  );
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(toggle.getAttribute('aria-label'), 'Expandir barra lateral');
  const reopened = page('supervisor', 'user-1', { 'lm:sidebar:user-1': 'collapsed' });
  assert.equal(
    reopened.window.document.querySelector('.lm-rail-toggle').getAttribute('aria-expanded'),
    'false',
  );
  toggle.click();
  assert.equal(manager.window.localStorage.getItem('lm:sidebar:user-1'), 'expanded');
  for (const dom of [operator, manager, reopened]) dom.window.close();
});
