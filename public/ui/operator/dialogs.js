/* Accessible presentation around existing dialogs; preserves their command handlers. */
(function () {
  'use strict';
  const labels = {
    userNome: 'Nome do contato',
    usercodigoDoador: 'Código do cliente',
    endFormcodigoDoador: 'Código do cliente',
    endFormProtocolo: 'Protocolo',
    endStatusSelect: 'Motivo do encerramento',
    endOptions: 'Motivo do encerramento',
    atendentesOnline: 'Atendente de destino',
    userSelectTemplate: 'Modelo de mensagem',
    userInitialMessage: 'Primeira mensagem',
    userInputMobile: 'Telefone com país e DDD',
  };
  let current;
  let openDialogs = [];
  const returnTargets = new WeakMap();
  const dialogs = Array.from(document.querySelectorAll('.modal'));
  function controls(dialog) {
    return Array.from(dialog.querySelectorAll('button,input,select,textarea,a[href]')).filter(
      (node) =>
        !node.disabled &&
        node.type !== 'hidden' &&
        node.tabIndex >= 0 &&
        node.getClientRects().length,
    );
  }
  for (const dialog of dialogs) {
    if (
      ['warningModal', 'warningModalWrongNumber', 'succesModal', 'interactionEndedModal'].includes(
        dialog.id,
      ) ||
      dialog.querySelector('.warning-header')
    ) {
      dialog.dataset.feedback =
        dialog.id === 'succesModal' || dialog.id === 'interactionEndedModal'
          ? 'success'
          : 'warning';
      const icon = dialog.querySelector('.warning-header i');
      if (icon)
        icon.className = dialog.dataset.feedback === 'success' ? 'fas fa-check' : 'fas fa-info';
    }
    dialog.setAttribute('role', 'dialog');
    dialog.tabIndex = -1;
    dialog.setAttribute('aria-modal', 'true');
    const title = dialog.querySelector('.modal-header-label');
    dialog.setAttribute('aria-label', title?.textContent.trim() || 'Aviso do atendimento');
    dialog.querySelectorAll('.close-icon').forEach((node) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = node.className;
      if (node.id) button.id = node.id;
      button.setAttribute('aria-label', 'Fechar diálogo');
      button.textContent = '×';
      node.replaceWith(button);
    });
    dialog.querySelectorAll('input:not([type=hidden]),select,textarea').forEach((input, index) => {
      if (input.type === 'file' || input.labels?.length) return;
      input.id ||= dialog.id + '-field-' + index;
      const label = document.createElement('label');
      label.className = 'op-field-label';
      label.htmlFor = input.id;
      label.textContent =
        labels[input.id] ||
        input.placeholder ||
        input.getAttribute('aria-label') ||
        'Selecione uma opção';
      input.before(label);
    });
    dialog.querySelectorAll('.modal-button').forEach((button) => {
      button.type = 'button';
      button.dataset.variant = button.textContent.trim() === 'Cancelar' ? 'secondary' : 'primary';
    });
    dialog
      .querySelectorAll('.theme-button')
      .forEach((button, index) =>
        button.setAttribute('aria-label', 'Selecionar tema ' + (index + 1)),
      );
  }
  function focusDialog(dialog) {
    const items = controls(dialog);
    const editable = items.find(
      (node) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) && !node.readOnly,
    );
    const cancel = items.find((node) => ['Cancelar', 'NÃO'].includes(node.textContent.trim()));
    const preferred = items.find((node) => node.hasAttribute('data-dialog-initial-focus'));
    (preferred || editable || cancel || items[0] || dialog).focus();
  }
  const observer = new MutationObserver(() => {
    const visible = dialogs.filter((dialog) => getComputedStyle(dialog).display !== 'none');
    const added = visible.filter((dialog) => !openDialogs.includes(dialog));
    for (const dialog of added) {
      const active = document.activeElement;
      returnTargets.set(
        dialog,
        current?.contains(active) && !visible.includes(current)
          ? returnTargets.get(current)
          : active,
      );
    }
    openDialogs = [...openDialogs.filter((dialog) => visible.includes(dialog)), ...added];
    document.body.classList.toggle('op-dialog-open', openDialogs.length > 0);
    const open = openDialogs.at(-1);
    if (open === current) return;
    const previous = current;
    current = open;
    if (open) {
      const target = returnTargets.get(previous);
      if (
        !added.includes(open) &&
        target?.isConnected &&
        open.contains(target) &&
        target.getClientRects().length
      )
        target.focus();
      else focusDialog(open);
    } else {
      const target = returnTargets.get(previous);
      if (target?.isConnected && !target.disabled && target.getClientRects().length) target.focus();
      else document.querySelector('#main-content,main')?.focus();
    }
  });
  dialogs.forEach((dialog) =>
    observer.observe(dialog, { attributes: true, attributeFilter: ['style', 'class'] }),
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (!current) return;
      if (current.dataset.pending === 'true' && event.key === 'Escape') {
        event.stopImmediatePropagation();
        event.preventDefault();
        return;
      }
      if (event.key === 'Escape') {
        event.stopImmediatePropagation();
        event.preventDefault();
        const cancel = Array.from(current.querySelectorAll('button')).find(
          (button) => button.textContent.trim() === 'Cancelar',
        );
        if (cancel) cancel.click();
        else window.jQuery(current).fadeOut('fast');
      }
      if (event.key === 'Tab') {
        const items = controls(current),
          first = items[0],
          last = items.at(-1);
        if (!items.length) {
          event.preventDefault();
          current.tabIndex = -1;
          current.focus();
        } else if (!current.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    },
    true,
  );
})();
