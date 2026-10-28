(function () {
  'use strict';
  function initialize() {
    const scope = document.querySelector('.lm-supervisor .px-content');
    if (!scope) return;
    document
      .querySelectorAll(
        '.modal input.form-control, .modal select.form-control, .modal textarea.form-control',
      )
      .forEach((input, index) => {
        if (input.labels?.length || ['hidden', 'file', 'checkbox', 'radio'].includes(input.type))
          return;
        input.id ||= 'lm-form-field-' + index;
        const label = document.createElement('label');
        label.className = 'lm-field-label';
        label.htmlFor = input.id;
        label.textContent =
          input.placeholder || input.getAttribute('aria-label') || 'Selecione uma opção';
        input.before(label);
      });
    function labelActions() {
      scope.querySelectorAll('table button:not([aria-label])').forEach((button) => {
        const cell = button.closest('td'),
          table = button.closest('table');
        const heading = table.querySelector('thead tr') || table.querySelector('tr');
        if (!cell) return;
        const visibleCells = Array.from(cell.parentElement.children).filter(
          (node) => getComputedStyle(node).display !== 'none',
        );
        const visibleHeadings = Array.from(heading?.children || []).filter(
          (node) => getComputedStyle(node).display !== 'none',
        );
        const text = visibleHeadings[visibleCells.indexOf(cell)]?.textContent.trim();
        if (!text) return;
        const title =
          text.toLocaleUpperCase('pt-BR') === 'DELETAR'
            ? 'Excluir'
            : text.toLocaleUpperCase('pt-BR') === 'SENHA'
              ? 'Alterar senha'
              : text.toLocaleLowerCase('pt-BR');
        const name = visibleCells[1]?.textContent.trim() || '';
        button.setAttribute('aria-label', title + (name ? ': ' + name : ''));
        button.title = button.getAttribute('aria-label');
      });
    }
    document.querySelectorAll('a.btn:not([href])').forEach((link) => {
      link.setAttribute('role', 'button');
      link.tabIndex = 0;
      link.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          link.click();
        }
      });
    });
    labelActions();
    new MutationObserver(labelActions).observe(scope, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
