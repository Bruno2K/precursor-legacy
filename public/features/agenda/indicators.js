(function () {
  'use strict';
  const endpoint = '/api/agenda/indicators';
  const form = document.getElementById('indicator-filters');
  const status = document.getElementById('indicator-status');
  const report = document.getElementById('indicator-report');
  const results = document.getElementById('indicator-results');
  const pending = document.getElementById('indicator-pending');
  const periodDisplay = document.getElementById('indicator-period');
  const bases = {
    response: ['respostas humanas', 'entradas observadas na fila'],
    conversion: ['pedidos com reserva em até 7 dias', 'pedidos elegíveis com 7 dias completos'],
    confirmation: ['consultas confirmadas antes do início', 'consultas elegíveis já iniciadas'],
    attendance: ['faltas', 'consultas finalizadas com presença ou falta registrada'],
    recovery: ['vagas recuperadas', 'vagas liberadas com oferta à lista'],
  };
  const titles = {
    response: 'Primeira resposta humana',
    conversion: 'Conversão em consulta',
    confirmation: 'Confirmação antes da consulta',
    attendance: 'Faltas',
    recovery: 'Vagas recuperadas',
  };
  const actions = {
    answer: 'Abrir atendimento',
    claim: 'Abrir fila de atendimento',
    request: 'Tratar solicitação',
    confirm: 'Abrir reserva para confirmar',
    attendance: 'Abrir reserva para lançar desfecho',
    reviewOffer: 'Tratar oferta',
    offer: 'Abrir vaga para ofertar',
  };
  const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
  const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
  let data, selection, dateTime, manager, busy, pendingOpener;

  function el(tag, label, attrs = {}) {
    const node = document.createElement(tag);
    node.textContent = label || '';
    return Object.assign(node, attrs);
  }

  function button(label, action) {
    const node = el('button', label, { type: 'button', className: 'op-button' });
    node.addEventListener('click', () => run(action));
    return node;
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    status.textContent = '';
    const focus = document.activeElement;
    const controls = [...form.querySelectorAll('button'), ...results.querySelectorAll('button')];
    for (const control of controls) control.disabled = true;
    results.setAttribute('aria-busy', 'true');
    try {
      await action();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      results.removeAttribute('aria-busy');
      for (const control of controls) control.disabled = false;
      if (document.activeElement === document.body && controls.includes(focus) && focus.isConnected)
        focus.focus();
      busy = false;
    }
  }

  async function get(path, params) {
    const response = await fetch(path + (params ? '?' + params : ''), {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (response.status === 401) {
      location.assign('/atendente/');
      throw Error('Entre novamente para consultar os indicadores.');
    }
    const result = await response.json();
    if (!response.ok) throw Error(result.message || 'Indicadores indisponíveis.');
    return result;
  }

  function fill(select, values, all, picked) {
    select.replaceChildren(
      new Option(all, ''),
      ...values.map(({ name, id }) => new Option(name, id)),
    );
    select.value = values.some(({ id }) => id === picked) ? picked : '';
  }

  function refreshServices(prior) {
    const professionalId = form.elements.professionalId.value;
    const services = data.options.services.filter(
      (service) => !professionalId || service.professionalId === professionalId,
    );
    fill(form.elements.serviceId, services, 'Todos os serviços', prior);
  }

  function summary(kind, metric, context) {
    const ratio = metric.denominator
      ? percent.format(metric.numerator / metric.denominator)
      : 'Sem base no período';
    const [numerator, denominator] = bases[kind];
    const title = el('h3', titles[kind], { id: 'indicator-title-' + kind });
    const card = el('section', '', { className: 'op-results-panel lm-indicator-card' });
    card.dataset.indicator = kind;
    card.setAttribute('aria-labelledby', title.id);
    card.classList.toggle('lm-indicator-no-base', !metric.denominator);
    card.append(title, el('p', ratio, { className: 'lm-indicator-value' }));
    card.append(
      el(
        'p',
        number.format(metric.numerator) +
          ' ' +
          numerator +
          ' de ' +
          number.format(metric.denominator) +
          ' ' +
          denominator +
          '.',
      ),
    );
    const keyLines = kind === 'response' ? 2 : 1;
    for (const line of context.slice(0, keyLines)) card.append(el('p', line));
    const details = el('details');
    details.append(el('summary', 'Como ler este indicador'));
    for (const line of context.slice(keyLines)) details.append(el('p', line));
    if (metric.withoutCoverage)
      details.append(
        el(
          'p',
          number.format(metric.withoutCoverage) + ' registros anteriores à cobertura da fonte.',
        ),
      );
    if (kind === 'attendance' || kind === 'recovery')
      details.append(el('p', 'A taxa usa somente a base identificada acima.'));
    const opener = button('Ver pendências', () => showPending(kind));
    opener.setAttribute('aria-label', 'Ver pendências · ' + titles[kind]);
    opener.setAttribute('aria-controls', pending.id);
    opener.setAttribute('aria-expanded', 'false');
    const footer = el('div', '', { className: 'lm-indicator-card-footer' });
    footer.append(details, opener);
    card.append(footer);
    results.append(card);
  }

  function render() {
    closePending();
    report.hidden = true;
    results.replaceChildren(pending);
    if (!data.period) {
      form.hidden = true;
      status.textContent = 'Configure o fuso na Agenda para consultar indicadores.';
      return;
    }
    const { period, options, response, conversion, confirmation, attendance, recovery } = data;
    const scope = manager
      ? 'Visão da clínica.'
      : 'Visão das suas conversas ativas e reservas avulsas criadas por você.';
    dateTime = new Intl.DateTimeFormat('pt-BR', {
      timeZone: period.timeZone,
      dateStyle: 'short',
      timeStyle: 'short',
    });
    form.elements.from.value = period.from;
    form.elements.through.value = period.through;
    fill(form.elements.ownerId, options.owners, 'Todos no meu acesso', selection.get('ownerId'));
    fill(
      form.elements.professionalId,
      options.professionals,
      'Todos os profissionais',
      selection.get('professionalId'),
    );
    refreshServices(selection.get('serviceId'));
    form.hidden = false;
    const displayDay = (date) => date.split('-').reverse().join('/');
    periodDisplay.replaceChildren(
      el(
        'p',
        'Período consultado: ' + displayDay(period.from) + ' a ' + displayDay(period.through),
      ),
      el(
        'p',
        scope +
          ' Fechamento em ' +
          dateTime.format(period.cutoffMs) +
          ' (' +
          period.timeZone +
          ').',
      ),
    );
    const activeFilters = ['ownerId', 'professionalId', 'serviceId']
      .filter((key) => selection.has(key))
      .map((key) => form.elements[key].selectedOptions[0]?.textContent)
      .filter(Boolean);
    if (activeFilters.length)
      periodDisplay.append(el('p', 'Filtros aplicados: ' + activeFilters.join(' · ')));
    report.hidden = false;
    const timing = (value) =>
      value === null ? 'sem observação' : number.format(value) + ' min úteis';
    summary('response', response, [
      'Mediana ' + timing(response.median) + ' · P90 ' + timing(response.p90),
      number.format(response.awaiting) +
        ' aguardando ao fechamento · ' +
        number.format(response.automatic) +
        ' respostas automáticas aceitas · ' +
        number.format(response.timed) +
        ' cronometradas · ' +
        number.format(response.withoutCalendar) +
        ' respostas sem expediente observável',
      response.denominator
        ? 'Entradas observadas na fila desde a instrumentação. Usa o expediente e as ausências cadastradas.'
        : 'Nenhuma entrada observada pela instrumentação neste recorte. Histórico anterior sem cobertura.',
    ]);
    summary('conversion', conversion, [
      number.format(conversion.maturing) +
        ' aguardando 7 dias completos · ' +
        number.format(conversion.reschedule) +
        ' pedidos de remarcação · ' +
        number.format(conversion.duplicates) +
        ' duplicadas excluídas',
      'Primeira consulta e retorno avulso com reserva oficial em até sete dias.',
    ]);
    if (selection.has('professionalId') || selection.has('serviceId'))
      periodDisplay.append(
        el(
          'p',
          'Profissional e serviço recortam reservas e vagas. Entradas e solicitações podem estar sem serviço.',
        ),
      );
    summary('confirmation', confirmation, [
      number.format(confirmation.manual) +
        ' manuais · ' +
        number.format(confirmation.cancelled) +
        ' canceladas antes do início · ' +
        number.format(confirmation.notStarted) +
        ' horários ainda fora do denominador',
      number.format(confirmation.withoutIdentity) +
        ' sem identidade ou vínculo verificável antes do início',
    ]);
    summary('attendance', attendance, [
      number.format(attendance.pending) +
        ' sem desfecho após o fim · ' +
        number.format(attendance.cancelled) +
        ' canceladas',
    ]);
    if (recovery)
      summary('recovery', recovery, [
        number.format(recovery.released) +
          ' vagas liberadas · ' +
          number.format(recovery.denominator) +
          ' com oferta à lista',
      ]);
    const limits = el(
      'p',
      'Triagem administrativa por versão e trabalho manual dependem de coleta do piloto.',
      { className: 'lm-indicator-wide' },
    );
    results.append(limits);
  }

  async function refresh() {
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(form)) if (value) params.set(key, value);
    status.textContent = 'Consultando indicadores…';
    closePending();
    try {
      data = await get(endpoint, params);
    } catch (error) {
      if (!data?.period) throw error;
      throw Error(error.message + ' Os resultados exibidos são da última consulta concluída.');
    }
    selection = params;
    status.textContent = '';
    render();
  }

  function closePending(restoreFocus = false) {
    pending.hidden = true;
    pendingOpener?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) pendingOpener?.focus();
    pendingOpener = null;
  }

  function placePending() {
    if (pending.hidden) return;
    const cards = [...results.querySelectorAll('.lm-indicator-card')];
    // Use the actual responsive column count so the panel never interrupts a row of cards.
    const columns =
      getComputedStyle(results)
        .gridTemplateColumns.split(' ')
        .filter((track) => parseFloat(track) > 0).length || 1;
    const index = cards.indexOf(pendingOpener.closest('.lm-indicator-card'));
    const rowEnd = Math.min(cards.length - 1, Math.floor(index / columns) * columns + columns - 1);
    if (pending.previousElementSibling === cards[rowEnd]) return;
    const focus = pending.contains(document.activeElement) ? document.activeElement : null;
    cards[rowEnd].after(pending);
    focus?.focus({ preventScroll: true });
  }

  new ResizeObserver(placePending).observe(results);

  async function showPending(kind, offset = 0) {
    const params = new URLSearchParams(selection);
    status.textContent = 'Consultando pendências atuais…';
    params.set('offset', offset);
    const page = await get(endpoint + '/' + kind, params);
    closePending();
    const title = el('h3', 'Pendências atuais · ' + titles[kind], {
      id: 'indicator-pending-title',
      tabIndex: -1,
    });
    pendingOpener = results.querySelector('[data-indicator="' + kind + '"] button');
    pendingOpener.setAttribute('aria-expanded', 'true');
    const close = el('button', 'Fechar pendências', { type: 'button', className: 'op-button' });
    close.addEventListener('click', () => closePending(true));
    const header = el('div', '', { className: 'lm-indicator-pending-header' });
    header.append(title, close);
    pending.replaceChildren(header);
    if (!page.pending.length) pending.append(el('p', 'Nenhuma pendência acionável neste recorte.'));
    else {
      const list = el('ul');
      for (const row of page.pending) {
        const item = el('li');
        item.append(
          el(
            'span',
            [dateTime.format(row.at), row.serviceName, row.professionalName, row.ownerName]
              .filter(Boolean)
              .join(' · ') + ' ',
          ),
        );
        item.append(
          button(actions[row.action], async () => {
            const current = await get(endpoint + '/' + kind + '/' + row.id, selection);
            openRow(current, item.querySelector('button'));
          }),
        );
        list.append(item);
      }
      pending.append(list);
    }
    if (offset > 0) pending.append(button('Página anterior', () => showPending(kind, offset - 25)));
    if (page.next !== null)
      pending.append(button('Próxima página', () => showPending(kind, page.next)));
    pending.hidden = false;
    placePending();
    status.textContent = '';
    title.focus();
  }

  function openRow(row, trigger) {
    if (row.action === 'request') {
      window.LMStaffRequests.open({ sessionId: row.sessionId, requestId: row.id, trigger });
      return;
    }
    const to = (path, fragment) =>
      location.assign(path + (fragment ? '#' + new URLSearchParams(fragment) : ''));
    const agenda = '/atendente/agenda.html';
    if (['attendance', 'confirm'].includes(row.action)) to(agenda, { booking: row.id });
    else if (row.action === 'offer' || row.action === 'reviewOffer') {
      const localDate = new Intl.DateTimeFormat('sv-SE', {
        timeZone: data.period.timeZone,
        dateStyle: 'short',
      });
      if (row.action === 'offer')
        to(agenda, { releasedSlot: row.id, releasedDate: localDate.format(row.startMs) });
      else to(agenda, { reviewRecovery: row.id });
    } else if (row.action === 'claim') to('/atendente/chat.html');
    else if (manager) to('/supervisor/atendein.html', { focusSession: row.sessionId });
    else to('/atendente/chat.html', { focusSession: row.sessionId });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(refresh);
  });
  for (const control of form.querySelectorAll('[data-indicator-days]'))
    control.addEventListener('click', () => {
      if (busy || !data?.period) return;
      const today = new Intl.DateTimeFormat('sv-SE', {
        timeZone: data.period.timeZone,
        dateStyle: 'short',
      }).format(new Date());
      const start = new Date(today + 'T12:00:00Z');
      start.setUTCDate(start.getUTCDate() - Number(control.dataset.indicatorDays) + 1);
      form.elements.from.value = start.toISOString().slice(0, 10);
      form.elements.through.value = today;
      run(refresh);
    });
  form.addEventListener('input', () => {
    if (data) status.textContent = 'Filtros alterados. Consulte para atualizar os resultados.';
  });
  form.elements.professionalId.addEventListener('change', () =>
    refreshServices(form.elements.serviceId.value),
  );
  run(async () => {
    status.textContent = 'Carregando indicadores…';
    const user = await get('/auth/me');
    manager = [1, 2].includes(Number(user.perfil));
    window.LMHeader.mount(document.querySelector('.op-topbar'), {
      title: 'Consultar',
      heading: false,
    });
    window.LMSidebar.mount(document.getElementById('sidebar'), manager ? 'supervisor' : 'operator');
    document.getElementById('buttonLogout').addEventListener('click', () => window.LMLogout());
    await refresh();
  });
})();
