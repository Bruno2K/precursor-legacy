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
    submit = get('btnBusca'),
    resultsHeading = get('op-history-results'),
    dialog = get('historicoModal'),
    dialogStatus = get('history-dialog-status'),
    transcript = get('chatHistory'),
    filtersDialog = get('history-filters-dialog'),
    detailsDialog = get('history-details-dialog'),
    filterValidation = get('history-filter-validation'),
    pager = document.querySelector('.history-pages'),
    pageLabel = get('history-pages-label');
  let historyRequest, historyTrigger, detailsTrigger, resizeTimer;
  let resizeAnchor;
  let applied = null,
    sequence = 0,
    pending = null,
    failed = false,
    focusResults = false;
  const titles = ['Contato', 'Protocolo', 'Encerramento', 'Motivo', 'Conversa e dados'];
  titles.forEach((title) => {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = title;
    get('tableHead').append(th);
  });
  const escape = window.LMSecurity.escapeText;
  const countLabel = (count) =>
    count + (count === 1 ? ' atendimento encontrado.' : ' atendimentos encontrados.');
  function revealResults() {
    if (focusResults && get('op-history-dirty').hidden)
      resultsHeading.focus({ preventScroll: true });
    focusResults = false;
  }
  const info = (lines) => window.LMRecords.info(lines).outerHTML;
  function viewportPageLength() {
    const top = get('tableBody').getBoundingClientRect().top;
    if (top <= 0) return 20; // No measurable viewport, e.g. when rendered offscreen.
    const viewport = window.visualViewport;
    const bottom = viewport ? viewport.height + viewport.offsetTop : innerHeight;
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const row = 4 * rem;
    return Math.min(20, Math.max(1, Math.floor((bottom - (top + scrollY) - 4 * rem) / row)));
  }
  const table = $('#dataTable').DataTable({
    data: [],
    serverSide: true,
    processing: true,
    searching: false,
    ordering: false,
    pageLength: viewportPageLength(),
    lengthChange: false,
    scrollX: false,
    layout: { topStart: null, topEnd: null, bottomStart: null, bottomEnd: null },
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
      socket.emit('bi-report2', {
        filters: applied,
        limit: data.start,
        pageSize: data.length,
        requestId,
      });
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
            ? '<div class="lm-record-actions"><button type="button" class="op-history-action" aria-haspopup="dialog" data-history="' +
              window.LMSecurity.identifier(value) +
              '" aria-label="Ver conversa: ' +
              escape((item.nome || item.mobile) + ' · Protocolo ' + item.protocolo) +
              '">Conversa</button><button type="button" class="lm-record-details-button" data-record-details aria-haspopup="dialog" aria-label="Mais dados: ' +
              escape((item.nome || item.mobile) + ' · Protocolo ' + item.protocolo) +
              '">Dados</button></div>'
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
      const state = api.page.info();
      pager.hidden = state.recordsDisplay === 0;
      pageLabel.textContent = state.recordsDisplay
        ? state.start + 1 + '–' + state.end + ' de ' + state.recordsDisplay
        : '';
      for (const control of pager.querySelectorAll('[data-history-page]')) {
        const backwards = /^(first|previous)$/.test(control.dataset.historyPage);
        control.setAttribute(
          'aria-disabled',
          String(backwards ? state.page === 0 : state.page >= state.pages - 1),
        );
      }
      if (resizeAnchor) {
        if (document.activeElement === document.body) {
          const nextFocus = Array.from(get('tableBody').querySelectorAll('[data-history]')).find(
            (node) => node.dataset.history === resizeAnchor,
          );
          (nextFocus || resultsHeading).focus({ preventScroll: true });
        }
        resizeAnchor = null;
      }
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
  pager.addEventListener('click', (event) => {
    const control = event.target.closest('[data-history-page]');
    if (!control || pending || control.getAttribute('aria-disabled') === 'true') return;
    table.page(control.dataset.historyPage).draw('page');
  });
  function resizePages() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (dialog.open || detailsDialog.open || filtersDialog.open || pending) return;
      const size = viewportPageLength();
      const { start, length, recordsDisplay } = table.page.info();
      if (size === length) return;
      const active = document.activeElement?.closest('#tableBody button');
      const rowIndex = active ? [...get('tableBody').rows].indexOf(active.closest('tr')) : -1;
      if (active)
        resizeAnchor =
          active.dataset.history ||
          active.closest('tr').querySelector('[data-history]')?.dataset.history;
      const anchor = Math.min(Math.max(0, recordsDisplay - 1), start + Math.max(0, rowIndex));
      table.page
        .len(size)
        .page(Math.floor(anchor / size))
        .draw('page');
    }, 120);
  }
  window.addEventListener('resize', resizePages);
  window.visualViewport?.addEventListener('resize', resizePages);
  document.fonts?.ready.then(resizePages);
  get('history-filters-open').addEventListener('click', () => filtersDialog.showModal());
  filtersDialog.addEventListener('close', resizePages);
  function returnFocus(modal, trigger) {
    const active = document.activeElement;
    // Native dialogs normally restore focus. Do not steal focus if the user has moved on.
    if (active === document.body || modal.contains(active))
      (trigger?.isConnected ? trigger : resultsHeading).focus({ preventScroll: true });
  }
  detailsDialog.addEventListener('close', () => {
    returnFocus(detailsDialog, detailsTrigger);
    detailsTrigger = null;
    resizePages();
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
    revealResults();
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
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('input[aria-haspopup="dialog"]'))
      event.preventDefault();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const value = (id) => get(id).value.trim();
    filterValidation.hidden = true;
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
        filterValidation.textContent = status.textContent;
        filterValidation.hidden = false;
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
    if (filtersDialog.open) filtersDialog.close();
    get('op-history-dirty').hidden = true;
    const summary = get('op-history-applied');
    summary.hidden = false;
    summary.textContent =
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
    summary.title = summary.textContent;
    focusResults = true;
    table.page.len(viewportPageLength());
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
    status.textContent = count ? countLabel(count) : 'Nenhum atendimento corresponde aos filtros.';
    revealResults();
    get('op-history-timezone').textContent =
      'O período considera a data de encerramento, ' +
      (payload.timezone ? 'em UTC' + payload.timezone : 'no fuso da operação') +
      '.';
    resizePages();
  });
  socket.on('operation_error', (error) => {
    if (error.event === 'bi-historyone') {
      finishHistory(error.message || 'Não foi possível carregar a conversa.');
      return;
    }
    if (pending && error.event === 'bi-report2')
      fail(
        error.message ||
          'Não foi possível concluir a consulta. Revise os filtros e tente novamente.',
      );
  });
  socket.on('disconnect', () => {
    const message = 'Conexão interrompida. Aguarde a reconexão e tente novamente.';
    if (pending) fail(message);
    finishHistory(message);
  });
  get('dataTable').addEventListener('click', (event) => {
    const detail = event.target.closest('[data-record-details]');
    if (detail) {
      const row = table.row(detail.closest('tr')),
        item = row.data();
      if (!item) return;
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
      get('history-details-body').replaceChildren(node);
      detailsTrigger = detail;
      detailsDialog.showModal();
      detailsDialog.querySelector('button')?.focus();
      return;
    }
    const button = event.target.closest('[data-history]');
    if (!button) return;
    if (historyRequest) {
      status.textContent = 'Aguarde o carregamento da conversa anterior para abrir outra.';
      return;
    }
    const item = table.row(button.closest('tr')).data();
    if (!item) return;
    historyTrigger = button;
    get('history-dialog-context').textContent = [
      item.nome || item.mobile,
      item.protocolo && 'Protocolo ' + item.protocolo,
    ]
      .filter(Boolean)
      .join(' · ');
    transcript.replaceChildren();
    transcript.hidden = true;
    dialogStatus.textContent = 'Carregando conversa…';
    dialogStatus.hidden = false;
    dialog.showModal();
    const sessionid = button.dataset.history;
    historyRequest = {
      sessionid,
      timer: setTimeout(
        () => finishHistory('A conversa demorou mais que o esperado. Tente novamente.'),
        15000,
      ),
    };
    socket.emit('bi-historyone', { sessionid });
  });
  dialog.addEventListener('close', () => {
    returnFocus(dialog, historyTrigger);
    historyTrigger = null;
    resizePages();
  });
  function finishHistory(message) {
    if (!historyRequest) return;
    clearTimeout(historyRequest.timer);
    historyRequest = null;
    if (dialog.open) {
      dialogStatus.textContent = message;
      dialogStatus.hidden = !message;
    }
  }
  socket.on('bi-historyone', (payload) => {
    if (!historyRequest) return;
    if (!dialog.open) {
      finishHistory();
      return;
    }
    try {
      const logs = typeof payload.logs === 'string' ? JSON.parse(payload.logs) : payload.logs || [],
        contacts =
          typeof payload.contacts === 'string'
            ? JSON.parse(payload.contacts)
            : payload.contacts || [];
      if (
        contacts.length &&
        !contacts.some((contact) => String(contact.sessionid) === historyRequest.sessionid)
      )
        return;
      historyView.historyMessage(contacts, logs, 'chatHistory');
      if (!transcript.childElementCount) {
        finishHistory('Este atendimento não possui mensagens disponíveis.');
        return;
      }
      const legend = document.createElement('p');
      legend.className = 'op-history-timezone';
      legend.textContent = 'Os horários das mensagens seguem o fuso deste navegador.';
      transcript.prepend(legend);
      transcript.hidden = false;
      transcript.scrollTop = 0;
      finishHistory();
    } catch (_) {
      finishHistory('Não foi possível carregar o histórico desta conversa.');
    }
  });
  get('user-name').textContent = sessionStorage.getItem('fkname') || 'Atendente';
  const avatar = sessionStorage.getItem('avatar');
  if (/^AVT-[1-9]$/.test(avatar))
    get('user-profile-pic').src = '/atendente/assets/images/' + avatar + '.png';
  get('buttonLogout').addEventListener('click', () => window.LMLogout());
})();
