'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
function page(
  area = 'atendente',
  fetcher = async () => ({ ok: false, status: 401, json: async () => ({ response: 0 }) }),
  setup = () => {},
) {
  const dom = new JSDOM(read('public/' + area + '/index.html'), {
    url: 'http://localhost/' + area + '/index.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const win = dom.window,
    doc = win.document,
    calls = [];
  win.fetch = async (...args) => {
    calls.push(args);
    return fetcher(...args);
  };
  setup(win);
  win.eval(read('public/login.js'));
  const submit = () =>
    doc
      .getElementById('login-form')
      .dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  const fill = () => {
    doc.getElementById('iusuario').value = '  usuario.local  ';
    doc.getElementById('isenha').value = ' Senha fictícia 123 ';
  };
  return { dom, win, doc, calls, submit, fill };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
test('entrada valida campos, informa o erro associado e não faz requisição vazia', () => {
  const p = page();
  p.submit();
  assert.equal(p.calls.length, 0);
  assert.equal(p.doc.activeElement.id, 'iusuario');
  for (const id of ['iusuario', 'isenha']) {
    const field = p.doc.getElementById(id);
    assert.equal(field.getAttribute('aria-invalid'), 'true');
    assert.ok(!p.doc.getElementById(field.getAttribute('aria-describedby')).hidden);
  }
  p.dom.window.close();
});
test('pedido pendente bloqueia repetição e troca de área, depois preserva os campos na recusa', async () => {
  let finish;
  const p = page('supervisor', () => new Promise((resolve) => (finish = resolve)));
  p.fill();
  p.doc.getElementById('entry-show-password').click();
  assert.equal(p.doc.getElementById('isenha').type, 'text');
  p.submit();
  p.submit();
  assert.equal(p.calls.length, 1);
  assert.equal(p.doc.getElementById('isenha').type, 'password');
  assert.equal(p.doc.getElementById('btnlogin').disabled, true);
  const click = new p.win.MouseEvent('click', { bubbles: true, cancelable: true });
  p.doc.querySelector('.entry-areas a').dispatchEvent(click);
  assert.equal(click.defaultPrevented, true);
  const payload = JSON.parse(p.calls[0][1].body);
  assert.equal(payload.fkname, 'usuario.local');
  assert.equal(payload.fkpass, ' Senha fictícia 123 ');
  assert.equal(payload.app, 2);
  finish({ ok: false, status: 401, json: async () => ({ response: 0 }) });
  await tick();
  assert.equal(p.doc.getElementById('btnlogin').disabled, false);
  assert.equal(p.doc.getElementById('isenha').value, ' Senha fictícia 123 ');
  assert.equal(p.doc.activeElement.id, 'login-error');
  p.dom.window.close();
});
test('entrada diferencia credenciais, limite de tentativas, redefinição e indisponibilidade', async () => {
  for (const [status, error, pattern] of [
    [401, 'UNAUTHENTICATED', /área de acesso/],
    [429, 'RATE_LIMIT', /Aguarde/],
    [403, 'PASSWORD_RESET_REQUIRED', /redefinida pela gestão/],
    [503, 'SERVICE_UNAVAILABLE', /temporariamente indisponível/],
  ]) {
    const p = page('atendente', async () => ({
      ok: false,
      status,
      json: async () => ({ response: 0, error }),
    }));
    p.fill();
    p.submit();
    await tick();
    assert.match(p.doc.getElementById('login-error').textContent, pattern);
    assert.equal(p.doc.getElementById('login-status').textContent, '');
    p.dom.window.close();
  }
});
test('resposta inválida e falta de rede permitem recuperação sem expor erro técnico', async () => {
  for (const fetcher of [
    async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw Error('HTML interno');
      },
    }),
    async () => {
      throw Error('network debug secreto');
    },
  ]) {
    const p = page('atendente', fetcher);
    p.fill();
    p.submit();
    await tick();
    assert.equal(p.doc.getElementById('btnlogin').disabled, false);
    assert.equal(p.doc.getElementById('login-error').hidden, false);
    assert.doesNotMatch(p.doc.getElementById('login-error').textContent, /debug|HTML interno/);
    p.dom.window.close();
  }
});
test('armazenamento opcional bloqueado não transforma autenticação confirmada em falha', async () => {
  const p = page(
    'atendente',
    async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        response: 1,
        id: 'user-1',
        nome: 'Teste',
        tema: 'THM-4',
        avatar: 'AVT-1',
      }),
    }),
    (win) =>
      Object.defineProperty(win, 'localStorage', {
        get() {
          throw Error('blocked');
        },
      }),
  );
  p.fill();
  p.submit();
  await tick();
  assert.equal(p.win.sessionStorage.getItem('fkid'), 'user-1');
  assert.equal(p.doc.getElementById('login-error').hidden, true);
  assert.equal(p.win.sessionStorage.getItem('senha'), null);
  assert.equal(p.win.sessionStorage.getItem('password'), null);
  p.dom.window.close();
});
test('sessão indisponível impede tentativa e explica como recuperar o acesso', () => {
  const p = page('atendente', undefined, (win) =>
    Object.defineProperty(win, 'sessionStorage', {
      get() {
        throw Error('blocked');
      },
    }),
  );
  p.fill();
  p.submit();
  assert.equal(p.calls.length, 0);
  assert.match(p.doc.getElementById('login-error').textContent, /armazenamento da sessão/);
  p.dom.window.close();
});
test('aparência pré-login não consulta a identidade anterior e compartilha apenas escolha anônima', () => {
  const p = page();
  p.win.matchMedia = () => ({ matches: true, addEventListener() {} });
  p.win.localStorage.setItem('lm:appearance:old-user', 'light');
  Object.defineProperty(p.win, 'sessionStorage', {
    get() {
      throw Error('Não consultar identidade');
    },
  });
  p.win.eval(read('public/ui/access/appearance.js'));
  assert.equal(p.doc.documentElement.dataset.entryTheme, 'dark');
  const themeButton = p.doc.querySelector('button[data-entry-theme]');
  assert.equal(themeButton.getAttribute('aria-checked'), 'true');
  assert.match(themeButton.textContent, /Tema escuro/);
  p.doc.getElementById('iusuario').click();
  assert.equal(p.doc.documentElement.dataset.entryTheme, 'dark');
  p.doc.querySelector('button[data-entry-theme]').click();
  assert.equal(p.doc.documentElement.dataset.entryTheme, 'light');
  assert.equal(p.win.localStorage.getItem('lm:entry-appearance'), 'light');
  assert.equal(p.win.localStorage.getItem('lm:appearance:old-user'), 'light');
  p.dom.window.close();
});
test('as duas áreas preservam autofill, campos rotulados e identidade do Retorna', () => {
  for (const area of ['atendente', 'supervisor']) {
    const p = page(area);
    const ids = [...p.doc.querySelectorAll('[id]')].map((e) => e.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(
      p.doc.querySelector('img').getAttribute('src'),
      '/brand/retorna-on-dark-animated.svg',
    );
    assert.equal(
      p.doc.querySelector('.entry-areas [aria-current=page]').getAttribute('href'),
      '/' + area + '/',
    );
    assert.equal(p.doc.getElementById('iusuario').autocomplete, 'username');
    assert.equal(p.doc.getElementById('isenha').autocomplete, 'current-password');
    assert.equal(p.doc.getElementById('isenha').type, 'password');
    assert.ok(p.doc.getElementById('iusuario').labels.length);
    assert.ok(p.doc.getElementById('isenha').labels.length);
    p.dom.window.close();
  }
});
test('tempo excedido interrompe a espera e libera uma nova tentativa', async () => {
  const p = page(
    'atendente',
    (_, options) =>
      new Promise((resolve, reject) =>
        options.signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('timeout'), { name: 'AbortError' })),
        ),
      ),
    (win) => {
      const original = win.setTimeout.bind(win);
      win.setTimeout = (fn, ms) => original(fn, ms === 15000 ? 0 : ms);
    },
  );
  p.fill();
  p.submit();
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.match(p.doc.getElementById('login-error').textContent, /não foi confirmado a tempo/);
  assert.equal(p.doc.getElementById('btnlogin').disabled, false);
  assert.equal(p.doc.getElementById('login-status').textContent, '');
  p.dom.window.close();
});
test('lembrar usuário depende da opção escolhida e nunca armazena a senha', async () => {
  for (const remember of [false, true]) {
    const p = page(
      'atendente',
      async () => ({
        ok: true,
        status: 200,
        json: async () => ({ response: 1, id: 'user-1', nome: 'Teste' }),
      }),
      (win) => {
        win.localStorage.setItem('fk_ru', String(remember));
        win.localStorage.setItem('fk_name', 'conta-anterior');
      },
    );
    assert.equal(p.doc.getElementById('iusuario').value, remember ? 'conta-anterior' : '');
    p.fill();
    p.doc.getElementById('cbLembrarUsuario').checked = remember;
    p.submit();
    await tick();
    assert.equal(p.win.localStorage.getItem('fk_name'), remember ? 'usuario.local' : null);
    assert.equal(p.win.localStorage.getItem('fk_ru'), String(remember));
    assert.ok(
      Object.values(p.win.localStorage).every((value) => !value.includes('Senha fictícia')),
    );
    p.dom.window.close();
  }
});

test('theme selected at login survives session reset and is saved for the authenticated user', async () => {
  for (const choice of ['light', 'dark']) {
    const p = page(
      'supervisor',
      async () => ({ ok: true, json: async () => ({ response: 1, id: 'user-theme' }) }),
      (w) => {
        w.localStorage.setItem('lm:appearance:user-theme', choice === 'dark' ? 'light' : 'dark');
        w.localStorage.setItem('lm:entry-appearance', choice === 'dark' ? 'light' : 'dark');
        w.eval(read('public/ui/access/appearance.js'));
        w.document.querySelector('button[data-entry-theme]').click();
      },
    );
    p.fill();
    p.submit();
    await tick();
    assert.equal(p.win.localStorage.getItem('lm:appearance:user-theme'), choice);
    assert.equal(p.win.sessionStorage.getItem('lm:appearance:login'), choice);
    p.win.eval(read('public/ui/shared/theme.js'));
    assert.equal(p.doc.documentElement.dataset.theme, choice);
    p.dom.window.close();
  }
});
