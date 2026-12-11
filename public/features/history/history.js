/* Closed-history list: server pagination preserves the full result set. */
(function () {
  'use strict';
  const socket = window.LMTransport.getSocket(),
    $ = window.jQuery;
  socket.lmInlineErrors = new Set(['bi-report2', 'bi-historyone']);
  const historyView = window.LMAttendanceConversationView.create({
    $,
    elements: {},
    renderers: window.LMMessageRenderers,
    cards: {},
    dates: window.LMAttendanceDates,
  });
  window.LMAttendanceModals.mount($);
  window.LMAttendanceWorkspace.mount();
  const get = (id) => document.getElementById(id);
  const form = get('op-history-filters'),
    status = get('op-history-status'),
    submit = get('btnBusca');
  let applied = null,
    sequence = 0,
    pending = null,
    failed = false;
  const titles = ['Contato', 'Protocolo', 'Encerramento', 'Motivo', 'Conversa e dados'];
  titles.forEach((title) => {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = title;
    get('tableHead').append(th);
  });
  const escape = window.LMSecurity.escapeText;
  const info = (lines) => window.LMRecords.info(lines).outerHTML;
  const table = $('#dataTable').DataTable({
    data: [],
    serverSide: true,
    processing: true,
    searching: false,
    ordering: false,
    pageLength: 20,
    lengthChange: false,
    scrollX: false,
    ajax(data, callback) {
      if (!applied) {
        callback({ draw: data.draw, data: [], recordsTotal: 0, recordsFiltered: 0 });
        return;
      }
      if (pending) clearTimeout(pending.timer);
      const requestId = String(++sequence);
      pending = { requestId, draw: data.draw, callback };
      pending.timer = setTimeout(
        () => fail('A consulta demorou mais que o esperado. Tente novamente.'),
        15000,
      );
      failed = false;
      submit.disabled = true;
      status.textContent = 'Buscando atendimentos encerrados…';
      socket.emit('bi-report2', { filters: applied, limit: data.start, requestId });
    },
    columns: [
      {
        data: 'nome',
        defaultContent: '',
        render: (value, type, item) =>
          type === 'display' ? info([value || 'Contato sem nome', item.mobile]) : value,
      },
      { data: 'protocolo', defaultContent: '', render: window.DataTable.render.text() },
      {
        data: 'data',
        defaultContent: '',
        render: (value, type, item) => (type === 'display' ? info([value, item.hora]) : value),
      },
      { data: 'status', defaultContent: '', render: window.DataTable.render.text() },
      {
        data: 'sessionid',
        render: (value, type, item) =>
          type === 'display'
            ? '<div class="lm-record-actions"><button type="button" class="op-history-action" data-history="' +
              window.LMSecurity.identifier(value) +
              '" aria-label="Ver conversa: ' +
              escape((item.nome || item.mobile) + ' · Protocolo ' + item.protocolo) +
              '">Ver conversa</button><button type="button" class="lm-record-details-button" data-record-details aria-expanded="false" aria-label="Mais dados: ' +
              escape((item.nome || item.mobile) + ' · Protocolo ' + item.protocolo) +
              '">Mais dados</button></div>'
            : value,
      },
    ],
    createdRow(row) {
      Array.from(row.cells).forEach((cell, index) => (cell.dataset.label = titles[index]));
    },
    drawCallback() {
      const api = this.api();
      const empty = api.table().body().querySelector('.dt-empty');
      if (empty && (!applied || failed))
        empty.textContent = failed
          ? 'Consulta não concluída. Confira a mensagem acima e tente novamente.'
          : 'Faça uma busca para consultar os seus atendimentos encerrados.';
      const paging = api.table().container().querySelector('.dt-paging');
      if (paging) paging.hidden = api.page.info().pages <= 1;
    },
    language: {
      emptyTable: 'Nenhum atendimento encerrado para exibir.',
      zeroRecords: 'Nenhum atendimento encerrado corresponde aos filtros.',
      processing: 'Buscando atendimentos…',
      info: '_START_–_END_ de _TOTAL_ atendimentos',
      infoEmpty: '0 atendimentos',
      paginate: { next: 'Próximo', previous: 'Anterior', first: 'Primeiro', last: 'Último' },
    },
  });
  function finish() {
    clearTimeout(pending?.timer);
    pending = null;
    submit.disabled = false;
  }
  function fail(message) {
    const request = pending;
    failed = true;
    finish();
    if (request)
      request.callback({ draw: request.draw, data: [], recordsTotal: 0, recordsFiltered: 0 });
    status.textContent = message;
  }
  form.addEventListener('input', () => {
    if (applied) get('op-history-dirty').hidden = false;
  });
  form.addEventListener('change', () => {
    if (applied) get('op-history-dirty').hidden = false;
  });
  for (const control of document.querySelectorAll('[data-history-days]'))
    control.addEventListener('click', () => {
      if (submit.disabled) return;
      const through = new Date();
      const from = new Date(through);
      from.setUTCDate(from.getUTCDate() - Number(control.dataset.historyDays) + 1);
      for (const [id, date] of [
        ['dateSearch', from],
        ['dateSearchEnd', through],
      ]) {
        const input = get(id);
        const value = date.toISOString().slice(0, 10);
        if (input._flatpickr) input._flatpickr.setDate(value);
        else input.value = value;
      }
      form.requestSubmit();
    });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const value = (id) => get(id).value.trim();
    const donor = value('codigoDoadorSearch');
    const filters = {
      mobile: value('phoneSearch'),
      codigoDoador: /^[\d.\-]+$/.test(donor) ? donor.replace(/[.\-]/g, '') : donor,
      protocolo: value('protocolSearch'),
    };
    const start = value('dateSearch'),
      end = value('dateSearchEnd');
    for (const id of ['dateSearch', 'dateSearchEnd']) {
      get(id).removeAttribute('aria-invalid');
      get(id)._flatpickr?.altInput?.removeAttribute('aria-invalid');
    }
    if (start || end) {
      const valid = (date) =>
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(date)) &&
        new Date(date).toISOString().slice(0, 10) === date;
      const invalid = !valid(start)
        ? 'dateSearch'
        : !valid(end) || start > end || Date.parse(end) - Date.parse(start) > 365 * 86400000
          ? 'dateSearchEnd'
          : null;
      if (invalid) {
        status.textContent = 'Informe as duas datas em ordem, com um período de até 366 dias.';
        get(invalid).setAttribute('aria-invalid', 'true');
        const visible = get(invalid)._flatpickr?.altInput || get(invalid);
        visible.setAttribute('aria-invalid', 'true');
        visible.focus();
        return;
      }
      filters.start = start + ' 00:00:00';
      filters.end = end + ' 23:59:59';
    } else {
      filters.start = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10) + ' 00:00:00';
      filters.end = new Date().toISOString().slice(0, 10) + ' 23:59:59';
    }
    applied = filters;
    get('op-history-dirty').hidden = true;
    get('op-history-applied').textContent =
      'Consulta aplicada: ' +
      filters.start.slice(0, 10).split('-').reverse().join('/') +
      ' a ' +
      filters.end.slice(0, 10).split('-').reverse().join('/') +
      [
        filters.mobile && 'Celular: ' + filters.mobile,
        filters.codigoDoador && 'Código: ' + filters.codigoDoador,
        filters.protocolo && 'Protocolo: ' + filters.protocolo,
      ]
        .filter(Boolean)
        .map((value) => ' · ' + value)
        .join('');
    table.ajax.reload(null, true);
  });
  socket.on('bi-report2', (payload) => {
    if (!pending || payload.requestId !== pending.requestId) return;
    const request = pending,
      rows = Array.isArray(payload.reportadata) ? payload.reportadata : [],
      count = Number(payload.count) || rows.length;
    finish();
    request.callback({
      draw: request.draw,
      data: rows,
      recordsTotal: count,
      recordsFiltered: count,
    });
    status.textContent = count + ' atendimento(s) encontrado(s).';
    get('op-history-timezone').textContent =
      'Período e encerramentos: ' +
      (payload.timezone ? 'UTC' + payload.timezone : 'fuso da operação') +
      '. A consulta considera a data do encerramento. Mensagens são apresentadas no fuso deste navegador.';
  });
  socket.on('operation_error', (error) => {
    if (error.event === 'bi-historyone') {
      status.textContent = error.message || 'Não foi possível carregar a conversa.';
      return;
    }
    if (pending && error.event === 'bi-report2')
      fail(
        error.message ||
          'Não foi possível concluir a consulta. Revise os filtros e tente novamente.',
      );
  });
  socket.on('disconnect', () => {
    if (pending) fail('Conexão interrompida. Aguarde a reconexão e tente novamente.');
  });
  get('dataTable').addEventListener('click', (event) => {
    const detail = event.target.closest('[data-record-details]');
    if (detail) {
      const row = table.row(detail.closest('tr')),
        item = row.data();
      if (!item) return;
      if (row.child.isShown()) {
        row.child.hide();
        detail.setAttribute('aria-expanded', 'false');
        detail.textContent = 'Mais dados';
      } else {
        const node = window.LMRecords.details([
          ['Nome', item.nome],
          ['Celular', item.mobile],
          ['Código do cliente', item.codigoDoador],
          ['Protocolo', item.protocolo],
          ['Data do encerramento', item.data],
          ['Hora do encerramento', item.hora],
          ['Motivo', item.status],
          ['Responsável', item.atendente],
        ]);
        row.child(node).show();
        detail.setAttribute('aria-expanded', 'true');
        detail.textContent = 'Ocultar dados';
      }
      return;
    }
    const button = event.target.closest('[data-history]');
    if (!button) return;
    get('chatHistory').replaceChildren();
    socket.emit('bi-historyone', { sessionid: button.dataset.history });
  });
  socket.on('bi-historyone', (payload) => {
    try {
      const logs = typeof payload.logs === 'string' ? JSON.parse(payload.logs) : payload.logs || [],
        contacts =
          typeof payload.contacts === 'string'
            ? JSON.parse(payload.contacts)
            : payload.contacts || [];
      if (!logs.length) {
        status.textContent = 'Este atendimento encerrado não possui mensagens disponíveis.';
        return;
      }
      historyView.historyMessage(contacts, logs, 'chatHistory');
      const legend = document.createElement('p');
      legend.className = 'op-history-timezone';
      legend.textContent =
        'Horários das mensagens: ' +
        Intl.DateTimeFormat().resolvedOptions().timeZone +
        ' (fuso deste navegador).';
      get('chatHistory').prepend(legend);
      $('#historicoModal').fadeIn('fast');
    } catch (_) {
      status.textContent = 'Não foi possível carregar o histórico desta conversa.';
    }
  });
  get('user-name').textContent = sessionStorage.getItem('fkname') || 'Atendente';
  const avatar = sessionStorage.getItem('avatar');
  if (/^AVT-[1-9]$/.test(avatar))
    get('user-profile-pic').src = '/atendente/assets/images/' + avatar + '.png';
  get('buttonLogout').addEventListener('click', () => window.LMLogout());
})();
