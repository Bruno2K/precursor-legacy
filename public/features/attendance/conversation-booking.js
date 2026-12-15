(function () {
  'use strict';

  const agenda = '/api/agenda';
  const byId = (suffix) => document.getElementById('op-booking-' + suffix);
  const panel = byId('panel');
  if (!panel) return;
  const title = byId('title');
  const status = byId('status');
  const filters = byId('filters');
  const patient = byId('patient');
  const professional = byId('professional');
  const date = byId('date');
  const service = byId('service');
  const after = byId('after');
  const results = byId('results');
  const close = byId('close');
  const verify = byId('verify');
  const more = byId('more');
  const scrim = byId('scrim');
  const identity = byId('identity');
  const footer = byId('actions');
  const criteriaAction = node('button', 'Consultar horários', {
    type: 'submit',
    className: 'op-button op-booking-primary',
  });
  criteriaAction.setAttribute('form', filters.id);
  let state, attempt, receipt;
  let background = [];

  function node(tag, text, properties) {
    return Object.assign(document.createElement(tag), { textContent: text }, properties);
  }

  function button(label, run, primary = false) {
    const control = node('button', label, {
      type: 'button',
      className: primary ? 'op-button op-booking-primary' : 'op-button',
    });
    control.addEventListener('click', run);
    return control;
  }

  function notice(text, failure = false) {
    status.dataset.error = String(failure);
    status.textContent = text;
  }

  function syncLayout() {
    for (const [element, inert] of background) element.inert = inert;
    background = [];
    scrim.hidden = panel.hidden;
    if (!panel.hidden) {
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      background = [
        ...document.querySelectorAll(
          '.op-topbar, .op-inbox, .work-context-bar, .chat-header, #chatPanel, .op-conversation-actions, #op-support, #sidebar, .op-scrim, .lm-skip',
        ),
      ].map((element) => [element, element.inert]);
      for (const [element] of background) element.inert = true;
    }
  }

  function hide(restore = true) {
    if (!state) return;
    const previous = state;
    state = null;
    previous.controller.abort();
    for (const control of previous.disabledControls || []) control.disabled = false;
    panel.removeAttribute('aria-busy');
    previous.trigger?.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    document.body.classList.remove('op-booking-open');
    syncLayout();
    if (previous.messages?.isConnected) previous.messages.scrollTop = previous.scrollTop;
    if (restore) previous.trigger?.focus({ preventScroll: true });
    filters.hidden = identity.hidden = true;
    results.replaceChildren();
    actions();
    notice('');
  }

  close.addEventListener('click', () => hide());
  scrim.addEventListener('click', () => {
    if (!close.disabled) hide();
  });
  document.addEventListener('keydown', (event) => {
    if (panel.hidden) return;
    if (event.key === 'Escape' && !close.disabled) {
      event.preventDefault();
      hide();
    }
    if (event.key !== 'Tab') return;
    const controls = [...panel.querySelectorAll('button, input, select, a[href]')].filter(
      (control) => !control.disabled && control.getClientRects().length,
    );
    if (!controls.length) return;
    const edge = event.shiftKey ? controls[0] : controls.at(-1);
    if (!panel.contains(document.activeElement) || document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0]).focus();
    }
  });

  async function request(current, path, body) {
    const response = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: current.controller.signal,
      ...(body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
    if (state !== current) throw new DOMException('Atendimento alterado', 'AbortError');
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message =
        response.status === 401 || response.status === 403
          ? 'A sessão ou o vínculo perdeu acesso. Confira a conversa antes de tentar novamente.'
          : payload.message || 'Não foi possível acessar a agenda. Tente novamente.';
      throw Object.assign(Error(message), { status: response.status });
    }
    return payload;
  }

  async function act(operation, committing = false) {
    const current = state;
    if (!current || current.busy) return;
    const active = document.activeElement;
    current.busy = true;
    current.disabledControls = [...panel.querySelectorAll('button, input, select')].filter(
      (control) => !control.disabled && (committing || control !== close),
    );
    for (const control of current.disabledControls) control.disabled = true;
    panel.setAttribute('aria-busy', 'true');
    try {
      await operation(current);
    } catch (error) {
      if (state === current && error.name !== 'AbortError') {
        notice(
          error instanceof TypeError
            ? 'Sem conexão com a agenda. Confira a conexão e tente novamente.'
            : error.message,
          true,
        );
      }
    } finally {
      if (state === current) {
        current.busy = false;
        for (const control of current.disabledControls) control.disabled = false;
        current.disabledControls = [];
        panel.removeAttribute('aria-busy');
        if (panel.contains(active) && !active.disabled && document.activeElement === document.body)
          active.focus({ preventScroll: true });
      }
    }
  }

  function stage(id) {
    for (const step of panel.querySelectorAll('[data-booking-step]')) {
      if (step.dataset.bookingStep === id) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    }
    filters.hidden = id !== 'criteria';
    identity.hidden = id !== 'review' || !!state?.reschedule;
    if (id !== 'review') patient.onchange = null;
    panel.dataset.bookingStage = id;
    panel.querySelector('.booking-progress').hidden = id === 'receipt';
    actions(...(id === 'criteria' ? [criteriaAction] : []));
  }

  function editCriteria() {
    stage('criteria');
    results.replaceChildren();
    notice('');
    date.focus();
  }

  function actions(...controls) {
    footer.replaceChildren(...controls);
    footer.hidden = !controls.length;
  }

  function showResult(heading, ...items) {
    const label = node('h3', heading, { tabIndex: -1 });
    results.replaceChildren(label, ...items);
    label.focus();
  }

  function select(control, entries, selected, placeholder) {
    control.replaceChildren(node('option', placeholder, { value: '' }));
    for (const [value, label] of entries) control.add(node('option', label, { value }));
    control.value = entries.some(([value]) => value === selected)
      ? selected
      : entries[0]?.[0] || '';
  }

  function selections(data) {
    select(
      service,
      data.services.map(({ id, displayName, durationMinutes }) => [
        id,
        displayName + ' · ' + durationMinutes + ' min',
      ]),
      data.serviceId,
      'Selecione um serviço',
    );
  }

  async function patients(current) {
    const suffix = current.cursor ? '?' + new URLSearchParams({ after: current.cursor }) : '';
    const page = await request(current, current.contexts + suffix);
    for (let offset = 0; offset < page.contextIds.length; offset += 6) {
      const ids = page.contextIds.slice(offset, offset + 6);
      const entries = await Promise.all(
        ids.map((id) =>
          request(current, current.contexts + '/' + encodeURIComponent(id)).catch((error) => {
            if (error.status !== 404) throw error;
            return null;
          }),
        ),
      );
      for (const context of entries)
        if (context?.status === 'verified') current.patients.set(context.contextId, context);
    }
    current.cursor = page.after;
    more.hidden = !page.after;
    const choices = [...current.patients.values()].map((context) => [
      context.contextId,
      context.displayName +
        (context.relationship === 'representative'
          ? ' · Representante verificado'
          : ' · Próprio paciente'),
    ]);
    const counts = new Map();
    for (const [, label] of choices) counts.set(label, (counts.get(label) || 0) + 1);
    for (const item of choices)
      if (counts.get(item[1]) > 1)
        item[1] += ' · ' + current.patients.get(item[0]).patientId.slice(-6);
    const previousPatient = patient.value;
    select(patient, choices, current.contextId || previousPatient, 'Selecione o paciente');
    if (choices.length > 1 && !current.contextId && !previousPatient) patient.value = '';
    patient.onchange?.();
    verify.hidden = !current.onVerify || choices.length > 0;
    if (!choices.length) notice('Nenhum paciente com vínculo conferido nesta conversa.');
  }

  function format(dateStyle, zone) {
    return new Intl.DateTimeFormat('pt-BR', {
      ...(dateStyle && { dateStyle }),
      timeStyle: 'short',
      timeZone: zone,
    });
  }

  function selectionDetails(current, offer, serviceName, professionalName) {
    const day = new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'full',
      timeZone: current.zone,
    });
    const time = format(null, current.zone);
    return [
      ['Paciente', current.patients.get(patient.value)?.displayName],
      ['Data', day.format(offer.startMs)],
      ['Horário', time.formatRange(offer.startMs, offer.endMs)],
      ['Profissional', professionalName],
      ['Serviço', serviceName],
    ];
  }

  function renderSelection(element, details) {
    element.replaceChildren(
      ...details
        .filter(([, value]) => value)
        .map(([label, value]) => {
          const pair = node('div', '');
          pair.append(node('dt', label), node('dd', value));
          return pair;
        }),
    );
    return element;
  }

  function displayReceipt(current) {
    const booking = receipt.booking;
    stage('receipt');
    notice('');
    showResult(
      receipt.rescheduled ? 'Reserva remarcada' : 'Reserva confirmada',
      node('p', 'Reserva registrada na agenda. Nenhuma mensagem foi enviada por este painel.'),
      renderSelection(node('dl', '', { className: 'booking-summary' }), receipt.details),
    );
    actions(
      ...(booking.startMs > Date.now()
        ? [
            button('Remarcar esta reserva', () => {
              current.reschedule = true;
              professional.disabled = true;
              service.disabled = true;
              editCriteria();
              notice('Escolha outra data ou consulte novos horários para esta reserva.');
            }),
          ]
        : []),
      button(
        'Voltar à conversa',
        () => {
          hide(false);
          document.getElementById('messageInputBox')?.focus({ preventScroll: true });
        },
        true,
      ),
    );
  }

  async function confirm(current, offer, serviceName, professionalName) {
    const known = current.reschedule && receipt?.booking;
    const details = selectionDetails(current, offer, serviceName, professionalName);
    if (!patient.value && !known) {
      patient.focus();
      notice('Selecione um paciente com vínculo conferido antes de reservar.', true);
      return;
    }
    const input = known
      ? { startMs: offer.startMs, revision: known.revision }
      : {
          sessionId: current.sessionId,
          contextId: patient.value,
          ...(current.requestId && { requestId: current.requestId }),
          professionalId: professional.value,
          serviceId: service.value,
          startMs: offer.startMs,
          durationMinutes: offer.durationMinutes,
        };
    const path = known
      ? agenda + '/bookings/' + encodeURIComponent(known.id) + '/reschedule'
      : agenda + '/bookings';
    if (!known) {
      const decision = JSON.stringify(input);
      if (attempt?.decision !== decision) attempt = { decision, id: crypto.randomUUID() };
      input.operationId = attempt.id;
    }
    try {
      notice(known ? 'Remarcando…' : 'Confirmando reserva…');
      const saved = await request(current, path, input);
      attempt = null;
      receipt = {
        booking: saved,
        details,
        sessionId: current.sessionId,
        contextId: patient.value,
        rescheduled: !!known,
      };
      current.reschedule = false;
      professional.disabled = service.disabled = false;
      displayReceipt(current);
    } catch (error) {
      if (state !== current) throw error;
      if (error.status === 403) verify.hidden = !current.onVerify;
      if (error.status === 409 || error.status === 422) {
        stage('slots');
        showResult(
          'Escolha um novo horário',
          node('p', 'O horário não pôde ser reservado. Seus critérios de busca foram mantidos.'),
        );
        actions(
          button('Alterar busca', editCriteria),
          button('Atualizar horários', () => act(lookup), true),
        );
      }
      throw error;
    }
  }

  async function lookup(current) {
    results.replaceChildren();
    notice('Consultando horários…');
    const unchanged = current.reschedule && receipt?.booking;
    const input = new URLSearchParams({ date: date.value });
    if (!unchanged && service.value) input.set('serviceId', service.value);
    const path = unchanged
      ? agenda + '/bookings/' + encodeURIComponent(unchanged.id) + '/rescheduling-offers'
      : agenda + '/professionals/' + encodeURIComponent(professional.value) + '/day';
    const data = await request(current, path + '?' + input);
    if (unchanged && data.revision !== unchanged.revision)
      throw Error('Esta reserva foi atualizada. Confira a revisão na Agenda antes de remarcar.');
    if (!unchanged) selections(data);
    const zone = data.timeZone || current.zone;
    current.zone = zone;
    const time = format(null, zone);
    const localTime = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: zone,
    });
    const matches = data.offers.filter(
      (slot) => !after.value || localTime.format(slot.startMs) >= after.value,
    );
    stage('slots');
    if (!matches.length) {
      notice('');
      showResult(
        'Nenhum horário no recorte',
        node('p', 'Experimente outra data, serviço ou horário inicial.'),
      );
      actions(button('Alterar busca', editCriteria, true));
      return;
    }
    const choices = node('div', '', { className: 'op-booking-offers' });
    const professionalName = professional.selectedOptions[0]?.textContent;
    const serviceName = service.selectedOptions[0]?.textContent;
    const searchSummary = node(
      'p',
      [
        new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeZone: 'UTC' }).format(
          new Date(date.value + 'T12:00:00Z'),
        ),
        professionalName,
        serviceName,
      ]
        .filter(Boolean)
        .join(' · '),
    );
    function showSlots() {
      stage('slots');
      notice(matches.length + ' horários encontrados · ' + zone);
      showResult('Horários disponíveis', searchSummary, choices);
      actions(button('Alterar busca', editCriteria));
    }
    for (const offer of matches) {
      const label = time.formatRange(offer.startMs, offer.endMs);
      const offerControl = button(label, () => {
        stage('review');
        notice('');
        const selection = node('dl', '', { className: 'booking-summary' });
        const update = () =>
          renderSelection(
            selection,
            selectionDetails(current, offer, serviceName, professionalName),
          );
        update();
        patient.onchange = update;
        showResult(
          unchanged ? 'Revisar remarcação' : 'Revisar reserva',
          node(
            'p',
            unchanged
              ? 'Confira a nova data e o novo horário antes de confirmar.'
              : 'Confira os dados da consulta e o paciente vinculado à conversa.',
          ),
          selection,
        );
        actions(
          button('Escolher outro horário', () => {
            showSlots();
            offerControl.focus();
          }),
          button(
            unchanged ? 'Confirmar remarcação' : 'Confirmar reserva',
            () => act((active) => confirm(active, offer, serviceName, professionalName), true),
            true,
          ),
        );
      });
      choices.append(offerControl);
    }
    showSlots();
  }

  async function initialize(current) {
    notice('Carregando vínculo e agenda…');
    const catalog = await request(current, agenda);
    current.zone = catalog.timeZone;
    date.value = catalog.date;
    select(
      professional,
      catalog.professionals.map(({ id, displayName }) => [id, displayName]),
      '',
      'Selecione o profissional',
    );
    if (current.contextId) {
      const context = await request(
        current,
        current.contexts + '/' + encodeURIComponent(current.contextId),
      );
      if (context.status === 'verified') current.patients.set(context.contextId, context);
      select(
        patient,
        [...current.patients.values()].map(({ contextId, displayName }) => [
          contextId,
          displayName,
        ]),
        current.contextId,
        'Vínculo indisponível',
      );
      verify.hidden = !current.onVerify || !!patient.value;
      more.hidden = true;
    } else {
      notice('');
      await patients(current);
    }
    if (!current.zone || !professional.value) {
      notice(
        'A agenda precisa ter fuso, profissionais e serviços configurados para oferecer horários.',
      );
      return;
    }
    await loadServices(current);
    stage('criteria');
    if (
      receipt?.sessionId === current.sessionId &&
      receipt.contextId === patient.value &&
      receipt.booking.professionalId === professional.value &&
      receipt.booking.serviceId === service.value
    )
      displayReceipt(current);
    else if (!current.patients.size)
      notice(
        'Confira o vínculo para reservar. A disponibilidade pode ser consultada neste painel.',
      );
    else notice('');
  }

  async function loadServices(current) {
    const data = await request(
      current,
      agenda +
        '/professionals/' +
        encodeURIComponent(professional.value) +
        '/day?' +
        new URLSearchParams({ date: date.value }),
    );
    selections(data);
  }

  async function start(current) {
    actions();
    results.replaceChildren();
    try {
      await initialize(current);
    } catch (error) {
      if (state === current) {
        filters.hidden = true;
        showResult('Agenda indisponível');
        actions(button('Tentar novamente', () => act(start), true));
      }
      throw error;
    }
  }

  function open(options) {
    if (!options.sessionId) return;
    if (state?.busy) return;
    if (state?.sessionId === options.sessionId && !options.contextId) {
      hide();
      return;
    }
    hide(false);
    state = {
      ...options,
      controller: new AbortController(),
      contexts: '/api/conversations/' + encodeURIComponent(options.sessionId) + '/patient-contexts',
      patients: new Map(),
      scrollTop: options.messages?.scrollTop,
    };
    professional.disabled = service.disabled = false;
    after.value = '';
    patient.replaceChildren();
    patient.onchange = null;
    panel.querySelector('.booking-progress').hidden = false;
    panel.removeAttribute('aria-busy');
    panel.hidden = false;
    document.body.classList.add('op-booking-open');
    options.trigger?.setAttribute('aria-expanded', 'true');
    verify.hidden = !options.onVerify;
    more.hidden = true;
    byId('contact').textContent = options.contact;
    syncLayout();
    title.focus();
    act(start);
  }

  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    act(lookup);
  });
  filters.addEventListener('change', (event) => {
    results.replaceChildren();
    if (event.target !== professional) return;
    service.replaceChildren();
    notice('Carregando os serviços deste profissional…');
    act(async (current) => {
      await loadServices(current);
      notice('');
    });
  });
  more.addEventListener('click', () => act(patients));
  verify.addEventListener('click', () => {
    const callback = state?.onVerify;
    hide(false);
    callback?.();
  });
  window.LMConversationBooking = {
    open,
    retain(sessionId) {
      if (state && state.sessionId !== sessionId) hide(false);
      if (receipt && receipt.sessionId !== sessionId) receipt = null;
    },
  };
})();
