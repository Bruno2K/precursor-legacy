(function () {
  'use strict';
  const $ = window.jQuery,
    Swal = window.Swal,
    security = window.LMSecurity,
    socket = window.LMTransport.getSocket();
  const scope = new URLSearchParams(location.search).get('presence') || 'all';
  const scopeLabels = new Map([
    ['online', 'Com atendentes online'],
    ['offline', 'Com atendentes offline'],
    ['unassigned', 'Sem responsável'],
  ]);
  const get = (id) => document.getElementById(id);
  const element = get('tbodyNew'),
    scopeTitle = get('sup-carteira-title'),
    results = get('sup-live-results'),
    count = get('sup-live-count'),
    status = get('sup-live-status'),
    summary = get('sup-carteira-context'),
    search = get('sup-live-search'),
    owners = get('sup-owner-filter'),
    modal = $('#modalHistorico');
  const number = new Intl.NumberFormat('pt-BR');
  const quantity = (total) =>
    number.format(total) + (total === 1 ? ' atendimento' : ' atendimentos');
  let table,
    currentRecord,
    currentSession,
    pending = false,
    transferRecord,
    closeRecord,
    historySession,
    historyTrigger,
    scopedRecords;
  const route = new URLSearchParams(location.hash.slice(1));
  let requestedSession = route.get('focusSession');
  const parse = (value) => (typeof value === 'string' ? JSON.parse(value) : value);
  function listStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }
  function refresh() {
    scopedRecords = null;
    listStatus(table ? 'Atualizando atendimentos…' : 'Carregando atendimentos…');
    socket.emit('bi-getatendein', { presence: scope });
  }
  const context = (record) =>
    (record.name || 'Contato sem nome') +
    ' · ' +
    record.mobile +
    ' · Protocolo ' +
    record.protocolo;
  async function command(event, payload) {
    if (!socket.connected) {
      Swal.showValidationMessage('Sem conexão. Aguarde a reconexão.');
      return false;
    }
    if (pending) return false;
    pending = true;
    return new Promise((resolve) =>
      socket.timeout(30000).emit(event, payload, (error, result) => {
        pending = false;
        if (error || !result?.ok) {
          Swal.showValidationMessage(
            error
              ? 'Resultado não confirmado. Confira a carteira antes de repetir.'
              : result?.message || 'Não foi possível concluir.',
          );
          resolve(false);
        } else resolve(true);
      }),
    );
  }
  function choose({ title, text, label, options, event, payload, confirm }) {
    return Swal.fire({
      title,
      text,
      customClass: { popup: 'portfolio-confirmation' },
      input: 'select',
      inputOptions: options,
      inputLabel: label,
      inputPlaceholder: 'Selecione uma opção',
      showCancelButton: true,
      focusCancel: true,
      didOpen: () => Swal.getCancelButton()?.focus(),
      reverseButtons: true,
      confirmButtonText: confirm,
      cancelButtonText: 'Cancelar',
      showLoaderOnConfirm: true,
      allowOutsideClick: () => !Swal.isLoading(),
      allowEscapeKey: () => !Swal.isLoading(),
      inputValidator: (value) => (value ? undefined : 'Selecione uma opção.'),
      preConfirm: (value) => command(event, payload(value)),
    }).then((result) => {
      if (result.isConfirmed) refresh();
    });
  }
  socket.lmInlineErrors = new Set(['bi-supTransferAgent', 'bi-close_chat_super', 'bi-getatendein']);
  socket.on('connect', () => {
    socket.emit('add user', {});
    refresh();
  });
  socket.on('carteira_context', (value) => {
    if (value.presence !== scope || pending) return;
    if (scope !== 'all' && !scopedRecords) return;
    const updatedAt = new Date(value.updatedAt).toLocaleTimeString('pt-BR');
    summary.textContent =
      scope === 'all'
        ? 'Atualizada às ' + updatedAt
        : 'Carteira completa: ' + quantity(value.total) + ' · atualizada às ' + updatedAt;
    if (scopedRecords) {
      const records = scopedRecords;
      scopedRecords = null;
      render(records);
    }
  });
  socket.on('bi-getatendein', (value) => {
    if (pending) return;
    const records = parse(value);
    if (scope === 'all') render(records);
    else {
      // Transferências também publicam a lista inteira, sem carteira_context.
      scopedRecords = records;
    }
  });
  socket.on('operation_error', (error) => {
    if (error.event !== 'bi-getatendein') return;
    scopedRecords = null;
    const message = error.message?.trim();
    listStatus(
      'Não foi possível carregar a carteira.' +
        (message ? ' ' + message : '') +
        (table ? ' Exibindo a última lista recebida.' : ''),
    );
  });
  function connectionLost() {
    scopedRecords = null;
    listStatus(
      table
        ? 'Sem conexão. Exibindo a última lista recebida.'
        : 'Sem conexão. Aguardando reconexão para carregar os atendimentos.',
    );
  }
  socket.on('connect_error', connectionLost);
  socket.on('bi-searchTransfer', (value) => {
    if (!transferRecord) return;
    const record = transferRecord;
    transferRecord = null;
    const options = Object.fromEntries(parse(value).map((person) => [person.id, person.nome]));
    choose({
      title: 'Transferir atendimento',
      text: context(record),
      label: 'Atendente de destino',
      options,
      event: 'bi-supTransferAgent',
      payload: (id) => ({ newOper: id, session: record.sessionid, oldOper: record.fkto }),
      confirm: 'Transferir',
    });
  });
  socket.on('bi-statusen', (value) => {
    if (!closeRecord) return;
    const record = closeRecord;
    closeRecord = null;
    const options = Object.fromEntries(
      parse(value).status.map((reason) => [reason.id, reason.descricao]),
    );
    choose({
      title: 'Encerrar atendimento',
      text: context(record) + '. Selecione o motivo para concluir o atendimento.',
      label: 'Motivo do encerramento',
      options,
      event: 'bi-close_chat_super',
      payload: (id) => ({ sessionid: record.sessionid, status: id }),
      confirm: 'Encerrar',
    });
  });
  socket.on('bi-livehistory', (value) => {
    try {
      const contacts = parse(value.contacts),
        logs = parse(value.logs);
      if (!contacts.some((contact) => contact.sessionid === historySession)) return;
      if (!logs.length) {
        window.LMFeedback.notice('Nenhuma mensagem disponível para este atendimento.');
        return;
      }
      window.LMHistory.render(contacts, logs, 'chathistory');
      get('chathistory').scrollTop = 0;
      modal.modal('show');
    } catch {
      window.LMFeedback.notice('Não foi possível exibir a conversa.');
    }
  });
  const review = get('sup-review-link'),
    reviewPanel = get('sup-review-panel'),
    carteira = get('sup-carteira-panel'),
    carteiraLink = get('sup-carteira-link'),
    recordView = get('portfolio-record'),
    recordTitle = get('portfolio-contact'),
    recordStatus = get('portfolio-record-status');

  if (scopeLabels.has(scope)) {
    scopeTitle.textContent = scopeLabels.get(scope);
    get('sup-carteira-reset').hidden = false;
    carteiraLink.href += '?presence=' + scope;
    review.href += '&presence=' + scope;
  }
  modal.on('shown.bs.modal', () => get('fecharhis').focus());
  modal.on('hidden.bs.modal', () => {
    if (historyTrigger?.getClientRects().length && !historyTrigger.disabled) historyTrigger.focus();
    else if (!recordView.hidden) recordTitle.focus();
    else (reviewPanel.hidden ? scopeTitle : review).focus();
    historyTrigger = null;
    historySession = null;
  });
  function findRowControl(sessionId) {
    return Array.from(element.querySelectorAll('[data-open-record]')).find(
      (control) => table.row(control.closest('tr')).data()?.sessionid === sessionId,
    );
  }
  function presentRecord(record, focus = false) {
    currentRecord = record;
    currentSession = record.sessionid;
    carteira.hidden = true;
    recordView.hidden = false;
    recordTitle.textContent = record.name || 'Contato sem nome';
    get('portfolio-owner').textContent = record.fkname || (record.fkto ? '—' : 'Sem responsável');
    get('portfolio-protocol').textContent = record.protocolo || '—';
    get('portfolio-phone').textContent = record.mobile || '—';
    get('portfolio-code').textContent = record.codigoDoador || '—';
    for (const action of recordView.querySelectorAll('[data-conversation-action]')) {
      action.disabled = !socket.connected;
      action.setAttribute('aria-label', action.textContent.trim() + ': ' + context(record));
    }
    recordStatus.textContent = '';
    if (focus) {
      recordTitle.focus({ preventScroll: true });
      recordView.scrollIntoView?.({ block: 'start' });
    }
  }
  get('portfolio-return').addEventListener('click', () => {
    const row = findRowControl(currentSession);
    showArea();
    (row || scopeTitle).focus();
  });
  socket.on('disconnect', () => {
    connectionLost();
    if (!recordView || recordView.hidden) return;
    recordStatus.textContent = 'Sem conexão. Aguarde a atualização antes de agir.';
    for (const action of recordView.querySelectorAll('[data-conversation-action]'))
      action.disabled = true;
  });
  function showArea(focus = false) {
    if (!recordView) return;
    recordView.hidden = true;
    currentRecord = null;
    currentSession = null;
    historySession = null;
    transferRecord = null;
    closeRecord = null;
    if (!reviewPanel) return;
    const pendingView = new URLSearchParams(location.search).get('visao') === 'pendencias';
    reviewPanel.hidden = !pendingView;
    carteira.hidden = pendingView;
    (pendingView ? review : carteiraLink).setAttribute('aria-current', 'page');
    (pendingView ? carteiraLink : review).removeAttribute('aria-current');
    if (pendingView) {
      window.LMStaffRequests.openReview(review, null, reviewPanel);
    } else {
      window.LMStaffRequests?.closeReview?.();
      if (focus) carteiraLink.focus();
    }
  }
  for (const link of [review, carteiraLink])
    link?.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      history.pushState(history.state, '', link.href);
      showArea(true);
    });
  window.addEventListener('popstate', () => showArea(true));
  showArea();
  element.addEventListener('click', (event) => {
    const button = event.target.closest('[data-open-record]');
    if (button) presentRecord(table.row(button.closest('tr')).data(), true);
  });
  recordView?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-conversation-action]');
    if (!button || !socket.connected || pending || !currentRecord) return;
    const record = currentRecord;
    if (button.dataset.conversationAction === 'requests') {
      window.LMStaffRequests.open({
        sessionId: record.sessionid,
        mobile: record.mobile,
        contact: record.name,
        protocol: record.protocolo,
        trigger: button,
      });
    } else if (button.dataset.conversationAction === 'history') {
      historySession = record.sessionid;
      historyTrigger = button;
      socket.emit('bi-livehistory', { sessionid: record.sessionid });
    } else if (button.dataset.conversationAction === 'transfer') {
      transferRecord = record;
      socket.emit('bi-searchTransfer', { oper: record.fkto });
    } else {
      closeRecord = record;
      socket.emit('bi-statusen', { mobile: String(record.mobile) });
    }
  });
  search.addEventListener('input', () => table?.search(search.value).draw());
  owners.addEventListener('change', () =>
    table?.column(1).search(owners.value, { exact: true }).draw(),
  );

  function updateOwners(records) {
    const values = [...new Set(records.map(({ fkname }) => fkname).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'pt-BR'),
    );
    const selected = owners.value;
    if (
      values.length !== owners.options.length - 1 ||
      values.some((value, index) => owners.options[index + 1]?.value !== value)
    ) {
      owners.replaceChildren(new Option('Todos os responsáveis', ''));
      for (const value of values) owners.add(new Option(value, value));
    }
    owners.value = values.includes(selected) ? selected : '';
    owners.disabled = values.length === 0;
    if (selected && !owners.value) table?.column(1).search('');
  }

  function render(records) {
    const requested =
      requestedSession && records.find(({ sessionid }) => sessionid === requestedSession);
    if (requested) {
      requestedSession = null;
      const requestId = route.get('solicitacao');
      if (requestId) {
        window.LMStaffRequests.open({
          sessionId: requested.sessionid,
          mobile: requested.mobile,
          contact: requested.name,
          protocol: requested.protocolo,
          requestId,
          trigger: review,
        });
      } else {
        historySession = requested.sessionid;
        socket.emit('bi-livehistory', { sessionid: historySession });
      }
    }
    if (currentSession && !recordView.hidden) {
      const updated = records.find(({ sessionid }) => sessionid === currentSession);
      if (updated) presentRecord(updated);
      else {
        currentRecord = null;
        recordStatus.textContent =
          'Este atendimento saiu do recorte. Volte para atualizar sua seleção.';
        for (const action of recordView.querySelectorAll('[data-conversation-action]'))
          action.disabled = true;
      }
    }
    listStatus('');
    results.hidden = false;
    updateOwners(records);
    if (table) {
      const focused = document.activeElement;
      const focusedSession = focused.matches('[data-open-record]')
        ? table.row(focused.closest('tr')).data()?.sessionid
        : null;
      table.clear().rows.add(records).draw(false);
      const info = table.page.info();
      if (info.pages && info.page >= info.pages) table.page('last').draw('page');
      if (focusedSession) (findRowControl(focusedSession) || scopeTitle).focus();
      return;
    }
    table = $(element).DataTable({
      data: records,
      autoWidth: false,
      search: { search: search.value },
      layout: { topStart: null, topEnd: null },
      columns: [
        {
          data: 'name',
          render: (value, type, row) =>
            type === 'display'
              ? '<div class="lm-record-info"><strong>' +
                security.escapeText(value || 'Contato sem nome') +
                '</strong><small>' +
                security.escapeText(row.mobile) +
                '</small><small>Código do cliente: ' +
                security.escapeText(row.codigoDoador || '—') +
                '</small></div>'
              : [value, row.mobile, row.codigoDoador].join(' '),
        },
        {
          data: 'fkname',
          defaultContent: '',
          render: (value, type, row) =>
            type === 'display'
              ? security.escapeText(value || (row.fkto ? '—' : 'Sem responsável'))
              : value || '',
        },
        { data: 'protocolo', defaultContent: '—', render: window.DataTable.render.text() },
        {
          data: null,
          orderable: false,
          searchable: false,
          render: (_value, type) =>
            type === 'display'
              ? '<button type="button" class="btn sup-secondary" data-open-record>Abrir atendimento</button>'
              : '',
        },
      ],
      createdRow(row, record) {
        Array.from(row.cells).forEach(
          (cell, index) =>
            (cell.dataset.label = ['Contato', 'Responsável', 'Protocolo', 'Ação'][index]),
        );
        row
          .querySelectorAll('button')
          .forEach((button) =>
            button.setAttribute('aria-label', button.textContent + ': ' + context(record)),
          );
      },
      language: {
        emptyTable: 'Nenhum atendimento neste recorte.',
        thousands: '.',
        info: '_START_–_END_ de _TOTAL_ atendimentos',
        infoEmpty: 'Nenhum atendimento no resultado',
        infoFiltered: '',
        zeroRecords: 'Nenhum atendimento corresponde aos filtros.',
        paginate: { next: 'Próximo', previous: 'Anterior', first: 'Primeiro', last: 'Último' },
        aria: {
          orderable: 'Ativar para ordenar',
          orderableReverse: 'Ativar para inverter a ordem',
          orderableRemove: 'Ativar para remover a ordenação',
        },
      },
      drawCallback() {
        const api = this.api(),
          paging = api.table().container().querySelector('.dt-paging'),
          info = api.page.info();
        results.toggleAttribute('data-multipage', info.pages > 1);
        if (paging) paging.hidden = info.pages <= 1;
        count.hidden = info.recordsTotal === 0;
        const text =
          info.recordsDisplay === info.recordsTotal
            ? quantity(info.recordsTotal)
            : number.format(info.recordsDisplay) + ' de ' + quantity(info.recordsTotal);
        if (count.textContent !== text) count.textContent = text;
      },
      pageLength: 8,
      destroy: true,
      ordering: true,
      searching: true,
    });
  }
})();
