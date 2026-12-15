(function () {
  'use strict';
  const form = document.getElementById('login-form'),
    username = document.getElementById('iusuario'),
    password = document.getElementById('isenha'),
    remember = document.getElementById('cbLembrarUsuario'),
    button = document.getElementById('btnlogin'),
    error = document.getElementById('login-error'),
    status = document.getElementById('login-status'),
    show = document.getElementById('entry-show-password');
  let pending = false,
    controller;
  form.noValidate = true;
  try {
    if (localStorage.getItem('fk_ru') === 'true') {
      username.value = localStorage.getItem('fk_name') || '';
      remember.checked = true;
    }
  } catch (_) {
    /* Remembering is optional. */
  }
  function mask() {
    password.type = 'password';
    show.textContent = 'Mostrar';
    show.setAttribute('aria-pressed', 'false');
    show.setAttribute('aria-label', 'Mostrar senha');
  }
  mask();
  show.addEventListener('click', () => {
    const visible = password.type === 'password';
    password.type = visible ? 'text' : 'password';
    show.textContent = visible ? 'Ocultar' : 'Mostrar';
    show.setAttribute('aria-pressed', String(visible));
    show.setAttribute('aria-label', visible ? 'Ocultar senha' : 'Mostrar senha');
  });
  function field(input, message) {
    const node = document.getElementById(input === username ? 'username-error' : 'password-error');
    node.textContent = message;
    node.hidden = !message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
  for (const input of [username, password])
    input.addEventListener('input', () => {
      field(input, '');
      error.hidden = true;
      error.textContent = '';
    });
  function busy(value) {
    pending = value;
    button.disabled = value;
    show.disabled = value;
    remember.disabled = value;
    username.readOnly = value;
    password.readOnly = value;
    form.setAttribute('aria-busy', String(value));
    button.textContent = value ? 'Entrando…' : 'Entrar';
    status.textContent = value ? 'Verificando seu acesso…' : '';
    document.querySelectorAll('.entry-areas a').forEach((link) => {
      if (value) link.setAttribute('aria-disabled', 'true');
      else link.removeAttribute('aria-disabled');
    });
  }
  document.querySelector('.entry-areas').addEventListener('click', (event) => {
    if (pending) {
      event.preventDefault();
    }
  });
  function failure(message) {
    error.textContent = message;
    error.hidden = false;
    error.focus();
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (pending) return;
    error.hidden = true;
    error.textContent = '';
    field(username, '');
    field(password, '');
    const user = username.value.trim();
    if (!user || user.length > 30) field(username, 'Informe seu usuário com até 30 caracteres.');
    if (!password.value) field(password, 'Informe sua senha.');
    if (username.hasAttribute('aria-invalid') || password.hasAttribute('aria-invalid')) {
      (username.hasAttribute('aria-invalid') ? username : password).focus();
      return;
    }
    username.value = user;
    mask();
    try {
      sessionStorage.setItem('lm:session-check', '1');
      sessionStorage.removeItem('lm:session-check');
    } catch (_) {
      failure(
        'O navegador impediu o armazenamento da sessão. Permita o armazenamento para este site e tente novamente.',
      );
      return;
    }
    const secret = password.value;
    busy(true);
    controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fkname: user,
          fkpass: secret,
          app: Number(form.dataset.application),
        }),
        signal: controller.signal,
      });
      let result;
      try {
        result = await response.json();
      } catch (_) {
        failure('O serviço de acesso não respondeu como esperado. Tente novamente em instantes.');
        return;
      }
      if (!response.ok || result.response !== 1) {
        failure(
          response.status === 429
            ? 'Muitas tentativas de acesso. Aguarde antes de tentar novamente.'
            : response.status === 403 && result.error === 'PASSWORD_RESET_REQUIRED'
              ? 'Sua senha precisa ser redefinida pela gestão da equipe antes de entrar.'
              : response.status >= 500
                ? 'O serviço de acesso está temporariamente indisponível. Tente novamente em instantes.'
                : 'Não foi possível entrar nesta área. Confira o usuário, a senha e a área de acesso.',
        );
        return;
      }
      try {
        localStorage.setItem('fk_ru', String(remember.checked));
        if (remember.checked) localStorage.setItem('fk_name', user);
        else localStorage.removeItem('fk_name');
      } catch (_) {
        /* Optional preferences never prevent a confirmed login. */
      }
      try {
        // An explicit choice on this login takes precedence over an older user preference.
        const entryChoice = document.documentElement.dataset.entryTheme;
        const changedOnLogin = document.documentElement.dataset.entryThemeChanged === 'true';
        try {
          const appearanceKey = 'lm:appearance:' + result.id;
          if (changedOnLogin || !localStorage.getItem(appearanceKey))
            localStorage.setItem(appearanceKey, entryChoice === 'dark' ? 'dark' : 'light');
        } catch (_) {
          /* Optional persistent appearance. */
        }
        sessionStorage.clear();
        if (changedOnLogin) sessionStorage.setItem('lm:appearance:login', entryChoice);

        for (const [key, target] of Object.entries({
          id: 'fkid',
          perfil: 'perfil',
          nome: 'fkname',
          tema: 'tema',
          avatar: 'avatar',
        }))
          sessionStorage.setItem(target, result[key] || '');
      } catch (_) {
        failure(
          'Seu acesso foi confirmado, mas o navegador não manteve a sessão. Permita o armazenamento para este site e entre novamente.',
        );
        return;
      }
      const destination =
        Number(form.dataset.application) === 2
          ? Number(result.perfil) === 1
            ? 'report1.html'
            : 'dashboard.html'
          : Number(result.perfil) === 4
            ? '/profissional/meu-dia'
            : 'chat.html';
      location.assign(destination);
    } catch (err) {
      failure(
        err.name === 'AbortError'
          ? 'O acesso não foi confirmado a tempo. Verifique sua conexão e tente novamente.'
          : 'Não foi possível conectar ao serviço de acesso. Verifique sua conexão e tente novamente.',
      );
    } finally {
      clearTimeout(timer);
      controller = null;
      busy(false);
    }
  });
  window.addEventListener('pagehide', () => {
    controller?.abort();
    mask();
  });
})();
