(function () {
  'use strict';
  const user = sessionStorage.getItem('fkid');
  const key = user ? 'lm:appearance:' + user : null;
  let value = 'light';
  try {
    const loginChoice = sessionStorage.getItem('lm:appearance:login');
    if (['light', 'dark'].includes(loginChoice)) {
      value = loginChoice;
      if (key) localStorage.setItem(key, value);
      sessionStorage.removeItem('lm:appearance:login');
    } else if (key && localStorage.getItem(key) === 'dark') value = 'dark';
  } catch (_) {
    /* The current session can still change its appearance. */
  }
  function apply(next) {
    value = next === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = value;
    document.documentElement.style.colorScheme = value;
    document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
      button.setAttribute('aria-checked', String(value === 'dark'));
      button.title = value === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro';
    });
  }
  apply(value);
  window.LMTheme = {
    get: () => value,
    sync: () => apply(value),
    set(next) {
      apply(next);
      try {
        if (key) localStorage.setItem(key, value);
        localStorage.setItem('lm:entry-appearance', value);
      } catch (_) {
        /* Storage may be unavailable; keep this page usable. */
      }
    },
  };
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-theme-toggle]'))
      window.LMTheme.set(value === 'dark' ? 'light' : 'dark');
  });
  window.addEventListener('storage', (event) => {
    if (key && event.key === key) apply(event.newValue);
  });
})();
