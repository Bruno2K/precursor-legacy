(function () {
  'use strict';
  const paths = {
    calendar:
      '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4M17 3v4M3 10h18M8 15h3"/>',
    configuration:
      '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h8m-8 3h8"/><circle cx="10" cy="14" r="1"/><circle cx="14" cy="17" r="1"/>',
    contacts:
      '<rect x="5" y="3" width="15" height="18" rx="2"/><path d="M3 7h4M3 12h4m-4 5h4m4 0c0-3 6-3 6 0"/><circle cx="14" cy="10" r="2"/>',
    channel:
      '<path d="M20 11.5a8 8 0 0 1-12 7L4 20l1.5-4A8 8 0 1 1 20 11.5Z"/><path d="M9 8c-2 2 3 7 5 5l1-1-2-1-1 1-2-2 1-1-1-2Z"/>',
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
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
    collapse: '<path d="m14 6-6 6 6 6"/>',
  };
  const groups = [
    [
      'Atender',
      [
        ['/atendente/chat.html', 'Meu trabalho', 'chat'],
        ['/atendente/agenda.html', 'Dia da clínica', 'calendar'],
        ['/jornada', 'Repasses da jornada', 'list'],
      ],
    ],
    [
      'Acompanhar',
      [
        ['/supervisor/dashboard.html', 'Operação', 'dashboard', 'manager'],
        ['/supervisor/atendein.html', 'Trabalho em curso', 'chat', 'manager'],
        ['/atendente/consulta.html', 'Atendimentos anteriores', 'history'],
        ['/atendente/indicadores.html', 'Resultados da agenda', 'reports'],
        ['/supervisor/report1.html', 'Análise de atendimentos', 'reports', 'manager'],
      ],
    ],
    [
      'Pessoas',
      [
        ['/supervisor/clientes.html', 'Localizar cadastro', 'contacts', 'manager'],
        ['/supervisor/mailing.html', 'Importar contatos', 'list', 'legacy'],
        ['/supervisor/agentes.html', 'Equipe e acessos', 'team', 'manager'],
      ],
    ],
    [
      'Funcionamento',
      [
        ['/supervisor/regras.html', 'Regras da clínica', 'settings', 'manager'],
        ['/supervisor/template.html', 'Modelos de mensagem', 'chat', 'legacy'],
        ['/supervisor/cadsta.html', 'Motivos de encerramento', 'check', 'manager'],
        ['/supervisor/canal.html', 'Conexão WhatsApp', 'channel', 'manager'],
      ],
    ],
  ];
  const aliases = {
    '/features/inbox-journey/index.html': '/jornada',
    '/supervisor/report2.html': '/supervisor/report1.html',
  };
  function currentPath() {
    return aliases[location.pathname] || location.pathname;
  }
  const agendaSettings = '/atendente/agenda.html?tarefa=configuracao';
  function destinationPath() {
    return currentPath() === '/atendente/agenda.html' &&
      new URLSearchParams(location.search).get('tarefa') === 'configuracao'
      ? agendaSettings
      : currentPath();
  }
  function bindJourneyOrigin(link) {
    const withOrigin = () => {
      const params = new URLSearchParams({
        voltar: location.pathname + location.search + location.hash,
      });
      link.href = '/jornada?' + params;
    };
    link.addEventListener('pointerdown', withOrigin);
    link.addEventListener('click', withOrigin);
  }
  function journeyReturn(manager) {
    const target = new URLSearchParams(location.search).get('voltar');
    const choices = groups.flatMap(([, items]) => items);
    const item = choices.find(([path]) => path === target?.split(/[?#]/)[0] && path !== '/jornada');
    if (item && (!item[3] || manager)) {
      const url = new URL(target, location.origin);
      if (url.origin === location.origin && url.pathname === item[0])
        return { href: url.pathname + url.search + url.hash, label: item[1] };
    }
    return manager
      ? { href: '/supervisor/dashboard.html', label: 'Operação' }
      : { href: '/atendente/chat.html', label: 'Meu trabalho' };
  }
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
  function preferences({ extras, items, externalController = false }) {
    const trigger = action('Preferências', 'settings');
    trigger.dataset.settingsToggle = '';
    trigger.setAttribute('aria-controls', 'op-preferences');
    trigger.setAttribute('aria-label', 'Abrir preferências');
    trigger.setAttribute('aria-expanded', 'false');
    extras.append(trigger);
    trigger.addEventListener('click', () => window.LMSidebar.close());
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
    document.body.append(panel);
    function close(restore = false) {
      document.body.classList.remove('op-settings-open');
      trigger.setAttribute('aria-expanded', 'false');
      if (restore) {
        const target = trigger.getClientRects().length
          ? trigger
          : document.querySelector('.lm-account-trigger');
        target?.focus();
      }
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
  function mount(host, role, { manager } = {}) {
    if (!host || host.dataset.sidebarMounted) return;
    host.dataset.sidebarMounted = 'true';
    document.body.dataset.productShell = '';
    host.hidden = true;
    host.className = 'lm-sidebar';
    host.id = 'sidebar';
    host.setAttribute('aria-labelledby', 'lm-destinations-title');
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
    mobile.innerHTML = '<span></span>';
    if (!mobile.isConnected) document.querySelector('.px-navbar,.op-topbar')?.prepend(mobile);
    const wide = window.matchMedia?.('(min-width: 1200px)');
    function syncMenuTrigger() {
      const desktop = !wide || wide.matches;
      mobile.querySelector('span').textContent = desktop ? 'Todos os destinos' : 'Menu';
      mobile.setAttribute('aria-label', desktop ? 'Todos os destinos' : 'Abrir navegação');
      mobile.querySelector('svg')?.remove();
      mobile.prepend(icon(desktop ? 'search' : 'menu'));
    }
    syncMenuTrigger();
    wide?.addEventListener('change', syncMenuTrigger);

    const rail = document.createElement('aside');
    rail.className = 'lm-product-rail';
    rail.setAttribute('aria-label', 'Barra lateral');
    const railLinks = document.createElement('nav');
    railLinks.id = 'lm-rail-links';
    railLinks.className = 'lm-rail-links';
    railLinks.setAttribute('aria-label', 'Navegação principal');
    const railTop = document.createElement('div');
    railTop.className = 'lm-rail-top';
    railTop.innerHTML = '<span>Áreas de trabalho</span>';
    const railToggle = action('Recolher barra lateral', 'collapse');
    railToggle.className = 'lm-rail-toggle';
    railToggle.setAttribute('aria-controls', 'lm-rail-links');
    railTop.append(railToggle);
    rail.append(railTop, railLinks);
    document.body.append(rail);
    const heading = document.createElement('div');
    heading.className = 'lm-sidebar-heading';
    heading.innerHTML =
      '<div><h2 id="lm-destinations-title">Todos os destinos</h2><p>Escolha uma área ou busque pelo nome da tela.</p></div>';
    const closeButton = action('Fechar navegação', 'close');
    closeButton.classList.add('lm-sidebar-close');
    heading.append(closeButton);
    host.append(heading);
    const search = document.createElement('div');
    search.className = 'lm-destination-search';
    const body = document.createElement('div');
    body.className = 'lm-destination-body';
    const nav = document.createElement('nav');
    nav.className = 'lm-sidebar-links';
    nav.setAttribute('aria-label', 'Áreas de trabalho');
    const find = document.createElement('input');
    find.type = 'search';
    find.id = 'product-destination-search';
    find.placeholder = 'Buscar destino';
    find.setAttribute('aria-label', 'Buscar destino');
    const empty = document.createElement('p');
    empty.textContent = 'Nenhum destino corresponde à busca.';
    empty.hidden = true;
    empty.setAttribute('role', 'status');
    const searchIcon = icon('search');
    search.append(searchIcon, find);
    body.append(nav, empty);
    host.append(search, body);
    const normalize = (term) =>
      term
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();
    function filterMenu() {
      const term = normalize(find.value.trim());
      let visible = false;
      for (const section of nav.children) {
        let groupVisible = false;
        for (const link of section.querySelectorAll('a')) {
          link.hidden = !normalize(link.textContent).includes(term);
          groupVisible ||= !link.hidden;
        }
        section.hidden = !groupVisible;
        visible ||= groupVisible;
      }
      empty.hidden = visible;
      body.scrollTop = 0;
    }
    find.addEventListener('input', filterMenu);

    function renderMenu(manager) {
      const focused = document.activeElement;
      const focusedList = nav.contains(focused)
        ? nav
        : railLinks.contains(focused)
          ? railLinks
          : null;
      const focusedRoute = focusedList ? focused.dataset.route : null;
      nav.replaceChildren();
      railLinks.replaceChildren();
      const path = destinationPath();
      const destinations =
        role === 'professional'
          ? [
              [
                'Minha agenda',
                [
                  ['/profissional/meu-dia', 'Meu dia', 'calendar'],
                  ['/profissional/atendimentos', 'Meus atendimentos', 'list'],
                ],
              ],
            ]
          : groups;
      for (const [label, items] of destinations) {
        const section = document.createElement('div');
        section.className = 'lm-sidebar-group';
        const title = document.createElement('span');
        title.className = 'lm-sidebar-section';
        title.textContent = label;
        const railSection = document.createElement('div');
        railSection.className = 'lm-rail-group';
        const railTitle = document.createElement('h2');
        railTitle.textContent = label;
        railSection.append(railTitle);
        const available =
          label === 'Funcionamento'
            ? [[agendaSettings, 'Configuração da agenda', 'configuration', 'manager'], ...items]
            : items;
        for (const [href, text, name, access] of available) {
          if (access && !manager) continue;
          if (access === 'legacy' && window.LMRuntime?.messagingProvider === 'baileys') continue;
          const link = document.createElement('a');
          link.className = 'lm-sidebar-item';
          link.href = href;
          link.dataset.route = href;
          link.title = text;
          link.setAttribute('aria-label', text);
          if (path === href) link.setAttribute('aria-current', 'page');
          const span = document.createElement('span');
          span.className = 'lm-sidebar-label';
          span.textContent = text;
          link.append(icon(name), span);
          const railLink = link.cloneNode(true);
          railLink.className = 'lm-rail-link';
          if (role === 'operator' && href === '/atendente/consulta.html') link.id = 'buttonConsult';
          if (href === '/jornada' && path !== href) {
            bindJourneyOrigin(link);
            bindJourneyOrigin(railLink);
          }
          section.append(link);
          railSection.append(railLink);
        }
        if (section.childElementCount) {
          section.prepend(title);
          nav.append(section);
          railLinks.append(railSection);
        }
      }
      filterMenu();
      const activeLink = railLinks.querySelector('[aria-current="page"]');
      if (activeLink) {
        const top =
          activeLink.getBoundingClientRect().top -
          railLinks.getBoundingClientRect().top +
          railLinks.scrollTop;
        if (top + activeLink.offsetHeight > railLinks.clientHeight || top < railLinks.scrollTop)
          railLinks.scrollTop = Math.max(0, top - railLinks.clientHeight / 2);
      }
      if (focusedRoute) {
        const next = [...focusedList.querySelectorAll('a')].find(
          (link) => link.dataset.route === focusedRoute && !link.hidden,
        );
        (
          next ||
          focusedList.querySelector('[aria-current]') ||
          (focusedList === nav ? find : railToggle)
        ).focus();
      }
    }
    renderMenu(
      manager ?? (role === 'supervisor' || ['1', '2'].includes(sessionStorage.getItem('perfil'))),
    );
    if (manager === undefined && role === 'operator' && typeof fetch === 'function')
      fetch('/auth/me', { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .then((account) => {
          if (account && String(account.id) === sessionStorage.getItem('fkid')) {
            sessionStorage.setItem('perfil', account.perfil);
            const profileLabel = document.querySelector('.op-account small');
            if (profileLabel)
              profileLabel.textContent =
                Number(account.perfil) === 1
                  ? 'Gestor'
                  : Number(account.perfil) === 2
                    ? 'Supervisor'
                    : 'Atendente';
            renderMenu([1, 2].includes(Number(account.perfil)));
          }
        })
        .catch(() => {});
    const footer = document.createElement('div');
    footer.className = 'lm-sidebar-footer';
    const extras = document.createElement('div');
    extras.className = 'lm-sidebar-extras';
    const footerLabel = document.createElement('span');
    footerLabel.className = 'lm-destination-footer-label';
    footerLabel.textContent = 'Ajustes da interface';
    footer.append(footerLabel, extras);
    const theme = action('Tema escuro', 'moon');
    theme.dataset.themeToggle = '';
    theme.setAttribute('role', 'switch');
    theme.setAttribute('aria-checked', 'false');
    const indicator = document.createElement('span');
    indicator.className = 'lm-theme-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    theme.append(indicator);
    extras.append(theme);
    const collapse = action('Recolher barra lateral', 'collapse');
    collapse.classList.add('lm-sidebar-collapse');
    extras.append(collapse);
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
      const text = collapsed ? 'Expandir barra lateral' : 'Recolher barra lateral';
      railToggle.setAttribute('aria-expanded', String(!collapsed));
      for (const control of [collapse, railToggle]) {
        control.title = text;
        control.setAttribute('aria-label', text);
        control.querySelector('.lm-sidebar-label').textContent = text;
      }
    }
    let background = [];
    function close({ focus = false } = {}) {
      background.forEach(([node, inert]) => {
        node.inert = inert;
      });
      background = [];
      host.hidden = true;
      host.removeAttribute('role');
      host.removeAttribute('aria-modal');
      document.body.classList.remove('lm-sidebar-open');
      mobile.setAttribute('aria-expanded', 'false');
      scrim.hidden = true;
      if (focus) mobile.focus();
    }
    function open() {
      if (document.body.classList.contains('lm-sidebar-open')) return;
      background = [
        ...document.querySelectorAll(
          '.px-content,.op-workspace,.op-history,.lm-journey-main,.lm-topbar,.lm-skip,.lm-product-rail',
        ),
      ].map((node) => [node, node.inert]);
      background.forEach(([node]) => {
        node.inert = true;
      });
      find.value = '';
      filterMenu();
      host.hidden = false;
      host.setAttribute('role', 'dialog');
      host.setAttribute('aria-modal', 'true');
      document.body.classList.add('lm-sidebar-open');
      mobile.setAttribute('aria-expanded', 'true');
      scrim.hidden = false;
      body.scrollTop = 0;
      // Don't open the virtual keyboard before a person chooses to search.
      closeButton.focus({ preventScroll: true });
    }
    sync();
    window.LMTheme?.sync();
    function toggleRail() {
      collapsed = !collapsed;
      sync();
      try {
        if (key) localStorage.setItem(key, collapsed ? 'collapsed' : 'expanded');
      } catch (_) {
        /* Optional persistence. */
      }
    }
    collapse.addEventListener('click', toggleRail);
    railToggle.addEventListener('click', toggleRail);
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
    journeyReturn,
    activeSection: () =>
      groups.find(([, items]) => items.some(([href]) => href === currentPath()))?.[0],
    action,
    preferences,
    open: () => current?.open(),
    close: (options) => current?.close(options),
  };
})();
