(function () {
  'use strict';
  const $ = window.jQuery,
    Swal = window.Swal,
    security = window.LMSecurity,
    socket = window.LMTransport.getSocket();
  const scope = new URLSearchParams(location.search).get('presence') || 'all';
  const element = document.getElementById('tbodyNew');
  let table,
    pending = false,
    transferRecord,
    closeRecord,
    historySession;
  const route = new URLSearchParams(location.hash.slice(1));
  let requestedSession = route.get('focusSession');
  const parse = (value) => (typeof value === 'string' ? JSON.parse(value) : value);
  const refresh = () => socket.emit('bi-getatendein', { presence: scope });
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
      input: 'select',
      inputOptions: options,
      inputLabel: label,
      inputPlaceholder: 'Selecione uma opção',
      showCancelButton: true,
      focusCancel: true,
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
  socket.lmInlineErrors = new Set(['bi-supTransferAgent', 'bi-close_chat_super']);
  socket.on('connect', () => {
    socket.emit('add user', {});
    refresh();
  });
  socket.on('carteira_context', (value) => {
    const node = document.getElementById('sup-carteira-context');
    if (node)
      node.textContent =
        'Carteira recebida: ' +
        value.count +
        ' de ' +
        value.total +
        ' · atualizada às ' +
        new Date(value.updatedAt).toLocaleTimeString('pt-BR');
  });
  socket.on('bi-getatendein', (value) => {
    if (!pending) render(parse(value));
  });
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
      $('#modalHistorico').modal();
    } catch {
      window.LMFeedback.notice('Não foi possível exibir a conversa.');
    }
  });
  const review = document.getElementById('sup-review-link');
  const reviewPanel = document.getElementById('sup-review-panel');
  const carteira = document.getElementById('sup-carteira-panel');
  const carteiraLink = document.getElementById('sup-carteira-link');
  function showArea(focus = false) {
    if (!reviewPanel) return;
    const pendingView = new URLSearchParams(location.search).get('visao') === 'pendencias';
    reviewPanel.hidden = !pendingView;
    carteira.hidden = pendingView;
    (pendingView ? review : carteiraLink).setAttribute('aria-current', 'page');
    (pendingView ? carteiraLink : review).removeAttribute('aria-current');
    if (pendingView) {
      window.LMStaffRequests.openReview(review, null, reviewPanel);
    } else {
      window.LMStaffRequests.closeReview();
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
  document.addEventListener('DOMContentLoaded', () => showArea(), { once: true });
  element.addEventListener('click', (event) => {
    const button = event.target.closest('[data-conversation-action]');
    if (!button || !socket.connected || pending) return;
    const record = table.row(button.closest('tr')).data();
    if (!record) return;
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
      socket.emit('bi-livehistory', { sessionid: record.sessionid });
    } else if (button.dataset.conversationAction === 'transfer') {
      transferRecord = record;
      socket.emit('bi-searchTransfer', { oper: record.fkto });
    } else {
      closeRecord = record;
      socket.emit('bi-statusen', { mobile: String(record.mobile) });
    }
  });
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
    if (table) {
      table.clear().rows.add(records).draw(false);
      return;
    }
    table = $(element).DataTable({
      data: records,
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
        { data: 'fkname', render: window.DataTable.render.text() },
        { data: 'protocolo', render: window.DataTable.render.text() },
        {
          data: null,
          orderable: false,
          render: (_value, type) =>
            type === 'display'
              ? '<div class="lm-record-actions"><button type="button" class="btn btn-primary" data-conversation-action="history">Ver conversa</button><button type="button" class="btn btn-default" data-conversation-action="requests">Solicitações</button><button type="button" class="btn btn-success" data-conversation-action="transfer">Transferir</button><button type="button" class="btn btn-danger" data-conversation-action="close">Encerrar</button></div>'
              : '',
        },
      ],
      createdRow(row, record) {
        Array.from(row.cells).forEach(
          (cell, index) =>
            (cell.dataset.label = ['Contato', 'Responsável', 'Protocolo', 'Ações'][index]),
        );
        row
          .querySelectorAll('button')
          .forEach((button) =>
            button.setAttribute('aria-label', button.textContent + ': ' + context(record)),
          );
      },
      language: {
        emptyTable: 'Nenhum atendimento encontrado',
        info: '_START_–_END_ de _TOTAL_ atendimentos',
        infoEmpty: 'Nenhum atendimento no resultado',
        infoFiltered: ' (de _MAX_ no recorte)',
        lengthMenu: '',
        zeroRecords: 'Nenhum registro encontrado',
        search: 'Pesquisar: ',
        paginate: { next: 'Próximo', previous: 'Anterior', first: 'Primeiro', last: 'Último' },
        aria: {
          orderable: 'Ativar para ordenar',
          orderableReverse: 'Ativar para inverter a ordem',
          orderableRemove: 'Ativar para remover a ordenação',
        },
      },
      drawCallback() {
        const api = this.api(),
          paging = api.table().container().querySelector('.dt-paging');
        if (paging) paging.hidden = api.page.info().pages <= 1;
      },
      pageLength: 8,
      destroy: true,
      ordering: true,
      searching: true,
    });
  }
})();
