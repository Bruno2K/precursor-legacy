(function () {
  'use strict';
  const key = 'lm:entry-appearance';
  const device = window.matchMedia?.('(prefers-color-scheme: dark)');
  let chosen;
  try {
    chosen = localStorage.getItem(key);
  } catch (_) {
    /* Appearance is optional. */
  }
  let value = ['light', 'dark'].includes(chosen) ? chosen : device?.matches ? 'dark' : 'light';
  function apply(next) {
    value = next;
    document.documentElement.dataset.entryTheme = value;
    document.documentElement.style.colorScheme = value;
    const button = document.querySelector('button[data-entry-theme]');
    if (button) {
      button.setAttribute('aria-checked', String(value === 'dark'));
      button.title = value === 'dark' ? 'Usar tema claro' : 'Usar tema escuro';
      button.querySelector('span').textContent = value === 'dark' ? 'Tema escuro' : 'Tema claro';
    }
  }
  apply(value);
  document.addEventListener('DOMContentLoaded', () => apply(value), { once: true });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('button[data-entry-theme]')) return;
    chosen = value === 'dark' ? 'light' : 'dark';
    apply(chosen);
    document.documentElement.dataset.entryThemeChanged = 'true';
    try {
      localStorage.setItem(key, chosen);
    } catch (_) {
      /* Keep the page usable. */
    }
  });
  device?.addEventListener('change', (event) => {
    if (!['light', 'dark'].includes(chosen)) apply(event.matches ? 'dark' : 'light');
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== key) return;
    chosen = event.newValue;
    apply(['light', 'dark'].includes(chosen) ? chosen : device?.matches ? 'dark' : 'light');
  });
})();
