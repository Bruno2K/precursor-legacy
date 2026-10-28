'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.resolve(__dirname, '..');

test('todas as páginas têm idioma, zoom permitido e recursos locais existentes', () => {
  const vendor = require('../lib/browser-assets').files;
  for (const section of ['supervisor', 'atendente']) {
    for (const filename of fs
      .readdirSync(path.join(root, 'public', section))
      .filter((name) => name.endsWith('.html'))) {
      const document = new JSDOM(
        fs.readFileSync(path.join(root, 'public', section, filename), 'utf8'),
      ).window.document;
      assert.equal(document.documentElement.lang, 'pt-BR', filename);
      assert.ok(
        !document.querySelector('meta[name=viewport]').content.includes('user-scalable=no'),
        filename,
      );
      assert.ok(
        document.querySelector(
          filename === 'index.html' ? 'link[href="/login.css"]' : 'link[href="/design-system.css"]',
        ),
        filename,
      );
      for (const element of document.querySelectorAll('script[src],link[rel=stylesheet][href]')) {
        const url = new URL(
          element.src || element.href,
          'http://local/' + section + '/' + filename,
        );
        assert.equal(url.hostname, 'local', filename);
        if (['/socket.io/socket.io.js', '/runtime-config.js'].includes(url.pathname)) continue;
        if (url.pathname.startsWith('/vendor/')) {
          assert.ok(vendor[url.pathname.slice(8)], url.pathname);
          continue;
        }
        assert.ok(
          fs.existsSync(path.join(root, 'public', url.pathname)),
          filename + ': ' + url.pathname,
        );
      }
      document.defaultView.close();
    }
  }
});

test('shell fornece navegação ativa, rótulos sem aviso local sem duplicar estado do menu', async () => {
  const page = new JSDOM(
    fs.readFileSync(path.join(root, 'public/supervisor/agentes.html'), 'utf8'),
    {
      url: 'http://localhost:8085/supervisor/agentes.html',
      runScripts: 'outside-only',
      virtualConsole: new VirtualConsole(),
    },
  );
  const win = page.window;
  win.LMRuntime = { localTestMode: true };
  win.eval(fs.readFileSync(path.join(root, 'public/ui/shared/theme.js'), 'utf8'));
  win.eval(fs.readFileSync(path.join(root, 'public/ui/shared/sidebar.js'), 'utf8'));
  win.eval(fs.readFileSync(path.join(root, 'public/application-shell.js'), 'utf8'));
  await new Promise((resolve) =>
    win.document.addEventListener('DOMContentLoaded', resolve, { once: true }),
  );
  const active = win.document.querySelectorAll('.lm-sidebar a[aria-current=page]');
  assert.equal(active.length, 1);
  assert.equal(active[0].getAttribute('href'), '/supervisor/agentes.html');
  assert.equal(win.document.querySelector('.lm-environment'), null);
  assert.ok(win.document.querySelector('.lm-skip').hash);
  const button = win.document.querySelector('.lm-sidebar-mobile');
  button.click();
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  button.click();
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  for (const input of win.document.querySelectorAll('input:not([type=hidden]),select,textarea'))
    assert.ok(input.labels.length || input.getAttribute('aria-label'));
  page.window.close();
});

test('cada comando permitido tem um registrador e as antigas tentativas de autenticação são recusadas', () => {
  const { known } = require('../lib/socket-policy');
  const events = new Set(['add user', 'disconnect']);
  const socket = { on: (event) => events.add(event) };
  for (const name of ['accounts', 'campaigns', 'conversations', 'preferences', 'reports'])
    require('../src/realtime/' + name)({
      socket,
      modules: {
        accounts: {},
        catalog: {},
        campaigns: {},
        preferences: {},
        quickReplies: {},
        legacyAvailability: {},
      },
    });
  for (const event of known) assert.ok(events.has(event), event);
  assert.equal(known.has('bi-auth'), false);
  assert.equal(known.has('sentinel_message_send'), false);
});

test('close icons keep handlers and accessible labels without changing cancel buttons', async () => {
  const page = new JSDOM(
    `<body class="lm-operator"><main></main><div class="modal"><button id="icon" class="close">×</button><button id="cancel" class="close">Cancelar</button></div></body>`,
    { runScripts: 'outside-only' },
  );
  const win = page.window;
  let closed = 0;
  win.document.querySelector('#icon').addEventListener('click', () => closed++);
  win.eval(fs.readFileSync(path.join(root, 'public/application-shell.js'), 'utf8'));
  await new Promise((resolve) =>
    win.document.addEventListener('DOMContentLoaded', resolve, { once: true }),
  );
  const icon = win.document.querySelector('#icon');
  assert.ok(icon.querySelector('svg[aria-hidden="true"]'));
  assert.equal(icon.getAttribute('aria-label'), 'Fechar diálogo');
  icon.click();
  assert.equal(closed, 1);
  assert.equal(win.document.querySelector('#cancel').textContent, 'Cancelar');
  assert.equal(win.document.querySelector('#cancel').querySelector('svg'), null);
  win.close();
});
