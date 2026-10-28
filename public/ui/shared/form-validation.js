(function () {
  'use strict';
  function clear(root) {
    root.querySelectorAll('[data-field-error]').forEach((node) => node.remove());
    root.querySelectorAll('[aria-invalid="true"]').forEach((field) => {
      field.removeAttribute('aria-invalid');
      const ids = (field.getAttribute('aria-describedby') || '')
        .split(' ')
        .filter((id) => !id.endsWith('-error'));
      if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
      else field.removeAttribute('aria-describedby');
    });
  }
  function validate(root, issues) {
    clear(root);
    for (const [id, message] of issues) {
      const field = document.getElementById(id);
      if (!field) continue;
      const error = document.createElement('p');
      error.id = id + '-error';
      error.dataset.fieldError = '';
      error.className = 'lm-field-error';
      error.textContent = message;
      error.setAttribute('role', 'alert');
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute(
        'aria-describedby',
        [field.getAttribute('aria-describedby'), error.id].filter(Boolean).join(' '),
      );
      field.after(error);
    }
    if (issues.length) document.getElementById(issues[0][0])?.focus();
    return issues.length === 0;
  }
  document.addEventListener('input', (event) => {
    const field = event.target;
    if (field.getAttribute('aria-invalid') !== 'true') return;
    document.getElementById(field.id + '-error')?.remove();
    field.removeAttribute('aria-invalid');
    const ids = (field.getAttribute('aria-describedby') || '')
      .split(' ')
      .filter((id) => id !== field.id + '-error');
    if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
    else field.removeAttribute('aria-describedby');
  });
  window.LMForms = { clear, validate };
})();
