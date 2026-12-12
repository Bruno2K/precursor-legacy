/* Per-user presentation preferences; metrics and permissions stay on the server. */
(function () {
  'use strict';
  function mount() {
    const widgets = [...document.querySelectorAll('[data-dashboard-widget]')];
    if (!widgets.length) return;
    const labels = {
      queue: 'Na fila',
      active: 'Em atendimento',
      closed: 'Encerrados hoje',
      time: 'Tempo médio',
      distribution: 'Distribuição dos atendimentos',
      messages: 'Mensagens de hoje',
      team: 'Equipe online',
    };
    const keys = Object.keys(labels),
      user = sessionStorage.getItem('fkid'),
      storageKey = user ? 'lm:dashboard:' + user : null;
    let selected = keys;
    function parse(raw) {
      try {
        const value = JSON.parse(raw);
        return Array.isArray(value) && value.length && value.every((k) => keys.includes(k))
          ? [...new Set(value)]
          : keys;
      } catch {
        return keys;
      }
    }
    try {
      if (storageKey) selected = parse(localStorage.getItem(storageKey));
    } catch {
      /* optional persistence */
    }
    function apply() {
      widgets.forEach((n) => {
        n.hidden = !selected.includes(n.dataset.dashboardWidget);
      });
      for (const selector of ['.sup-kpis', '.sup-dashboard-grid']) {
        const group = document.querySelector(selector);
        group.hidden = ![...group.querySelectorAll('[data-dashboard-widget]')].some(
          (n) => !n.hidden,
        );
      }
      document.body.toggleAttribute('data-dashboard-hide-queue', !selected.includes('queue'));
      window.LMTables?.refresh?.();
      window.dispatchEvent(new Event('resize'));
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lm-preference-action';
    button.id = 'dashboard-customize';
    button.textContent = 'Personalizar visão';
    button.setAttribute('aria-haspopup', 'dialog');
    const sidebarLink = document.getElementById('lm-dashboard-preferences');
    if (sidebarLink) {
      const icon = sidebarLink.querySelector('svg');
      if (icon) button.prepend(icon.cloneNode(true));
      sidebarLink.replaceWith(button);
    } else
      (
        document.querySelector('.op-preference-content') ||
        document.querySelector('.decisions-situation') ||
        document.querySelector('.page-header')
      ).append(button);
    const dialog = document.createElement('dialog');
    dialog.className = 'lm-dashboard-picker';
    dialog.setAttribute('aria-labelledby', 'dashboard-picker-title');
    dialog.innerHTML =
      '<form method="dialog"><header><div><h2 id="dashboard-picker-title">Sua visão geral</h2><p>Escolha os componentes que deseja acompanhar.</p></div><button type="button" data-picker-close aria-label="Fechar personalização">×</button></header><div class="lm-dashboard-options"></div><p class="lm-dashboard-picker-help">A preferência fica salva para sua conta neste navegador.</p><p role="status" id="dashboard-picker-status"></p><footer><button type="button" data-picker-reset>Selecionar todos</button><button type="button" data-picker-close>Cancelar</button><button type="submit" class="btn btn-primary">Aplicar</button></footer></form>';
    for (const key of keys) {
      const label = document.createElement('label'),
        input = document.createElement('input'),
        text = document.createElement('span');
      input.type = 'checkbox';
      input.value = key;
      input.id = 'dashboard-option-' + key;
      text.textContent = labels[key];
      label.append(input, text);
      dialog.querySelector('.lm-dashboard-options').append(label);
    }
    document.body.append(dialog);
    const fields = [...dialog.querySelectorAll('input')],
      status = dialog.querySelector('[role=status]');
    button.addEventListener('click', () => {
      fields.forEach((n) => (n.checked = selected.includes(n.value)));
      status.textContent = '';
      dialog.showModal();
    });
    dialog
      .querySelectorAll('[data-picker-close]')
      .forEach((n) => n.addEventListener('click', () => dialog.close()));
    dialog
      .querySelector('[data-picker-reset]')
      .addEventListener('click', () => fields.forEach((n) => (n.checked = true)));
    dialog.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      const next = fields.filter((n) => n.checked).map((n) => n.value);
      if (!next.length) {
        status.textContent = 'Selecione pelo menos um componente.';
        fields[0].focus();
        return;
      }
      selected = next;
      try {
        if (storageKey) localStorage.setItem(storageKey, JSON.stringify(selected));
      } catch {
        /* selection still works for this page */
      }
      apply();
      dialog.close();
      button.focus();
    });
    window.addEventListener('storage', (event) => {
      if (storageKey && event.key === storageKey) {
        selected = parse(event.newValue);
        apply();
      }
    });
    apply();
    if (new URLSearchParams(location.search).get('personalizar') === '1') button.click();
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
