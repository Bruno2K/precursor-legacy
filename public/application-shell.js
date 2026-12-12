(function () {
  'use strict';
  function checkManagementAccess() {
    if (typeof window.fetch !== 'function') return;
    window
      .fetch('/auth/me', { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        if (response.status === 401) {
          location.replace('/supervisor/');
          return;
        }
        if (!response.ok) return;
        const account = await response.json();
        const profile = Number(account.perfil);
        if (profile === 3) {
          location.replace('/atendente/chat.html?aviso=gestao');
          return;
        }
        if ([1, 2].includes(profile)) {
          sessionStorage.setItem('perfil', profile);
          document.body.dataset.lmProfile = String(profile);
          const label = document.querySelector('.op-account-identity small');
          if (label) label.textContent = profile === 1 ? 'Gestor' : 'Supervisor';
        }
      })
      .catch(() => {});
  }
  function initialize() {
    var main =
      document.querySelector('main') ||
      document.querySelector('.px-content, .mainContent, .chat-section');
    if (main) {
      main.id = main.id || 'main-content';
      main.setAttribute('tabindex', '-1');
      if (main.matches('.px-content')) main.setAttribute('role', 'main');
    }
    var skip = document.createElement('a');
    skip.className = 'lm-skip';
    skip.href = '#' + (main ? main.id : 'main-content');
    skip.textContent = 'Ir para o conteúdo';
    if (main)
      skip.addEventListener('click', (event) => {
        event.preventDefault();
        main.focus();
        main.scrollIntoView?.({ block: 'start' });
      });
    document.body.prepend(skip);
    document.querySelectorAll('.modal').forEach(function (dialog, index) {
      const title = dialog.querySelector('.modal-title');
      dialog.setAttribute('role', 'dialog');
      if (title) {
        title.id = title.id || 'lm-dialog-title-' + index;
        dialog.setAttribute('aria-labelledby', title.id);
      }
      dialog.querySelectorAll('.close').forEach((button) => {
        if (!button.textContent.trim() || button.textContent.trim() === '×')
          button.setAttribute('aria-label', 'Fechar diálogo');
      });
    });
    // The same vector and box model center every icon-only close control.
    document
      .querySelectorAll(
        '.modal button.close,.modal button.close-icon,[data-details-close],[data-settings-close]',
      )
      .forEach((button) => {
        const text = button.textContent.trim();
        if (text && !['×', '✕', 'X', 'x'].includes(text)) return;
        button.classList.add('lm-close-button');
        button.type = 'button';
        if (!button.hasAttribute('aria-label')) button.setAttribute('aria-label', 'Fechar diálogo');
        button.innerHTML =
          '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg>';
      });
    document.querySelectorAll('input:not([type=hidden]),select,textarea').forEach(function (input) {
      if (!input.labels?.length && !input.hasAttribute('aria-label'))
        input.setAttribute('aria-label', input.placeholder || input.name || input.id || 'Campo');
    });
    if (document.body.classList.contains('lm-supervisor')) {
      window.LMSidebar?.mount(document.querySelector('[data-lm-sidebar]'), 'supervisor');
      checkManagementAccess();
    }
    if (new URLSearchParams(location.search).get('aviso') === 'gestao') {
      const note = document.createElement('p');
      note.className = 'op-access-note';
      note.setAttribute('role', 'status');
      note.textContent =
        'Seu perfil tem acesso à área de atendimento. A gestão exige outro perfil.';
      document.querySelector('.work-queue-header, .op-inbox-heading')?.after(note);
    }
    var subtitles = {
      'dashboard.html':
        'Acompanhe a fila, a distribuição dos atendimentos e a atividade da equipe.',
      'agentes.html': 'Gerencie os acessos e a equipe de atendimento.',
      'clientes.html': 'Cadastre, consulte e atualize os dados dos clientes.',
      'cadsta.html': 'Organize os motivos usados na conclusão de cada atendimento.',
      'mailing.html': 'Consulte as listas de contatos e acompanhe suas importações.',
      'template.html': 'Organize os modelos de mensagem utilizados pela equipe.',
      'atendein.html': 'Consulte conversas, responsáveis, transferências e encerramentos.',
      'report1.html': 'Investigue o histórico com filtros de período, contato e responsável.',
      'report2.html': 'Acompanhe os indicadores consolidados de atendimento.',
    };
    var header = document.querySelector('.page-header');
    if (header) {
      var eyebrow = document.createElement('div');
      eyebrow.className = 'lm-eyebrow';
      eyebrow.textContent = window.LMSidebar?.activeSection() || 'Gestão';
      header.prepend(eyebrow);
      var subtitle = document.createElement('p');
      subtitle.className = 'lm-subtitle';
      subtitle.textContent = subtitles[location.pathname.split('/').pop()] || '';
      var heading = document.createElement('div');
      heading.className = 'lm-page-heading';
      heading.append(eyebrow, header.querySelector('h1'), subtitle);
      var actions = document.createElement('div');
      actions.className = 'lm-page-actions';
      Array.from(header.children)
        .reverse()
        .forEach(function (child) {
          if (child !== heading && child !== eyebrow) actions.append(child);
        });
      header.append(heading, actions);
    }
    if (window.LMRuntime?.messagingProvider === 'baileys')
      document.querySelectorAll('[data-legacy-messaging]').forEach((item) => {
        item.hidden = true;
      });
    document.querySelectorAll('.ubcDashGrid').forEach(function (grid, index) {
      grid.classList.add(index === 0 ? 'lm-metrics-grid' : 'lm-channel-grid');
    });
    document.querySelectorAll('.lm-supervisor .px-content table').forEach(function (table) {
      if (table.closest('.dt-container, .table-responsive, .lm-table-scroll, td')) return;
      var container = document.createElement('div');
      container.className = 'lm-table-scroll';
      table.before(container);
      container.append(table);
    });
    document.querySelectorAll('.px-footer').forEach(function (footer) {
      footer.textContent = 'Retorna · Atendimento e gestão';
    });
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
