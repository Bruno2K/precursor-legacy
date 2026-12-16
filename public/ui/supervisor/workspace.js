(function () {
  'use strict';
  function initialize() {
    if (!document.body.classList.contains('lm-supervisor')) return;
    const page = document.body.dataset.supervisorPage;
    const eyebrow = document.querySelector('.lm-eyebrow');
    if (eyebrow) eyebrow.textContent = window.LMSidebar?.activeSection() || 'Gestão';
    const subtitles = {
      dashboard: 'Uma visão do trabalho em andamento, da fila e da disponibilidade da equipe.',
      report1:
        'Investigue os atendimentos e suas mensagens. Consulte o histórico ou exporte os dados.',
      report2:
        'Investigue os atendimentos e suas mensagens. Consulte o histórico ou exporte os dados.',
      agentes: 'Organize a equipe, os perfis de acesso e os bloqueios de atendimento.',
      cadsta: 'Padronize os motivos e a classificação de efetividade dos encerramentos.',
      mailing: 'Prepare as listas e associe um modelo de mensagem para a operação.',
      template: 'Mantenha os textos e as imagens que a equipe utiliza nas abordagens.',
      atendein: 'Acompanhe a carteira ativa e intervenha nos atendimentos quando necessário.',
    };
    const subtitle = document.querySelector('.lm-subtitle');
    if (subtitle) subtitle.textContent = subtitles[page] || '';
    document
      .querySelectorAll('.page-header-form')
      .forEach((form) => form.addEventListener('submit', (e) => e.preventDefault()));
    const account = document.getElementById('lboperador');
    if (account && !account.textContent.trim())
      account.textContent = sessionStorage.getItem('fkname') || 'Supervisor';
    const accountMenu = account?.closest('[data-bs-toggle="dropdown"]');
    if (accountMenu) {
      accountMenu.setAttribute('aria-label', 'Menu da conta: ' + account.textContent.trim());
      accountMenu.title = 'Opções da conta';
    }
    window.LMTabs?.mount(document, '[data-sup-tab]:not([hidden])');
    document.addEventListener('lm:tabchange', (event) => {
      if (event.detail.panel.startsWith('sup-team-'))
        document.getElementById('sup-team-count').hidden = !['sup-team-0', 'sup-team-1'].includes(
          event.detail.panel,
        );
    });
    document
      .querySelectorAll(
        document.body.dataset.supervisorPage === 'agentes'
          ? '[data-legacy-empty-disabled]'
          : '#tbodyz,#tbodyb',
      )
      .forEach((tbody) => {
        function emptyState() {
          const existing = tbody.querySelector('[data-sup-empty]');
          const hasRows = Array.from(tbody.children).some(
            (row) => !row.hasAttribute('data-sup-empty'),
          );
          if (hasRows) {
            existing?.remove();
            return;
          }
          if (existing) return;
          const row = document.createElement('tr');
          row.dataset.supEmpty = '';
          const cell = document.createElement('td');
          cell.colSpan = tbody.closest('table').querySelector('tr')?.children.length || 1;
          cell.className = 'sup-empty-cell';
          cell.textContent =
            tbody.id === 'tbodyb'
              ? 'Nenhum bloqueio de acesso registrado.'
              : 'Nenhum registro corresponde à busca.';
          row.append(cell);
          tbody.append(row);
        }
        emptyState();
        new MutationObserver(emptyState).observe(tbody, { childList: true });
      });
    // Labels on management dialogs are structural, instead of placeholder-only forms.
    document
      .querySelectorAll(
        '.modal input[id]:not([type=hidden]):not([type=radio]):not([type=checkbox]):not([type=file]),.modal textarea[id]',
      )
      .forEach((field) => {
        if (field.labels?.length || !field.placeholder) return;
        const label = document.createElement('label');
        label.htmlFor = field.id;
        label.className = 'sup-dialog-label';
        label.textContent = field.placeholder;
        field.before(label);
      });
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
