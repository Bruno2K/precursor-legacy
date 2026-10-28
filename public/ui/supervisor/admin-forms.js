(function () {
  'use strict';
  const get = (id) => document.getElementById(id);
  document.querySelectorAll('form[data-admin-form]').forEach((form) => {
    // The native submit button also handles Enter; the existing click handler owns validation and ACK.
    form.addEventListener('submit', (event) => event.preventDefault());
  });
  function status(root, text, error = false) {
    let node = root.querySelector('[data-admin-status]');
    if (!node) {
      node = document.createElement('p');
      node.dataset.adminStatus = '';
      node.className = 'sup-form-status';
      node.setAttribute('role', 'status');
      (root.querySelector('.modal-body') || root).append(node);
    }
    node.textContent = text;
    node.dataset.error = String(error);
  }
  async function run(socket, event, payload, modalId, buttonId, success) {
    const root = get(modalId),
      button = get(buttonId);
    if (root.dataset.pending === 'true') return false;
    if (!socket.connected) {
      status(root, 'Sem conexão. Aguarde a reconexão para concluir a operação.', true);
      return false;
    }
    socket.lmInlineErrors ||= new Set();
    socket.lmInlineErrors.add(event);
    root.dataset.pending = 'true';
    root.setAttribute('aria-busy', 'true');
    const controls = [...root.querySelectorAll('input,textarea,select,button')].map((field) => [
      field,
      field.disabled,
    ]);
    controls.forEach(([field]) => {
      field.disabled = true;
    });
    const label = button.textContent;
    button.textContent = 'Processando…';
    status(root, 'Aguardando confirmação do servidor…');
    return new Promise((resolve) => {
      socket.timeout(30000).emit(event, payload, (error, result) => {
        root.dataset.pending = 'false';
        root.removeAttribute('aria-busy');
        controls.forEach(([field, disabled]) => {
          field.disabled = disabled;
        });
        button.textContent = label;
        if (error || !result?.ok) {
          status(
            root,
            error
              ? 'Resultado não confirmado. Confira a lista antes de tentar novamente.'
              : result?.message || 'Não foi possível concluir. Seus dados foram mantidos.',
            true,
          );
          button.focus();
          resolve(false);
          return;
        }
        status(root, 'Alteração confirmada.');
        window.jQuery(root).modal('hide');
        success?.(result);
        resolve(true);
      });
    });
  }
  document.querySelectorAll('.modal').forEach((root) => {
    let opener, openerLabel;
    root.addEventListener('show.bs.modal', () => {
      opener = document.activeElement;
      openerLabel = opener?.getAttribute('aria-label');
      window.LMForms.clear(root);
      status(root, '');
    });
    root.addEventListener('shown.bs.modal', () => {
      [
        ...root.querySelectorAll(
          'input:not(:disabled):not([readonly]):not([type="hidden"]):not([type="radio"]),input[type="radio"]:checked,textarea:not(:disabled):not([readonly]),select:not(:disabled),.modal-footer button:not(:disabled)',
        ),
      ]
        .find((field) => !field.closest('[hidden]'))
        ?.focus();
    });
    root.addEventListener('hide.bs.modal', (event) => {
      if (root.dataset.pending === 'true') event.preventDefault();
    });
    root.addEventListener('hidden.bs.modal', () => {
      const target = opener?.isConnected
        ? opener
        : [...document.querySelectorAll('button[aria-label]')].find(
            (button) => openerLabel && button.getAttribute('aria-label') === openerLabel,
          );
      if (target) target.focus();
      else {
        const main = document.querySelector('main,.px-content');
        main?.focus();
      }
    });
  });
  window.LMAdmin = { run, status };
})();
