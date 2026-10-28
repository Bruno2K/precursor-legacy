(function () {
  'use strict';
  const root = document.documentElement;
  root.classList.add('lm-booting');
  root.setAttribute('aria-busy', 'true');
  function reveal() {
    clearTimeout(timer);
    root.classList.remove('lm-booting');
    root.removeAttribute('aria-busy');
  }
  function ready() {
    requestAnimationFrame(() => requestAnimationFrame(reveal));
  }
  window.addEventListener('load', ready, { once: true });
  window.addEventListener('pageshow', ready);
  const timer = setTimeout(reveal, 8000);
})();
