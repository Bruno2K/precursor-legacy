(function () {
  'use strict';
  const paths = {
    dashboard: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
    chat: '<path d="M20 11a8 8 0 0 1-8 8H5l-3 2v-6a8 8 0 1 1 18-4Z"/><path d="M7 10h8M7 14h5"/>',
    history: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2M4 4v5h5"/>',
    reports: '<path d="M5 3h14v18H5zM8 16v-3M12 16V9M16 16v-5"/>',
    team: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 5"/>',
    list: '<path d="M8 4H5v17h14V4h-3M8 2h8v4H8zM8 11h8M8 15h8"/>',
    check: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 6-7"/>',
    settings:
      '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
    moon: '<path d="M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10Z"/>',
    collapse: '<path d="m14 6-6 6 6 6"/>',
  };
  const menus = {
    supervisor: [
      [
        'Acompanhamento',
        [
          ['atendein', 'Atendimentos', 'chat'],
          ['report1', 'Relatórios', 'reports'],
        ],
      ],
      [
        'Administração',
        [
          ['agentes', 'Equipe e acessos', 'team'],
          ['clientes', 'Clientes', 'team'],
          ['mailing', 'Listas de contatos', 'list'],
          ['template', 'Modelos de mensagem', 'chat'],
          ['cadsta', 'Encerramentos', 'check'],
          ['canal', 'Conexão WhatsApp', 'settings'],
        ],
      ],
    ],
    operator: [
      [
        'Atendimento',
        [
          ['chat', 'Conversas', 'chat'],
          ['jornada', 'Jornada de atendimento', 'list'],
          ['agenda', 'Agenda', 'list'],
          ['indicadores', 'Indicadores', 'reports'],
          ['consulta', 'Histórico', 'history'],
        ],
      ],
    ],
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = paths[name] || paths.chat;
    return svg;
  }
  function action(label, name) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lm-sidebar-item';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.append(icon(name));
    const text = document.createElement('span');
    text.className = 'lm-sidebar-label';
    text.textContent = label;
    button.append(text);
    return button;
  }
  function preferences({ host, extras, items, externalController = false }) {
    const trigger = action('Preferências', 'settings');
    trigger.dataset.settingsToggle = '';
    trigger.setAttribute('aria-controls', 'op-preferences');
    trigger.setAttribute('aria-label', 'Abrir preferências');
    trigger.setAttribute('aria-expanded', 'false');
    extras.append(trigger);
    const panel = document.createElement('section');
    panel.className = 'op-settings-panel lm-preferences-panel';
    panel.id = 'op-preferences';
    panel.setAttribute('aria-label', 'Preferências');
    panel.innerHTML =
      '<div class="op-settings-heading"><strong>Preferências</strong><button type="button" data-settings-close aria-label="Fechar preferências">×</button></div><div class="op-preference-content"></div>';
    for (const item of items) {
      const control = document.createElement(item.href ? 'a' : 'button');
      if (item.href) control.href = item.href;
      else control.type = 'button';
      if (item.id) control.id = item.id;
      if (item.className) control.className = item.className;
      control.append(icon(item.icon || 'settings'));
      const label = document.createElement('span');
      label.textContent = item.label;
      control.append(label);
      panel.querySelector('.op-preference-content').append(control);
    }
    host.append(panel);
    function close(restore = false) {
      document.body.classList.remove('op-settings-open');
      trigger.setAttribute('aria-expanded', 'false');
      if (restore) trigger.focus();
    }
    if (!externalController) {
      trigger.addEventListener('click', () => {
        const open = !document.body.classList.contains('op-settings-open');
        close();
        if (open) {
          document.body.classList.add('op-settings-open');
          trigger.setAttribute('aria-expanded', 'true');
          panel.querySelector('button')?.focus();
        }
      });
      panel.querySelector('[data-settings-close]').addEventListener('click', () => close(true));
      document.addEventListener('pointerdown', (event) => {
        if (!panel.contains(event.target) && !trigger.contains(event.target)) close();
      });
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && document.body.classList.contains('op-settings-open')) {
          event.preventDefault();
          close(true);
        }
      });
    }
    panel.querySelector('.op-preference-content').addEventListener('click', (event) => {
      if (event.target.closest('button,a')) close();
    });
    return { trigger, panel, close };
  }
  let current;
  function mount(host, role) {
    if (!host || host.dataset.sidebarMounted) return;
    host.dataset.sidebarMounted = 'true';
    host.className = 'lm-sidebar';
    host.id = 'sidebar';
    host.setAttribute('aria-label', 'Navegação principal');
    const user = sessionStorage.getItem('fkid');
    const key = user ? 'lm:sidebar:' + user : null;
    let collapsed = false;
    try {
      collapsed = key && localStorage.getItem(key) === 'collapsed';
    } catch (_) {
      /* Optional persistence. */
    }
    const mobile = document.querySelector('[data-nav-toggle]') || document.createElement('button');
    mobile.className = 'lm-sidebar-mobile';
    mobile.type = 'button';
    mobile.setAttribute('aria-label', 'Abrir navegação');
    mobile.setAttribute('aria-controls', 'sidebar');
    mobile.setAttribute('aria-expanded', 'false');
    mobile.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
    if (!mobile.isConnected) document.querySelector('.px-navbar,.op-topbar')?.prepend(mobile);
    const heading = document.createElement('div');
    heading.className = 'lm-sidebar-heading';
    heading.innerHTML = '<strong>Navegação</strong>';
    const closeButton = action('Fechar navegação', 'collapse');
    closeButton.classList.add('lm-sidebar-close');
    heading.append(closeButton);
    host.append(heading);
    const nav = document.createElement('nav');
    nav.className = 'lm-sidebar-links';
    nav.setAttribute('aria-label', role === 'supervisor' ? 'Gestão' : 'Atendimento');
    const pathname = location.pathname.split('/').pop();
    function renderMenu(manager) {
      nav.replaceChildren();
      const groups = manager ? [...menus.operator, ...menus.supervisor] : menus.operator;
      const module = document.createElement('section');
      module.className = 'lm-sidebar-module';
      module.setAttribute('aria-label', 'Mensageria');
      const moduleTitle = document.createElement('div');
      moduleTitle.className = 'lm-sidebar-module-title';
      moduleTitle.textContent = 'Mensageria';
      module.append(moduleTitle);
      const sections = manager
        ? [['Início', [['dashboard', 'Visão geral', 'dashboard']]], ...groups]
        : groups;
      for (const [label, items] of sections) {
        const section = document.createElement('div');
        section.className = 'lm-sidebar-group';
        const title = document.createElement('span');
        title.className = 'lm-sidebar-section';
        title.textContent = label;
        section.append(title);
        for (const [page, text, name] of items) {
          if (
            window.LMRuntime?.messagingProvider === 'baileys' &&
            ['mailing', 'template'].includes(page)
          )
            continue;
          const link = document.createElement('a');
          link.className = 'lm-sidebar-item';
          const area = ['chat', 'consulta', 'agenda', 'indicadores'].includes(page)
            ? 'atendente'
            : 'supervisor';
          link.href = page === 'jornada' ? '/jornada' : `/${area}/${page}.html`;
          link.title = text;
          link.setAttribute('aria-label', text);
          if (
            pathname === page + '.html' ||
            (role === 'supervisor' && page === 'report1' && pathname === 'report2.html')
          )
            link.setAttribute('aria-current', 'page');
          if (role === 'operator' && page === 'consulta') link.id = 'buttonConsult';
          link.append(icon(name));
          const span = document.createElement('span');
          span.className = 'lm-sidebar-label';
          span.textContent = text;
          link.append(span);
          section.append(link);
        }
        if (label === 'Início') {
          section.classList.add('lm-sidebar-home');
          nav.append(section);
        } else module.append(section);
      }
      nav.append(module);
    }
    renderMenu(role === 'supervisor' || ['1', '2'].includes(sessionStorage.getItem('perfil')));
    if (role === 'operator' && typeof fetch === 'function')
      fetch('/auth/me', { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .then((account) => {
          if (account && String(account.id) === sessionStorage.getItem('fkid')) {
            sessionStorage.setItem('perfil', account.perfil);
            const profileLabel = document.querySelector('.op-account small');
            if (profileLabel)
              profileLabel.textContent = [1, 2].includes(Number(account.perfil))
                ? 'Supervisor'
                : 'Atendente';
            renderMenu([1, 2].includes(Number(account.perfil)));
          }
        })
        .catch(() => {});
    host.append(nav);
    const footer = document.createElement('div');
    footer.className = 'lm-sidebar-footer';
    const extras = document.createElement('div');
    extras.className = 'lm-sidebar-extras';
    footer.append(extras);
    const theme = action('Tema escuro', 'moon');
    theme.dataset.themeToggle = '';
    theme.setAttribute('role', 'switch');
    theme.setAttribute('aria-checked', 'false');
    const indicator = document.createElement('span');
    indicator.className = 'lm-theme-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    theme.append(indicator);
    footer.append(theme);
    const collapse = action('Recolher menu lateral', 'collapse');
    collapse.classList.add('lm-sidebar-collapse');
    footer.append(collapse);
    host.append(footer);
    const scrim = document.createElement('button');
    scrim.className = 'lm-sidebar-scrim';
    scrim.type = 'button';
    scrim.setAttribute('aria-label', 'Fechar menu lateral');
    scrim.hidden = true;
    document.body.append(scrim);
    function sync() {
      document.body.classList.toggle('lm-sidebar-collapsed', !!collapsed);
      collapse.setAttribute('aria-expanded', String(!collapsed));
      const text = collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral';
      collapse.title = text;
      collapse.setAttribute('aria-label', text);
      collapse.querySelector('.lm-sidebar-label').textContent = text;
    }
    let background = [];
    function close({ focus = false } = {}) {
      background.forEach(([node, inert]) => {
        node.inert = inert;
      });
      background = [];
      host.removeAttribute('role');
      host.removeAttribute('aria-modal');
      document.body.classList.remove('lm-sidebar-open');
      mobile.setAttribute('aria-expanded', 'false');
      scrim.hidden = true;
      if (focus) mobile.focus();
    }
    function open() {
      if (document.body.classList.contains('lm-sidebar-open')) return;
      background = [...document.querySelectorAll('.px-content,.op-workspace,.op-history')].map(
        (node) => [node, node.inert],
      );
      background.forEach(([node]) => {
        node.inert = true;
      });
      host.setAttribute('role', 'dialog');
      host.setAttribute('aria-modal', 'true');
      document.body.classList.add('lm-sidebar-open');
      mobile.setAttribute('aria-expanded', 'true');
      scrim.hidden = false;
      (nav.querySelector('[aria-current="page"]') || nav.querySelector('a'))?.focus();
    }
    sync();
    window.LMTheme?.sync();
    collapse.addEventListener('click', () => {
      collapsed = !collapsed;
      sync();
      try {
        if (key) localStorage.setItem(key, collapsed ? 'collapsed' : 'expanded');
      } catch (_) {
        /* Optional persistence. */
      }
    });
    mobile.addEventListener('click', () =>
      document.body.classList.contains('lm-sidebar-open') ? close({ focus: true }) : open(),
    );
    closeButton.addEventListener('click', () => close({ focus: true }));
    scrim.addEventListener('click', () => close({ focus: true }));
    document.addEventListener('keydown', (event) => {
      if (
        !document.body.classList.contains('lm-sidebar-open') ||
        document.body.classList.contains('op-dialog-open') ||
        document.body.classList.contains('modal-open')
      )
        return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close({ focus: true });
      }
      if (event.key === 'Tab') {
        const controls = Array.from(host.querySelectorAll('a,button,input')).filter(
            (node) => node.getClientRects().length && !node.disabled,
          ),
          first = controls[0],
          last = controls.at(-1);
        if (!host.contains(document.activeElement)) {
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
    });
    window.addEventListener('resize', () => {
      if (innerWidth > 767) close();
    });
    if (role === 'supervisor')
      preferences({
        host,
        extras,
        items: [
          {
            label: 'Personalizar visão',
            id: 'lm-dashboard-preferences',
            href: '/supervisor/dashboard.html?personalizar=1',
            icon: 'dashboard',
          },
        ],
      });
    current = { open, close, extras };
    return current;
  }
  window.LMSidebar = {
    mount,
    action,
    preferences,
    open: () => current?.open(),
    close: (options) => current?.close(options),
  };
})();
