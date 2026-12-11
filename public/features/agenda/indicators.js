(function () {
  'use strict';
  const endpoint = '/api/agenda/indicators';
  const form = document.getElementById('indicator-filters');
  const status = document.getElementById('indicator-status');
  const results = document.getElementById('indicator-results');
  const pending = document.getElementById('indicator-pending');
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
  let data, selection, dateTime, manager, busy;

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
    form.inert = true;
    results.inert = true;
    pending.inert = true;
    try {
      await action();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      results.inert = false;
      pending.inert = false;
      form.inert = false;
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
    const title = el('h3', titles[kind]);
    const card = el('section', '', { className: 'op-results-panel' });
    card.append(title, el('p', ratio + ' · ' + metric.numerator + ' de ' + metric.denominator));
    for (const line of context) card.append(el('p', line));
    if (metric.withoutCoverage)
      card.append(el('p', metric.withoutCoverage + ' registros anteriores à cobertura da fonte.'));
    card.append(button('Ver pendências · ' + titles[kind], () => showPending(kind)));
    results.append(card);
  }

  function render() {
    pending.hidden = true;
    results.replaceChildren();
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
    results.append(
      el(
        'p',
        scope +
          ' Fechamento em ' +
          dateTime.format(period.cutoffMs) +
          ' (' +
          period.timeZone +
          '). O painel recalcula a cada consulta.',
      ),
    );
    const timing = (value) =>
      value === null ? 'sem observação' : number.format(value) + ' min úteis';
    summary('response', response, [
      'Mediana ' + timing(response.median) + ' · P90 ' + timing(response.p90),
      response.awaiting +
        ' aguardando ao fechamento · ' +
        response.automatic +
        ' respostas automáticas aceitas · ' +
        response.timed +
        ' cronometradas · ' +
        response.withoutCalendar +
        ' respostas sem expediente observável',
      response.denominator
        ? 'Entradas observadas na fila desde a instrumentação. Usa o expediente e as ausências cadastradas.'
        : 'Nenhuma entrada observada pela instrumentação neste recorte. Histórico anterior sem cobertura.',
    ]);
    summary('conversion', conversion, [
      conversion.maturing +
        ' aguardando 7 dias completos · ' +
        conversion.reschedule +
        ' pedidos de remarcação · ' +
        conversion.duplicates +
        ' duplicadas excluídas',
      'Primeira consulta e retorno avulso com reserva oficial em até sete dias.',
    ]);
    if (selection.has('professionalId') || selection.has('serviceId'))
      results.append(
        el(
          'p',
          'O filtro de profissional e serviço vale para reservas e vagas. A entrada na fila e a solicitação ainda podem estar sem serviço.',
        ),
      );
    summary('confirmation', confirmation, [
      confirmation.manual +
        ' manuais · ' +
        confirmation.cancelled +
        ' canceladas antes do início · ' +
        confirmation.notStarted +
        ' horários ainda fora do denominador',
      confirmation.withoutIdentity + ' sem identidade ou vínculo verificável antes do início',
    ]);
    summary('attendance', attendance, [
      attendance.pending + ' sem desfecho após o fim · ' + attendance.cancelled + ' canceladas',
    ]);
    if (recovery)
      summary('recovery', recovery, [
        recovery.released + ' vagas liberadas · ' + recovery.denominator + ' com oferta à lista',
      ]);
    const limits = el(
      'p',
      'Triagem administrativa por versão e trabalho manual dependem de coleta do piloto.',
    );
    results.append(limits);
  }

  async function refresh() {
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(form)) if (value) params.set(key, value);
    status.textContent = 'Consultando indicadores…';
    pending.hidden = true;
    data = await get(endpoint, params);
    selection = params;
    status.textContent = '';
    render();
  }

  async function showPending(kind, offset = 0) {
    const params = new URLSearchParams(selection);
    params.set('offset', offset);
    const page = await get(endpoint + '/' + kind, params);
    const title = el('h3', 'Pendências atuais · ' + titles[kind], { tabIndex: -1 });
    pending.replaceChildren(title);
    if (!page.pending.length) pending.append(el('p', 'Nenhuma pendência acionável neste recorte.'));
    else {
      const list = el('ul');
      for (const row of page.pending) {
        const item = el(
          'li',
          [dateTime.format(row.at), row.serviceName, row.professionalName, row.ownerName]
            .filter(Boolean)
            .join(' · ') + ' ',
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
    // Focus after the request runner restores interaction.
    requestAnimationFrame(() => title.focus());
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
  form.elements.professionalId.addEventListener('change', () =>
    refreshServices(form.elements.serviceId.value),
  );
  run(async () => {
    const user = await get('/auth/me');
    manager = [1, 2].includes(Number(user.perfil));
    window.LMHeader.mount(document.querySelector('.op-topbar'), { title: 'Indicadores' });
    window.LMSidebar.mount(document.getElementById('sidebar'), manager ? 'supervisor' : 'operator');
    document.getElementById('buttonLogout').addEventListener('click', () => window.LMLogout());
    await refresh();
  });
})();
