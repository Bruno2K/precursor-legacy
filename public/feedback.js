/* Informational notices only; business confirmations keep their existing handlers. */
(function () {
  'use strict';
  const queue = [];
  let active = false;
  function render() {
    if (active || !queue.length) return;
    active = true;
    const { message, options, resolve } = queue.shift();
    const previous = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = 'lm-feedback-overlay';
    const dialog = document.createElement('section');
    dialog.className = 'lm-feedback';
    dialog.dataset.tone = options.tone || 'info';
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'lm-feedback-title');
    dialog.setAttribute('aria-describedby', 'lm-feedback-description');
    const symbol = document.createElement('div');
    symbol.className = 'lm-feedback-symbol';
    symbol.setAttribute('aria-hidden', 'true');
    symbol.textContent = options.tone === 'error' ? '!' : 'i';
    const title = document.createElement('h2');
    title.id = 'lm-feedback-title';
    title.textContent = options.title || 'Atenção ao atendimento';
    const text = document.createElement('p');
    text.id = 'lm-feedback-description';
    text.textContent = String(message);
    const footer = document.createElement('footer');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Entendi';
    function close() {
      window.removeEventListener('keydown', keydown, true);
      overlay.remove();
      active = false;
      previous?.focus();
      resolve();
      render();
    }
    function keydown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        event.stopImmediatePropagation();
        button.focus();
      }
    }
    button.addEventListener('click', close);
    window.addEventListener('keydown', keydown, true);
    footer.append(button);
    dialog.append(symbol, title, text, footer);
    overlay.append(dialog);
    (document.querySelector('.lm-supervisor .modal.show') || document.body).append(overlay);
    button.focus();
  }
  window.LMFeedback = {
    notice(message, options = {}) {
      return new Promise((resolve) => {
        queue.push({ message, options, resolve });
        render();
      });
    },
  };
})();
