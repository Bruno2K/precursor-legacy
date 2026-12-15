(function () {
  'use strict';
  const $ = window.jQuery;
  const socket = window.LMTransport.getSocket();
  socket.lmInlineErrors = new Set([
    'bi-report1',
    'bi-report1toxlsx',
    'bi-historyone',
    'bi-livehistory',
  ]);
  const get = (id) => document.getElementById(id);
  const form = get('sup-report-form');
  const status = get('sup-report-status');
  let pageSize = 20;
  function fitSize() {
    const table = get('datatables');
    const rowHeight = window.getComputedStyle(table).display === 'block' ? 240 : 76;
    const ignoreHeight =
      form.hidden || !table.getClientRects().length ? 0 : form.getBoundingClientRect().height + 12;
    return window.LMTables?.capacity(table, { rowHeight, ignoreHeight }) || 20;
  }
  let applied = null,
    offset = 0,
    count = 0,
    busy = false,
    timeout,
    disconnected = false;
  let currentRequest = '',
    sequence = 0,
    renderedOffset = 0;
  let historyTrigger;
  const fields = {
    iCEL: 'mobile',
    icodigoDoador: 'codigoDoador',
    iPROTOCOLO: 'protocolo',
    iDirection: 'atendir',
    iNomeCliente: 'nome',
    iStatusQueue: 'situation',
    iOper: 'atendente',
  };
  const statistics = {
    'mensagens-recebidas': 'received',
    'mensagens-enviadas': 'sent',
    'mensagens-lidas': 'read',
    'total-mensagens': 'total',
  };
  function message(text, error = false) {
    status.textContent = text;
    status.hidden = !text;
    status.dataset.error = String(error);
  }
  function controls() {
    get('btnbusca').disabled = busy || !socket.connected;
    get('btnbusca').textContent = busy ? 'Consultando…' : 'Consultar atendimentos';
    get('btnexcel').disabled = busy || !socket.connected || !applied || count === 0;
    get('sup-prev').disabled = busy || !socket.connected || offset === 0;
    get('sup-next').disabled = busy || !socket.connected || offset + pageSize >= count;
    form.setAttribute('aria-busy', String(busy));
    get('sup-report-results').setAttribute('aria-busy', String(busy));
  }
  function complete() {
    clearTimeout(timeout);
    busy = false;
    controls();
  }
  function failRequest(text) {
    if (currentRequest && results.dataset.empty === 'true')
      get('sup-applied').textContent = 'Consulta não concluída.';
    offset = renderedOffset;
    complete();
    message(text, true);
  }
  function clearDateErrors(prefix) {
    for (const suffix of ['start', 'end']) get(prefix + suffix).removeAttribute('aria-invalid');
  }
  function dateError(text, field) {
    const error = new Error(text);
    error.field = field;
    get(field).setAttribute('aria-invalid', 'true');
    return error;
  }
  function dates(prefix) {
    clearDateErrors(prefix);
    const start = get(prefix + 'start').value,
      end = get(prefix + 'end').value;
    for (const [suffix, date] of [
      ['start', start],
      ['end', end],
    ]) {
      if (!date)
        throw dateError(
          'Selecione a data ' + (suffix === 'start' ? 'inicial' : 'final') + ' do período.',
          prefix + suffix,
        );
      const parsed = new Date(date + 'T12:00:00Z');
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== date
      )
        throw dateError('Informe uma data válida para o período.', prefix + suffix);
    }
    const difference = Date.parse(end) - Date.parse(start);
    if (difference < 0)
      throw dateError('A data final deve ser igual ou posterior à inicial.', prefix + 'end');
    if (difference > 365 * 86400000)
      throw dateError('Escolha um período com até 366 dias.', prefix + 'end');
    return { start: start + ' 00:00:00', end: end + ' 23:59:59' };
  }
  function filters() {
    const selected = dates('sup-period-');
    for (const [id, key] of Object.entries(fields)) selected[key] = get(id).value.trim();
    return selected;
  }
  function request(event, payload) {
    if (busy) return;
    if (!socket.connected) {
      message('Sem conexão. Aguarde a reconexão antes de consultar.', true);
      return;
    }
    if (event === 'bi-report1') {
      currentRequest = String(++sequence);
      payload = { ...payload, pageSize, requestId: currentRequest };
    }
    busy = true;
    controls();
    timeout = setTimeout(() => {
      failRequest('A resposta demorou mais que o esperado. Tente novamente.');
      currentRequest = '';
    }, 30000);
    socket.emit(event, payload);
  }
  const breakdown = document.querySelector('.analysis-breakdown');
  const results = get('sup-report-results');
  results.dataset.empty = 'true';
  function search() {
    if (busy) return;
    try {
      const selected = filters();
      get('sup-filter-error').textContent = '';
      applied = selected;
      pageSize = fitSize();
      get('sup-dirty').hidden = true;
      offset = renderedOffset = 0;
      count = 0;
      results.dataset.empty = 'true';
      if (breakdown) breakdown.hidden = true;
      get('sup-page-label').textContent = '';
      get('tableresult').replaceChildren();
      for (const id of Object.keys(statistics)) get(id).textContent = '—';
      get('sup-result-count').textContent = '—';
      get('sup-applied').textContent = 'Consultando o recorte selecionado…';
      message('Carregando atendimentos…');
      request('bi-report1', { filters: applied, limit: offset });
    } catch (error) {
      get('sup-filter-error').textContent = error.message;
      get(error.field || 'sup-period-start').focus();
    }
  }
  function cell(row, text) {
    const td = document.createElement('td');
    td.textContent = String(text ?? '—');
    row.append(td);
    return td;
  }
  function render(payload) {
    if (!applied || !currentRequest || payload.requestId !== currentRequest) return;
    currentRequest = '';
    const focus = document.activeElement;
    const moveFocus =
      focus === document.body || form.contains(focus) || get('sup-report-results').contains(focus);
    complete();
    renderedOffset = offset;
    count = Number(payload.count) || 0;
    results.dataset.empty = String(!count);
    if (breakdown) breakdown.hidden = !count || !payload.messages;
    const tbody = get('tableresult');
    tbody.replaceChildren();
    for (const item of payload.reportadata || []) {
      const row = document.createElement('tr');
      const direction =
        item.atendir === 'in' ? 'Receptivo' : item.atendir === 'out' ? 'Ativo' : item.atendir;
      const zone = payload.timezone ? 'UTC' + payload.timezone : 'Fuso da operação';
      const basis =
        item.situation === 'Encerrado'
          ? 'Encerramento'
          : item.situation === 'Fila'
            ? 'Entrada na fila'
            : 'Início do atendimento';
      const groups = [
        [item.nome || 'Contato sem nome', item.mobile],
        [item.protocolo, direction],
        [item.atendente],
        [
          item.situation || 'Situação não informada',
          item.status && item.status !== '-' ? item.status : '',
        ],
        [(item.data || '—') + ' · ' + (item.hora || '—'), basis + ' · ' + zone],
      ];
      groups.forEach((lines, index) => {
        const td = cell(row, '');
        td.dataset.label = ['Contato', 'Protocolo', 'Responsável', 'Situação', 'Referência'][index];
        td.append(window.LMRecords.info(lines));
      });
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'btn sup-secondary';
      action.textContent = 'Ver conversa';
      action.dataset.session = item.sessionid;
      action.dataset.situation = item.situation || '';
      action.setAttribute(
        'aria-label',
        'Ver conversa de ' + (item.nome || item.mobile || item.protocolo || 'contato'),
      );
      const actions = cell(row, '');
      actions.dataset.label = 'Conversa e dados';
      const actionGroup = document.createElement('div');
      actionGroup.className = 'lm-record-actions';
      actions.append(actionGroup);
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'lm-record-details-button';
      toggle.textContent = 'Mais dados';
      toggle.setAttribute('aria-expanded', 'false');
      const detailRow = document.createElement('tr');
      detailRow.className = 'lm-record-detail';
      detailRow.hidden = true;
      detailRow.id = 'sup-detail-' + payload.requestId + '-' + (offset + tbody.children.length);
      toggle.setAttribute('aria-controls', detailRow.id);
      toggle.setAttribute('aria-label', 'Mais dados de ' + (item.nome || item.mobile || 'contato'));
      const detailCell = cell(detailRow, '');
      detailCell.colSpan = 6;
      detailCell.append(
        window.LMRecords.details([
          ['Nome', item.nome],
          ['Celular', item.mobile],
          ['Código do cliente', item.codigoDoador],
          ['Protocolo', item.protocolo],
          ['Atendente', item.atendente],
          ['Situação', item.situation],
          ['Motivo de encerramento', item.status],
          ['Direção da interação', direction],
          ['Mailing', item.filename],
          ['Data de referência', item.data],
          ['Hora de referência', item.hora],
          ['Critério de data', basis + ' · ' + zone],
        ]),
      );
      toggle.addEventListener('click', () => {
        detailRow.hidden = !detailRow.hidden;
        toggle.setAttribute('aria-expanded', String(!detailRow.hidden));
        toggle.textContent = detailRow.hidden ? 'Mais dados' : 'Ocultar dados';
      });
      actionGroup.append(action, toggle);
      tbody.append(row, detailRow);
    }
    for (const [id, key] of Object.entries(statistics))
      get(id).textContent = Number(payload.messages?.[key] || 0).toLocaleString('pt-BR');
    get('sup-result-count').textContent = count.toLocaleString('pt-BR');
    const format = (v) => v.slice(0, 10).split('-').reverse().join('/');
    const additional = Object.entries(fields)
      .filter(([, key]) => applied[key])
      .map(
        ([id, key]) =>
          `${document.querySelector(`label[for="${id}"]`).textContent}: ${get(id).tagName === 'SELECT' ? Array.from(get(id).options).find((option) => option.value === applied[key])?.textContent : applied[key]}`,
      );
    get('sup-applied').textContent =
      `${format(applied.start)} a ${format(applied.end)}${additional.length ? ' · ' + additional.join(' · ') : ' · Todos os contatos e atendentes'}`;
    get('sup-page-label').textContent = count
      ? `${offset + 1}–${Math.min(offset + pageSize, count)} de ${count.toLocaleString('pt-BR')} atendimentos`
      : '0 atendimentos';
    message(
      count
        ? ''
        : 'Nenhum atendimento corresponde aos filtros. Ajuste o período ou os campos e consulte novamente.',
    );
    const timezone = get('sup-report-timezone');
    if (timezone)
      timezone.textContent =
        'Datas e período: ' +
        (payload.timezone ? 'UTC' + payload.timezone : 'fuso da operação') +
        '. A referência varia conforme a situação; veja o critério em cada registro. As mensagens usam o fuso do navegador.';
    if (count > 0 && !form.hidden && get('sup-dirty').hidden) {
      form.hidden = true;
      get('sup-filter-toggle').setAttribute('aria-expanded', 'false');
      get('sup-filter-toggle').textContent = 'Editar filtros';
    }
    if (moveFocus && get('sup-dirty').hidden) get('sup-results-title').focus();
    controls();
  }
  get('sup-filter-toggle').addEventListener('click', () => {
    form.hidden = !form.hidden;
    get('sup-filter-toggle').setAttribute('aria-expanded', String(!form.hidden));
    get('sup-filter-toggle').textContent = form.hidden ? 'Editar filtros' : 'Ocultar filtros';
    if (!form.hidden) get('sup-period-start').focus();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    search();
  });
  form.addEventListener('reset', () => {
    get('sup-filter-error').textContent = '';
    clearDateErrors('sup-period-');
    if (applied) get('sup-dirty').hidden = false;
  });
  form.addEventListener('input', () => {
    clearDateErrors('sup-period-');
    get('sup-filter-error').textContent = '';
    if (applied) get('sup-dirty').hidden = false;
  });
  form.addEventListener('change', () => {
    if (applied) get('sup-dirty').hidden = false;
  });
  for (const [id, direction] of [
    ['sup-prev', -1],
    ['sup-next', 1],
  ])
    get(id).addEventListener('click', () => {
      if (busy || !applied) return;
      offset += direction * pageSize;
      message('Carregando página…');
      request('bi-report1', { filters: applied, limit: offset });
    });
  get('tableresult').addEventListener('click', (e) => {
    const action = e.target.closest('[data-session]');
    if (!action || busy) return;
    historyTrigger = action;
    request(action.dataset.situation === 'Atendimento' ? 'bi-livehistory' : 'bi-historyone', {
      sessionid: action.dataset.session,
    });
  });
  get('btnexcel').addEventListener('click', () => {
    if (applied) {
      message('Preparando arquivo de atendimentos…');
      request('bi-report1toxlsx', { filters: applied, limit: 0 });
    }
  });
  socket.on('bi-report1', render);
  function openDialog(id, initialFocus, trigger) {
    const dialog = get(id);
    dialog.addEventListener('shown.bs.modal', () => get(initialFocus).focus(), { once: true });
    dialog.addEventListener(
      'hidden.bs.modal',
      () => (trigger?.isConnected ? trigger : get('sup-results-title')).focus(),
      { once: true },
    );
    $(dialog).modal();
  }
  socket.on('bi-report1toxlsx', (payload) => {
    complete();
    message('');
    if (!payload.url) {
      message('Não há dados para exportar neste período.');
      return;
    }
    const url = new URL(payload.url, location.origin);
    if (url.origin !== location.origin) {
      message('O arquivo retornado não é válido.', true);
      return;
    }
    get('modaltitle4').href = url.href;
    openDialog('modalubc2', 'modaltitle4', get('btnexcel'));
  });
  function renderHistory(payload) {
    complete();
    message('');
    try {
      const logs = typeof payload.logs === 'string' ? JSON.parse(payload.logs) : payload.logs;
      const contacts =
        typeof payload.contacts === 'string' ? JSON.parse(payload.contacts) : payload.contacts;
      if (!logs?.length || !contacts?.length) {
        message('Esta conversa não possui mensagens no histórico.');
        return;
      }
      get('chathistory').replaceChildren();
      window.LMHistory.render(contacts, logs, 'chathistory');
      openDialog('modalHistorico', 'fecharhis', historyTrigger);
    } catch (_) {
      message('Não foi possível exibir o histórico.', true);
    }
  }
  socket.on('bi-historyone', renderHistory);
  socket.on('bi-livehistory', renderHistory);
  socket.on('operation_error', (error) => {
    if (
      !['bi-report1', 'bi-report1toxlsx', 'bi-historyone', 'bi-livehistory'].includes(error.event)
    )
      return;
    failRequest(error.message || 'Não foi possível concluir a consulta.');
  });
  socket.on('disconnect', () => {
    disconnected = true;
    failRequest('Conexão interrompida. Aguarde a reconexão para consultar novamente.');
    currentRequest = '';
  });
  socket.on('connect', () => {
    if (disconnected) {
      message('Conexão restabelecida. Consulte novamente para atualizar os dados.');
      disconnected = false;
    }
    get('lboperador').textContent = sessionStorage.getItem('fkname') || 'Supervisor';
    controls();
  });
  document.querySelectorAll('[data-period-days]').forEach((button) => {
    button.addEventListener('click', () => {
      const today = new Date();
      const end = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
      const start = new Date(end.getTime() - (Number(button.dataset.periodDays) - 1) * 86400000);
      const prefix = button.dataset.periodPrefix;
      get(prefix + 'start').value = start.toISOString().slice(0, 10);
      get(prefix + 'end').value = end.toISOString().slice(0, 10);
      get(prefix + 'end').dispatchEvent(new Event('input', { bubbles: true }));
      clearDateErrors(prefix);
      get(prefix + 'start').focus();
    });
  });
  window.addEventListener('pagehide', () => {
    clearTimeout(timeout);
    socket.disconnect();
  });
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const size = fitSize();
      if (
        applied &&
        count &&
        !busy &&
        socket.connected &&
        !document.querySelector('.modal.show') &&
        size !== pageSize
      ) {
        pageSize = size;
        offset = Math.floor(renderedOffset / size) * size;
        request('bi-report1', { filters: applied, limit: offset });
      }
    }, 250);
  });
  controls();
})();
