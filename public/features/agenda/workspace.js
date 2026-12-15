(function () {
  'use strict';
  const byId = (id) => document.getElementById('agenda-' + id);
  const status = byId('status'),
    setup = byId('setup'),
    calendar = byId('calendar');
  const professional = byId('professional'),
    service = byId('service'),
    date = byId('date');
  const filters = byId('filters'),
    day = byId('day'),
    configuration = byId('configuration');
  const pilot = byId('pilot');
  const taskLinks = byId('task-links');
  let task = 'calendar';
  let bookingFocus = null;
  let selectedSettings = 'profile';
  let selectedPilotLane = null;
  let pilotLoad = 0;
  let reservationPage = 0;
  let reservationScope = '';
  const weekdays = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
  const url = '/api/agenda';
  const fragment = new URLSearchParams(location.hash.slice(1));
  const linked = ['sessionId', 'contextId', 'requestId'].some((key) => fragment.has(key));
  const scope = linked
    ? {
        sessionId: fragment.get('sessionId'),
        contextId: fragment.get('contextId'),
        requestId: fragment.get('requestId'),
      }
    : null;
  let linkChecked = !linked;
  let requestIntent, patientName;
  let attempt, receiptBooking;
  let catalog,
    daily,
    loadedProfessional,
    loading = 0,
    saving = false;
  const settingsPath = () => `${url}/professionals/${encodeURIComponent(loadedProfessional)}`;

  function element(tag, label, properties = {}) {
    const item = document.createElement(tag);
    if (label) item.textContent = label;
    return Object.assign(item, properties);
  }

  function field(label, control) {
    const item = element('label', label);
    item.append(control);
    return item;
  }

  function button(text, handler) {
    const item = element('button', text, {
      type: handler ? 'button' : 'submit',
      disabled: saving,
      className: 'op-button',
    });
    if (handler) item.addEventListener('click', handler);
    return item;
  }

  function form(fields, actionLabel, commit, feedback) {
    const item = element('form', '', { className: 'lm-agenda-fields' });
    item.append(...fields, button(actionLabel));
    item.addEventListener('submit', (event) => {
      event.preventDefault();
      write(commit, feedback);
    });
    return item;
  }

  function sectionPanel(label, key, parent, className = '') {
    const item = element('section', '', { className });
    item.dataset.section = key;
    item.append(element('h3', label, { tabIndex: -1 }));
    parent.append(item);
    return item;
  }

  function switchPanels(parent, label, definitions, selected, onChange = () => {}) {
    const nav = element('div', '', { className: 'clinic-day-switch' });
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', label);
    const choose = (key) => {
      for (const entry of definitions) {
        entry.pane.hidden = entry.key !== key;
        entry.control.setAttribute('aria-pressed', String(entry.key === key));
      }
      onChange(key);
    };
    for (const entry of definitions) {
      entry.control = button(entry.label, () => choose(entry.key));
      if (entry.pane.id) entry.control.setAttribute('aria-controls', entry.pane.id);
      nav.append(entry.control);
    }
    parent.append(nav, ...definitions.map(({ pane }) => pane));
    choose(definitions.find(({ key }) => key === selected)?.key || definitions[0].key);
  }

  async function api(path, payload, method = 'POST') {
    const response = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...(payload === undefined
        ? {}
        : {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }),
    });
    if (response.status === 401) {
      location.assign('/atendente/');
      throw Error('Entre novamente para consultar a agenda.');
    }
    const body = await response.json();
    if (!response.ok) throw Error(body.message || 'A agenda está indisponível.');
    return body;
  }

  function setBusy(value) {
    const containers = [setup, calendar, configuration, pilot].filter(Boolean);
    containers.forEach((container) => {
      for (const control of container.querySelectorAll('button,input,select,textarea'))
        control.disabled = value;
    });
  }

  async function write(commit, feedback = status) {
    if (saving) return;
    saving = true;
    const focused = document.activeElement;
    const priorBooking = focused?.closest('#agenda-managed-day [data-booking-id]')?.dataset
      .bookingId;
    feedback.textContent = '';
    setBusy(true);
    try {
      await commit();
    } catch (error) {
      const target = feedback.isConnected ? feedback : status;
      target.textContent = error.message;
    } finally {
      saving = false;
      setBusy(false);
      if (document.activeElement === document.body) {
        if (focused?.isConnected) focused.focus();
        else if (priorBooking)
          day
            .querySelector(
              '[data-booking-id="' + CSS.escape(priorBooking) + '"] [data-open-booking]',
            )
            ?.focus();
      }
    }
  }

  function options(select, items, selected, empty) {
    select.replaceChildren(
      ...items.map(({ id, displayName }) => element('option', displayName, { value: id })),
    );
    if (!items.length) select.append(element('option', empty, { value: '' }));
    if (items.some((item) => item.id === selected)) select.value = selected;
  }

  function renderSetup() {
    setup.replaceChildren();
    setup.hidden = !catalog.canConfigure;
    if (setup.hidden) return;
    const pane = sectionPanel('Agenda da clínica', 'setup', setup);
    pane.append(element('p', 'Defina o fuso da operação e cadastre quem atende pela clínica.'));
    if (!catalog.professionals.length) {
      const zone = element('input', '', {
        required: true,
        maxLength: 64,
        value: catalog.timeZone || '',
        placeholder: 'America/Sao_Paulo',
        autocomplete: 'off',
      });
      pane.append(
        form([field('Fuso da clínica', zone)], 'Salvar fuso', async () => {
          await api(url + '/time-zone', { timeZone: zone.value.trim() }, 'PUT');
          await loadCatalog('Fuso da clínica salvo.');
        }),
      );
    } else {
      pane.append(element('p', 'Fuso da clínica: ' + catalog.timeZone));
    }
    if (!catalog.timeZone) return;
    const name = element('input', '', { required: true, maxLength: 100 });
    pane.append(
      form([field('Nome do profissional', name)], 'Cadastrar profissional', async () => {
        const result = await api(url + '/professionals', { displayName: name.value });
        await loadCatalog('Profissional cadastrado.', result.id);
      }),
    );
  }

  async function loadCatalog(notice = '', selected) {
    catalog = await api(url);
    if (linked) await checkLinkedScope();
    const prior = selected ?? professional.value;
    options(professional, catalog.professionals, prior, 'Nenhum profissional');
    date.value ||= catalog.date;
    calendar.hidden = !catalog.professionals.length;
    renderSetup();
    if (!calendar.hidden) {
      if (prior !== professional.value) service.value = '';
      await loadDay(notice);
    } else
      status.textContent =
        notice ||
        (catalog.timeZone
          ? 'Nenhum profissional cadastrado.'
          : 'Agenda aguardando configuração do fuso.');
    taskLinks.hidden = false;
    if (calendar.hidden && notice && task === 'pilot') await loadPilot();
  }

  function formatRange(zone) {
    const format = new Intl.DateTimeFormat('pt-BR', {
      timeZone: zone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'shortOffset',
    });
    return ({ startMs, endMs }) => format.format(startMs) + ' – ' + format.format(endMs);
  }

  function formatDayTime(zone, full) {
    const local = new Intl.DateTimeFormat('pt-BR', {
      timeZone: zone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'shortOffset',
    });
    const parts = (ms) =>
      Object.fromEntries(local.formatToParts(ms).map(({ type, value }) => [type, value]));
    return (interval) => {
      const start = parts(interval.startMs);
      const end = parts(interval.endMs);
      if (
        start.day !== end.day ||
        start.month !== end.month ||
        start.year !== end.year ||
        start.timeZoneName !== end.timeZoneName
      )
        return full(interval);
      return start.hour + ':' + start.minute + ' – ' + end.hour + ':' + end.minute;
    };
  }

  function group(title, entries, empty, makeItem, className = '') {
    const section = element('section');
    section.append(element('h3', title));
    if (!entries.length) section.append(element('p', empty));
    else {
      const list = element('ul', '', { className });
      for (const entry of entries) list.append(makeItem(entry));
      section.append(list);
    }
    return section;
  }

  async function checkLinkedScope() {
    linkChecked = false;
    requestIntent = null;
    patientName = null;
    const patient = byId('linked-patient');
    patient.textContent =
      'Vínculo indisponível para reserva. Volte ao atendimento e confira o paciente.';
    patient.hidden = false;
    if (!scope.sessionId || !scope.contextId) return;
    const path = '/api/conversations/' + encodeURIComponent(scope.sessionId);
    try {
      const context = await api(path + '/patient-contexts/' + encodeURIComponent(scope.contextId));
      if (context?.status !== 'verified') return;
      if (scope.requestId) {
        const request = await api(path + '/requests/' + encodeURIComponent(scope.requestId));
        if (
          request.state !== 'open' ||
          request.contextId !== scope.contextId ||
          !['first_appointment', 'follow_up'].includes(request.intent)
        )
          return;
        requestIntent = request.intent;
      }
      linkChecked = true;
      patientName = context.displayName;
      patient.textContent =
        'Reserva para ' + context.displayName + ' · vínculo da conversa conferido';
      patient.hidden = false;
    } catch (_) {
      // Keep the agenda read-only for this link when it can no longer be verified.
    }
  }

  function availabilityFor(data, label) {
    const availability = element('section', '', {
      id: 'agenda-availability',
      className: 'lm-agenda-availability',
    });
    const heading = element('h3', 'Horários disponíveis', { tabIndex: -1 });
    const selectedService = data.services.find(({ id }) => id === data.serviceId);
    const guidance = element('div', '', { className: 'clinic-day-guidance' });
    const serviceNotes = (target) => {
      if (guidance.childElementCount)
        sectionPanel('Orientações do serviço', 'service-notes', target, 'clinic-day-note').append(
          guidance,
        );
    };
    if (selectedService?.adminInstruction)
      guidance.append(
        element('p', 'Instrução administrativa · ' + selectedService.adminInstruction),
      );
    if (selectedService?.quickReply) {
      const copy = element('p', 'Resposta rápida · ' + selectedService.quickReply);
      guidance.append(copy);
      if (navigator.clipboard)
        guidance.append(
          button('Copiar resposta do serviço', () =>
            write(async () => {
              await navigator.clipboard.writeText(selectedService.quickReply);
              status.textContent = 'Resposta copiada.';
            }),
          ),
        );
    }
    if (selectedService?.returnDays)
      guidance.append(
        element(
          'p',
          'Prazo sugerido de retorno · ' + selectedService.returnDays + ' dias corridos',
        ),
      );
    if (
      requestIntent &&
      selectedService?.consultationType &&
      !['both', requestIntent].includes(selectedService.consultationType)
    ) {
      availability.append(
        heading,
        element('p', 'Escolha um serviço com o tipo de consulta da solicitação.'),
      );
      serviceNotes(availability);
      return availability;
    }
    if (!data.offers.length) {
      availability.append(
        heading,
        element(
          'p',
          data.serviceId
            ? 'Sem horário disponível para o serviço nesta data. Consulte outra data ou serviço.'
            : 'Não há serviço disponível para este profissional.',
        ),
      );
      serviceNotes(availability);
      return availability;
    }

    const canReserve = !linked || linkChecked;
    const choices = element('div');
    const review = element('section', '', { hidden: true, className: 'lm-agenda-review' });
    availability.append(choices, review);
    choices.append(
      heading,
      element(
        'p',
        canReserve
          ? data.offers.length + ' opções. Escolha um horário para reservar.'
          : 'Confira um vínculo vigente na conversa para reservar.',
      ),
    );
    const timeOptions = {
      timeZone: data.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    };
    const withOffset = new Intl.DateTimeFormat('pt-BR', {
      ...timeOptions,
      timeZoneName: 'shortOffset',
    });
    const offset = (ms) =>
      withOffset.formatToParts(ms).find(({ type }) => type === 'timeZoneName').value;
    const format =
      offset(data.offers[0].startMs) === offset(data.offers.at(-1).endMs)
        ? new Intl.DateTimeFormat('pt-BR', timeOptions)
        : withOffset;
    function slotList(offers, target) {
      const list = element('ul', '', { className: 'agenda-offers' });
      for (const offer of offers) {
        const time = format.format(offer.startMs) + ' – ' + format.format(offer.endMs);
        const row = element('li');
        if (canReserve)
          row.append(button(time, (event) => reviewOffer(offer, event.currentTarget)));
        else row.textContent = time;
        list.append(row);
      }
      target.append(list);
    }
    const periods = new Map([
      ['Manhã', []],
      ['Tarde', []],
      ['Noite', []],
    ]);
    const hour = new Intl.DateTimeFormat('pt-BR', { ...timeOptions, minute: undefined });
    for (const offer of data.offers) {
      const startHour = Number(hour.format(offer.startMs));
      periods.get(startHour < 12 ? 'Manhã' : startHour < 18 ? 'Tarde' : 'Noite').push(offer);
    }
    const periodPanes = [];
    for (const [period, offers] of periods) {
      if (!offers.length) continue;
      const pane = element('div', '', {
        className: 'clinic-day-slot-pane',
        id: 'agenda-period-' + period.toLowerCase().replace('ã', 'a'),
      });
      slotList(offers, pane);
      periodPanes.push({ key: period, label: period + ' · ' + offers.length, pane });
    }
    switchPanels(choices, 'Período dos horários disponíveis', periodPanes);
    serviceNotes(choices);

    function reviewOffer(offer, selected) {
      byId('booking-receipt').hidden = true;
      const heading = element('h3', 'Revisar reserva', { tabIndex: -1 });
      const feedback = element('p');
      feedback.setAttribute('role', 'status');
      const selectedService = data.services.find(({ id }) => id === data.serviceId);
      const patient = element('input', '', { required: true, maxLength: 36, autocomplete: 'off' });
      const confirmed = element('input', '', { required: true, type: 'checkbox' });
      const fields = linked
        ? []
        : [
            field('ID administrativo do paciente', patient),
            field('Conferi a identidade do paciente', confirmed),
          ];
      const bookingForm = form(
        fields,
        'Confirmar reserva',
        async () => {
          const input = {
            ...(linked
              ? scope
              : {
                  patientId: patient.value.trim().toLowerCase(),
                  confirmedPatient: confirmed.checked,
                }),
            professionalId: data.professional.id,
            serviceId: data.serviceId,
            durationMinutes: offer.durationMinutes,
            startMs: offer.startMs,
          };
          const decision = JSON.stringify(input);
          if (attempt?.decision !== decision)
            attempt = { decision, operationId: crypto.randomUUID() };
          const booking = await api(url + '/bookings', {
            ...input,
            operationId: attempt.operationId,
          });
          attempt = null;
          receiptBooking = {
            ...booking,
            label,
            serviceName: selectedService?.displayName,
            professionalName: data.professional.displayName,
            patientName,
          };
          showBookingReceipt();
          byId('receipt-title').focus();
          await loadDay();
        },
        feedback,
      );
      review.replaceChildren(
        heading,
        element('p', label(offer), { className: 'lm-agenda-review-time' }),
        element('p', data.professional.displayName + ' · ' + selectedService.displayName),
        feedback,
      );
      if (linked) review.append(element('p', 'Paciente: ' + patientName), bookingForm);
      else {
        const context = element('div', '', { className: 'clinic-day-booking-hint' });
        context.append(
          element('p', 'Para reservar pelo nome, use o cadastro conferido na conversa.'),
          element('a', 'Abrir Meu trabalho em outra aba', {
            href: '/atendente/chat.html',
            target: '_blank',
            rel: 'noopener',
          }),
        );
        review.append(element('h4', 'Reserva avulsa'), bookingForm, context);
      }
      review.append(
        button('Escolher outro horário', () => {
          review.hidden = true;
          choices.hidden = false;
          selected.focus();
        }),
      );
      choices.hidden = true;
      review.hidden = false;
      heading.focus();
    }
    return availability;
  }

  const bookingStates = {
    scheduled: 'Agendada',
    cancelled: 'Cancelada',
    completed: 'Realizada',
    no_show: 'Falta',
  };
  const bookingActions = {
    rescheduled: 'Remarcada',
    cancelled: 'Cancelada',
    completed: 'Realizada',
    no_show: 'Falta',
    attendance_corrected: 'Presença corrigida',
  };
  const bookingReasons = {
    patient_request: 'Solicitação do paciente',
    clinic_request: 'Solicitação da clínica',
    scheduling_error: 'Erro de agendamento',
    attendance_record_error: 'Erro no lançamento de presença',
  };

  function bookingConfirmation(booking, commit, feedback) {
    if (
      booking.status !== 'scheduled' ||
      booking.startMs <= Date.now() ||
      booking.confirmationStatus !== 'pending'
    )
      return null;
    const checked = element('input', '', { type: 'checkbox', required: true });
    return form(
      [field('Identidade e autoridade conferidas', checked)],
      'Confirmar manualmente',
      () => commit({ reviewed: checked.checked }),
      feedback,
    );
  }

  function showBookingReceipt() {
    const receipt = byId('booking-receipt');
    const heading = byId('receipt-title');
    const feedback = byId('receipt-status');
    const actions = byId('receipt-actions');
    const booking = receiptBooking;
    heading.textContent =
      booking.confirmationStatus === 'confirmed'
        ? 'Confirmação registrada.'
        : booking.status === 'scheduled'
          ? 'Reserva registrada.'
          : 'Reserva ' + bookingStates[booking.status].toLowerCase();
    byId('receipt-summary').textContent = [
      booking.label(booking),
      booking.professionalName,
      booking.serviceName,
      booking.patientName,
    ]
      .filter(Boolean)
      .join(' · ');
    feedback.textContent = '';
    actions.replaceChildren();
    const confirmation = bookingConfirmation(
      booking,
      async (fields) => {
        const current = await api(url + '/bookings/' + booking.id + '/confirm', {
          revision: booking.revision,
          ...fields,
        });
        receiptBooking = { ...booking, ...current };
        showBookingReceipt();
        heading.focus();
        await loadDay();
      },
      feedback,
    );
    if (confirmation)
      actions.append(
        element('p', 'Registre a confirmação após conferir a identidade e a autoridade.'),
        confirmation,
      );
    receipt.hidden = false;
  }

  function chooseOption(labels, placeholder) {
    const control = element('select', '', { required: true });
    control.append(element('option', placeholder, { value: '' }));
    for (const [value, label] of Object.entries(labels))
      control.append(element('option', label, { value }));
    return control;
  }

  function manageBooking(booking, data, shortTime, label) {
    const row = element('li');
    const time = new Intl.DateTimeFormat('pt-BR', {
      timeZone: data.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'shortOffset',
    });
    const serviceName = data.services.find(({ id }) => id === booking.serviceId)?.displayName;
    const next = booking.actions.recordAttendance
      ? 'Lançar desfecho'
      : booking.confirmationStatus === 'confirmed'
        ? 'Confirmada'
        : booking.status === 'scheduled'
          ? 'Conferir confirmação'
          : '';
    row.dataset.bookingId = booking.id;
    const patient = booking.patientName || 'Paciente sem nome disponível';
    const range = time.formatRange(booking.startMs, booking.endMs);
    const info = element('div', '', { className: 'clinic-day-reservation-info' });
    const tags = element('div', '', { className: 'clinic-day-tags' });
    tags.append(element('span', bookingStates[booking.status], { className: 'clinic-day-tag' }));
    if (next) tags.append(element('span', next, { className: 'clinic-day-tag' }));
    info.append(element('strong', patient), element('span', serviceName), tags);
    const dialog = element('dialog', '', { className: 'clinic-day-booking-dialog' });
    const id = 'agenda-reservation-' + booking.id;
    const heading = element('h2', 'Reserva de ' + range, { id, tabIndex: -1 });
    dialog.setAttribute('aria-labelledby', id);
    const openDialog = () => {
      if (!dialog.open) dialog.showModal();
      heading.focus();
    };
    const open = button('Abrir reserva', openDialog);
    open.dataset.openBooking = '';
    open.setAttribute('aria-label', 'Abrir reserva · ' + patient + ' · ' + range);
    const close = button('Fechar', () => dialog.close());
    const dialogHeader = element('header');
    dialogHeader.append(
      heading,
      close,
      element('p', patient, { className: 'clinic-day-booking-patient' }),
      element('p', [data.professional.displayName, serviceName].filter(Boolean).join(' · ')),
    );
    const feedback = element('p', '', { role: 'status', className: 'clinic-day-dialog-status' });
    const actionContent = element('div');
    dialog.append(dialogHeader, feedback, actionContent);
    row.append(
      element('span', range, { className: 'clinic-day-reservation-time' }),
      info,
      open,
      dialog,
    );
    dialog.addEventListener('close', () => open.focus());
    row.addEventListener('retorna:agenda-show-booking', openDialog);
    const actions = [];
    function action(key, title) {
      const pane = element('section', '', {
        className: 'clinic-day-dialog-action',
        id: id + '-' + key,
      });
      pane.append(element('h3', title));
      actions.push({ key, label: title, pane });
      return pane;
    }
    const route = url + '/bookings/' + booking.id;
    const submit = async (action, fields) => {
      const current = await api(route + '/' + action, { revision: booking.revision, ...fields });
      if (receiptBooking?.id === current.id && !byId('booking-receipt').hidden) {
        receiptBooking = {
          ...receiptBooking,
          ...(current.revision !== receiptBooking.revision && { confirmationStatus: undefined }),
          ...current,
        };
        showBookingReceipt();
      }
      return current;
    };
    const eventContent = element('div');
    const confirmation = bookingConfirmation(
      booking,
      async (fields) => {
        await submit('confirm', fields);
        dialog.close();
        bookingFocus = booking.id;
        await loadDay('Confirmação registrada.');
      },
      feedback,
    );
    if (confirmation) action('confirm', 'Confirmar presença').append(confirmation);
    if (booking.status === 'scheduled') {
      const preview = element('p', '', { role: 'status' });
      action('preview', 'Prévia').append(
        button('Ver prévia administrativa', () =>
          write(async () => {
            preview.textContent = '';
            const current = await api(route);
            if (current.status !== 'scheduled') {
              preview.textContent =
                'Reserva ' + bookingStates[current.status].toLowerCase() + '. Atualize a agenda.';
              return;
            }
            preview.textContent =
              'Prévia administrativa · Agendamento ' +
              label(current) +
              ' (' +
              data.timeZone +
              ') · Revisão ' +
              current.revision +
              '.';
          }, feedback),
        ),
        preview,
      );
    }
    if (booking.actions.reschedule) {
      const targetDay = element('input', '', { type: 'date', required: true, value: data.date });
      const slot = chooseOption({}, 'Consulte as opções');
      const results = element('div');
      targetDay.addEventListener('change', () => results.replaceChildren());
      action('reschedule', 'Remarcar').append(
        form(
          [field('Nova data no mesmo profissional', targetDay)],
          'Consultar remarcação',
          async () => {
            results.replaceChildren();
            const offers = await api(
              route + '/rescheduling-offers?' + new URLSearchParams({ date: targetDay.value }),
            );
            if (offers.revision !== booking.revision)
              throw Error('A reserva mudou. Atualize antes de remarcar.');
            if (!offers.offers.length) {
              results.append(element('p', 'Nenhuma nova oferta para a duração desta reserva.'));
              return;
            }
            slot.replaceChildren(
              element('option', 'Selecione a nova oferta', { value: '' }),
              ...offers.offers.map((entry) =>
                element('option', shortTime(entry), { value: entry.startMs }),
              ),
            );
            results.append(
              form(
                [field('Novo horário ofertado', slot)],
                'Confirmar remarcação',
                async () => {
                  await submit('reschedule', { startMs: Number(slot.value) });
                  date.value = targetDay.value;
                  dialog.close();
                  bookingFocus = booking.id;
                  await loadDay('Reserva remarcada.');
                },
                feedback,
              ),
            );
            slot.focus();
          },
          feedback,
        ),
        results,
      );
    }
    if (booking.actions.cancel) {
      const reason = chooseOption(
        {
          patient_request: bookingReasons.patient_request,
          clinic_request: bookingReasons.clinic_request,
          scheduling_error: bookingReasons.scheduling_error,
        },
        'Selecione o motivo',
      );
      action('cancel', 'Cancelar').append(
        element('p', 'Selecione o motivo antes de confirmar o cancelamento.'),
        form(
          [field('Motivo administrativo', reason)],
          'Cancelar reserva',
          async () => {
            await submit('cancel', { reason: reason.value });
            dialog.close();
            bookingFocus = booking.id;
            await loadDay('Reserva cancelada.');
          },
          feedback,
        ),
      );
    }
    if (booking.actions.recordAttendance) {
      const outcome = chooseOption(
        { completed: bookingStates.completed, no_show: bookingStates.no_show },
        'Selecione a presença',
      );
      action('attendance', 'Lançar presença').append(
        form(
          [field('Presença após o horário', outcome)],
          'Lançar presença',
          async () => {
            await submit('attendance', { status: outcome.value });
            dialog.close();
            bookingFocus = booking.id;
            await loadDay('Presença registrada.');
          },
          feedback,
        ),
      );
    }
    if (booking.actions.correctAttendance) {
      const correction = booking.status === 'completed' ? 'no_show' : 'completed';
      const reason = chooseOption(
        { attendance_record_error: bookingReasons.attendance_record_error },
        'Selecione o motivo',
      );
      action('correct', 'Corrigir presença').append(
        form(
          [field('Motivo da correção para ' + bookingStates[correction], reason)],
          'Corrigir presença',
          async () => {
            await submit('attendance', { status: correction, reason: reason.value });
            dialog.close();
            bookingFocus = booking.id;
            await loadDay('Presença corrigida.');
          },
          feedback,
        ),
      );
    }
    action('history', 'Histórico').append(
      button('Consultar histórico', () =>
        write(async () => {
          const snapshot = await api(route);
          eventContent.replaceChildren(
            group('Revisões', snapshot.events, 'Sem alterações registradas.', (event) => {
              const range =
                event.action === 'rescheduled'
                  ? ' · ' +
                    label({ startMs: event.previousStartMs, endMs: event.previousEndMs }) +
                    ' → ' +
                    label(event)
                  : '';
              return element(
                'li',
                'Revisão ' +
                  event.revision +
                  ' · ' +
                  bookingActions[event.action] +
                  range +
                  (event.reason ? ' · ' + bookingReasons[event.reason] : ''),
              );
            }),
          );
        }, feedback),
      ),
      eventContent,
    );
    actions.sort((a, b) => {
      const priority = [
        'attendance',
        'confirm',
        'reschedule',
        'correct',
        'preview',
        'cancel',
        'history',
      ];
      return priority.indexOf(a.key) - priority.indexOf(b.key);
    });
    switchPanels(actionContent, 'Ações da reserva', actions);
    return row;
  }

  function revision() {
    return daily.professional.revision;
  }

  function capacityView(data, intervals) {
    const view = element('section', '', { className: 'day-capacity' });
    view.append(element('h3', 'Ocupação e capacidade'));
    const statistics = element('dl');
    for (const [value, label] of [
      [data.bookings.length, 'Reservas no dia'],
      [data.blocks.length, 'Bloqueios'],
      [data.offers.length, 'Inícios disponíveis para o serviço'],
    ]) {
      const stat = element('div');
      stat.append(element('dt', label), element('dd', String(value)));
      statistics.append(stat);
    }
    view.append(statistics);
    if (!intervals.length) {
      view.append(element('p', 'Sem expediente, reservas ou bloqueios neste recorte.'));
      return view;
    }
    const start = intervals[0].startMs;
    const finish = Math.max(...intervals.map((item) => item.endMs));
    const span = finish - start;
    if (span <= 0) return view;
    const time = new Intl.DateTimeFormat('pt-BR', {
      timeZone: data.timeZone,
      hour: '2-digit',
      minute: '2-digit',
    });
    const scale = element('div', '', { className: 'day-capacity-scale' });
    for (let index = 0; index <= 4; index++)
      scale.append(element('span', time.format(start + (span * index) / 4)));
    scale.setAttribute('aria-hidden', 'true');
    view.append(scale);
    for (const [kind, tone] of [
      ['Expediente', 'work'],
      ['Reserva', 'booked'],
      ['Bloqueio', 'blocked'],
    ]) {
      const lane = element('div', '', { className: 'day-capacity-lane' });
      const items = intervals.filter((interval) => interval.kind === kind);
      const track = element('div', '', { className: 'day-capacity-track' });
      track.setAttribute('aria-hidden', 'true');
      for (const item of items) {
        const mark = element('span');
        mark.dataset.tone = tone;
        mark.style.insetInlineStart = ((item.startMs - start) / span) * 100 + '%';
        mark.style.insetInlineEnd = ((finish - item.endMs) / span) * 100 + '%';
        track.append(mark);
      }
      lane.append(element('strong', kind), track);
      view.append(lane);
    }
    return view;
  }

  function renderDay(data) {
    const label = formatRange(data.timeZone);
    options(
      service,
      data.services.map((item) => ({
        ...item,
        displayName: item.displayName + ' · ' + item.durationMinutes + ' min',
      })),
      data.serviceId,
      'Nenhum serviço',
    );
    const shortTime = formatDayTime(data.timeZone, label);
    const availability = availabilityFor(data, label);
    const managed = element('section', '', {
      id: 'agenda-managed-day',
      className: 'clinic-day-card clinic-day-reservations',
    });
    const headings = [
      element('h3', 'Reservas do dia', { tabIndex: -1 }),
      element('p', 'Abra uma reserva para confirmar, remarcar, cancelar ou lançar o desfecho.'),
    ];
    const rows = data.manageableBookings;
    const scope = data.professional.id + ':' + data.date;
    if (reservationScope !== scope) reservationPage = 0;
    reservationScope = scope;
    const pageSize = 8;
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    const list = element('ul', '', { className: 'clinic-day-reservation-list' });
    const pageText = element('p', '', { role: 'status' });
    const previous = button('Anterior', () => {
      if (reservationPage > 0) renderPage(reservationPage - 1);
    });
    const next = button('Próxima', () => {
      if (reservationPage < totalPages - 1) renderPage(reservationPage + 1);
    });
    const pageNav = element('nav', '', {
      className: 'clinic-day-page-nav',
      hidden: totalPages === 1,
    });
    pageNav.setAttribute('aria-label', 'Paginação das reservas');
    pageNav.append(pageText, previous, next);

    function renderPage(index) {
      reservationPage = Math.max(0, Math.min(totalPages - 1, index));
      const first = reservationPage * pageSize;
      list.replaceChildren(
        ...rows
          .slice(first, first + pageSize)
          .map((booking) => manageBooking(booking, data, shortTime, label)),
      );
      pageText.textContent =
        first +
        1 +
        '–' +
        Math.min(rows.length, first + pageSize) +
        ' de ' +
        rows.length +
        ' reservas';
      previous.setAttribute('aria-disabled', String(reservationPage === 0));
      next.setAttribute('aria-disabled', String(reservationPage >= totalPages - 1));
    }

    managed.addEventListener('retorna:agenda-booking', (event) => {
      const index = rows.findIndex(({ id }) => id === event.detail.id);
      if (index < 0) return;
      event.detail.found = true;
      const targetPage = Math.floor(index / pageSize);
      if (targetPage !== reservationPage) renderPage(targetPage);
      const target = list.querySelector('[data-booking-id="' + CSS.escape(event.detail.id) + '"]');
      if (event.detail.open) target?.dispatchEvent(new Event('retorna:agenda-show-booking'));
      else {
        const trigger = target?.querySelector('[data-open-booking]');
        if (trigger?.disabled)
          queueMicrotask(() => {
            if (!trigger.disabled) trigger.focus();
          });
        else trigger?.focus();
      }
    });
    managed.append(...headings);
    if (rows.length) {
      renderPage(reservationPage);
      managed.append(list, pageNav);
    } else
      managed.append(
        element('p', 'Nenhuma reserva disponível para sua equipe nesta data.', {
          className: 'clinic-day-empty',
        }),
      );
    const chronology = element('section', '', {
      id: 'agenda-occupied',
      className: 'clinic-day-chronology',
    });
    const intervals = [
      ...data.windows.map((interval) => ({ ...interval, kind: 'Expediente' })),
      ...data.bookings.map((interval) => ({ ...interval, kind: 'Reserva' })),
      ...data.blocks.map((interval) => ({ ...interval, kind: 'Bloqueio' })),
    ].sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs);
    chronology.append(
      group(
        'Sequência do dia',
        intervals,
        'Sem expediente, reservas ou bloqueios neste recorte.',
        (interval) => {
          const row = element('li');
          row.dataset.kind = interval.kind;
          row.append(
            element('strong', interval.kind),
            element('span', shortTime(interval), { className: 'lm-agenda-interval-time' }),
          );
          const description = [
            interval.patientName,
            bookingStates[interval.status],
            interval.outsideHours && 'Fora do expediente',
          ]
            .filter(Boolean)
            .join(' · ');
          if (description)
            row.append(element('span', description, { className: 'lm-agenda-interval-note' }));
          return row;
        },
      ),
    );
    if (data.windows.length && !data.bookings.length)
      chronology.append(element('p', 'Nenhuma reserva para este profissional nesta data.'));
    const today = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeZone: 'UTC' });
    byId('calendar-title').textContent = today.format(new Date(data.date + 'T12:00:00Z'));
    const name = byId('professional-name');
    name.textContent = data.professional.displayName;
    name.hidden = false;
    const zone = byId('timezone');
    zone.textContent = 'Fuso da clínica: ' + data.timeZone;
    zone.hidden = false;
    const schedule = [
      group('Expediente', data.windows, 'Sem expediente nesta data.', (item) =>
        element('li', label(item)),
      ),
      group('Bloqueios', data.blocks, 'Sem bloqueios nesta data.', (block) => {
        const item = element(
          'li',
          label(block) + (block.outsideHours ? ' · fora do expediente' : ''),
        );
        if (catalog.canConfigure)
          item.append(
            ' ',
            button('Liberar bloqueio', () =>
              write(async () => {
                await api(settingsPath() + '/blocks/' + block.id + '/release', {
                  revision: revision(),
                });
                await loadDay('Bloqueio liberado.');
              }),
            ),
          );
        return item;
      }),
    ];
    const exceptions = element('section', '', {
      id: 'agenda-exceptions',
      className: 'clinic-day-schedule-rules',
    });
    exceptions.append(...schedule);
    const dayDetails = element('section', '', {
      id: 'agenda-day-details',
      className: 'clinic-day-card',
    });
    dayDetails.append(element('h3', 'Como o dia está organizado'));
    switchPanels(
      dayDetails,
      'Detalhes do dia',
      [
        { key: 'timeline', label: 'Sequência do dia', pane: chronology },
        { key: 'rules', label: 'Expediente e bloqueios', pane: exceptions },
      ],
      day.querySelector('#agenda-exceptions:not([hidden])') ? 'rules' : 'timeline',
    );
    const capacity = capacityView(data, intervals);
    capacity.id = 'agenda-capacity';
    day.replaceChildren(availability, capacity, dayDetails, managed);
    showTask(task);
    if (bookingFocus) {
      displayBooking(bookingFocus, false);
      bookingFocus = null;
    }
    const current = data.manageableBookings.find(({ id }) => id === receiptBooking?.id);
    if (current && !byId('booking-receipt').hidden) {
      const receiptHadFocus = byId('booking-receipt').contains(document.activeElement);
      receiptBooking = { ...receiptBooking, ...current };
      showBookingReceipt();
      if (receiptHadFocus) byId('receipt-title').focus();
    }
    if (data.warnings.length)
      day.prepend(
        element(
          'p',
          data.warnings.includes('DATA_INEXISTENTE_NO_FUSO')
            ? 'Esta data não existe no fuso configurado.'
            : 'Parte do expediente foi omitida porque o horário muda no fuso da clínica.',
        ),
      );
  }

  function hoursLabel(value) {
    return [Math.floor(value / 60), value % 60]
      .map((part) => String(part).padStart(2, '0'))
      .join(':');
  }

  function minute(value) {
    if (value === '24:00') return 1440;
    const match = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(value);
    if (!match)
      throw Error('Informe horas no formato HH:mm. Use 24:00 somente para encerrar o dia.');
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function renderHours(pane, periods) {
    const rows = element('div');
    function row(period) {
      const rowItem = element('div', '', {
        className: 'lm-agenda-fields',
        role: 'group',
        ariaLabel: 'Faixa semanal',
      });
      const weekday = element('select', '', { name: 'weekday' });
      weekday.append(
        ...weekdays.map((label, index) => element('option', label, { value: index + 1 })),
      );
      weekday.value = period.weekday;
      const from = element('input', '', {
        required: true,
        name: 'from',
        value: hoursLabel(period.startMinute),
        maxLength: 5,
        size: 6,
      });
      const to = element('input', '', {
        required: true,
        name: 'to',
        value: hoursLabel(period.endMinute),
        maxLength: 5,
        size: 6,
      });
      rowItem.append(
        field('Dia', weekday),
        field('Início (HH:mm)', from),
        field('Fim (HH:mm)', to),
        button('Retirar faixa', () => rowItem.remove()),
      );
      rows.append(rowItem);
    }
    for (const period of periods) row(period);
    const add = button('Adicionar faixa', () =>
      row({ weekday: 1, startMinute: 540, endMinute: 1020 }),
    );
    const editor = form([rows, add], 'Salvar expediente', async () => {
      const hours = Array.from(rows.children, (item) => ({
        weekday: Number(item.querySelector('[name="weekday"]').value),
        startMinute: minute(item.querySelector('[name="from"]').value),
        endMinute: minute(item.querySelector('[name="to"]').value),
      }));
      const result = await api(settingsPath() + '/hours', { revision: revision(), hours }, 'PUT');
      await loadDay('Expediente atualizado.', result);
    });
    pane.append(editor);
  }

  function serviceForm(pane, selected) {
    const name = element('input', '', {
      required: true,
      maxLength: 100,
      value: selected?.displayName ?? '',
    });
    const duration = element('input', '', {
      type: 'number',
      required: true,
      min: 1,
      max: 1440,
      value: selected?.durationMinutes ?? '',
    });
    const type = element('select');
    options(
      type,
      [
        { id: 'both', displayName: 'Primeira consulta e retorno' },
        { id: 'first_appointment', displayName: 'Primeira consulta' },
        { id: 'follow_up', displayName: 'Retorno' },
      ],
      selected?.consultationType,
      '',
    );
    const instruction = element('textarea', '', {
      maxLength: 1000,
      value: selected?.adminInstruction ?? '',
      rows: 2,
    });
    const reply = element('textarea', '', {
      maxLength: 1000,
      value: selected?.quickReply ?? '',
      rows: 2,
    });
    const returnDays = element('input', '', {
      type: 'number',
      min: 1,
      max: 365,
      value: selected?.returnDays ?? '',
    });
    pane.append(
      form(
        [
          field('Serviço', name),
          field('Tipo de consulta', type),
          field('Duração em minutos', duration),
          field('Instrução administrativa', instruction),
          field('Resposta rápida do serviço', reply),
          field('Prazo de retorno em dias corridos', returnDays),
        ],
        selected ? 'Salvar serviço' : 'Cadastrar serviço',
        async () => {
          await api(
            settingsPath() + '/services' + (selected ? '/' + selected.id : ''),
            {
              displayName: name.value,
              durationMinutes: Number(duration.value),
              consultationType: type.value,
              adminInstruction: instruction.value,
              quickReply: reply.value,
              returnDays: returnDays.value === '' ? null : Number(returnDays.value),
              revision: revision(),
            },
            selected ? 'PUT' : 'POST',
          );
          await loadDay('Serviço salvo.');
        },
      ),
    );
  }

  function renderConfiguration(data) {
    configuration.replaceChildren(
      element('h2', 'Configuração do profissional', { tabIndex: -1 }),
      element('p', 'As configurações abaixo valem para o profissional selecionado.'),
    );
    const panes = element('div');
    const profile = sectionPanel('Nome do profissional', 'profile', panes);
    const name = element('input', '', {
      required: true,
      maxLength: 100,
      value: data.professional.displayName,
    });
    profile.append(
      form([field('Nome do profissional', name)], 'Salvar profissional', async () => {
        await api(settingsPath(), { displayName: name.value, revision: revision() }, 'PUT');
        await loadCatalog('Profissional atualizado.');
      }),
    );
    const services = sectionPanel('Serviços e tipos de consulta', 'services', panes);
    const choice = element('select');
    options(
      choice,
      [...data.services, { id: '', displayName: 'Cadastrar outro serviço' }],
      data.services.find(({ id }) => id === daily.serviceId)?.id,
      '',
    );
    const editor = element('div');
    const showService = () => {
      editor.replaceChildren();
      serviceForm(
        editor,
        data.services.find(({ id }) => id === choice.value),
      );
    };
    choice.addEventListener('change', showService);
    services.append(field('Escolher serviço para configurar', choice), editor);
    showService();
    const hours = sectionPanel('Expediente semanal', 'hours', panes);
    renderHours(hours, data.hours);
    const blocks = sectionPanel('Criar bloqueio', 'blocks', panes);
    const start = element('input', '', {
      type: 'datetime-local',
      required: true,
      value: daily.date + 'T09:00',
    });
    const end = element('input', '', {
      type: 'datetime-local',
      required: true,
      value: daily.date + 'T09:30',
    });
    blocks.append(
      form(
        [field('Início no fuso da clínica', start), field('Fim no fuso da clínica', end)],
        'Bloquear período',
        async () => {
          await api(settingsPath() + '/blocks', {
            revision: revision(),
            startLocal: start.value,
            endLocal: end.value,
          });
          await loadDay('Período bloqueado.');
        },
      ),
    );
    switchPanels(
      configuration,
      'Configurações do profissional',
      [
        { key: 'profile', label: 'Profissional', pane: profile },
        { key: 'services', label: 'Serviços', pane: services },
        { key: 'hours', label: 'Expediente semanal', pane: hours },
        { key: 'blocks', label: 'Bloqueios', pane: blocks },
      ],
      selectedSettings,
      (key) => {
        selectedSettings = key;
      },
    );
  }

  async function loadDay(notice = '', { conflicts = [], bookingConflicts = [] } = {}) {
    const turn = ++loading;
    const selected = professional.value;
    configuration.hidden = true;
    status.textContent = 'Carregando horários do dia…';
    const path = `${url}/professionals/${encodeURIComponent(selected)}`;
    const input = new URLSearchParams({ date: date.value });
    if (service.value && loadedProfessional === selected) input.set('serviceId', service.value);
    day.setAttribute('aria-busy', 'true');
    let data;
    try {
      data = await api(path + '/day?' + input);
    } catch (error) {
      if (turn !== loading) return;
      day.replaceChildren();
      byId('calendar-title').textContent = 'Agenda do dia';
      byId('professional-name').hidden = true;
      byId('timezone').hidden = true;
      status.textContent = '';
      throw error;
    } finally {
      if (turn === loading) day.removeAttribute('aria-busy');
    }
    if (turn !== loading) return;
    daily = data;
    loadedProfessional = selected;
    renderDay(data);
    if (conflicts.length) {
      const format = formatRange(data.timeZone);
      day.prepend(
        group('Bloqueios afetados pela mudança de expediente', conflicts, '', (item) =>
          element('li', format(item) + ' · bloqueio mantido'),
        ),
      );
    }
    if (bookingConflicts.length) {
      const format = formatRange(data.timeZone);
      day.prepend(
        group('Reservas afetadas pela mudança de expediente', bookingConflicts, '', (item) =>
          element('li', format(item) + ' · reserva mantida'),
        ),
      );
    }
    status.textContent = notice;
    if (catalog.canConfigure) {
      const config = await api(path + '/configuration');
      if (turn !== loading) return;
      if (config.professional.revision === data.professional.revision) {
        renderConfiguration(config);
        showTask(task);
      } else notice = 'A agenda mudou durante a consulta. Atualize para editar a revisão vigente.';
    }
    status.textContent = notice;
    if (task === 'pilot') await loadPilot();
  }

  const pilotLabels = {
    failed: 'Falha',
    uncertain: 'Resultado incerto',
    suppressed: 'Suprimido',
    no_response: 'Sem resposta',
    review_required: 'Revisão humana',
    action_required: 'Ação da recepção',
    confirm: 'Confirmação',
    cancel: 'Pedido de cancelamento',
    reschedule: 'Pedido de remarcação',
    unknown: 'Intenção a conferir',
    opposed: 'Oposição registrada',
    permission_missing: 'Permissão pendente',
    link_required: 'Vínculo a conferir',
    allowed: 'Contato autorizado',
  };
  const pilotReasons = {
    OPPOSED: 'Oposição registrada',
    PILOT_PAUSED: 'Piloto pausado',
    PERMISSION_REQUIRED: 'Permissão pendente',
    VERIFIED_LINK_REQUIRED: 'Vínculo a conferir',
    STALE_BOOKING: 'Revisão anterior',
    ALREADY_CONFIRMED: 'Confirmação já registrada',
    SHARED_CONTACT: 'Contato compartilhado',
    LINK_CHANGED: 'Vínculo alterado',
    CLINIC_WINDOW_CLOSED: 'Fora da janela de envio',
    CHANNEL_WINDOW_CLOSED: 'Janela do canal fechada',
    TEMPLATE_NOT_APPROVED: 'Template indisponível',
    TRANSPORT_REJECTED: 'Tentativa recusada pelo transporte',
    TRANSPORT_OUTCOME_UNKNOWN: 'Confira o resultado antes de qualquer nova tentativa',
    INTERRUPTED: 'Tentativa interrompida. Confira o resultado antes de tentar novamente',
    REFERENCE_REQUIRED: 'Referência ao lembrete indisponível',
    REFERENCE_NOT_FOUND: 'Envio de origem não identificado',
  };

  function displayBooking(id, open) {
    const detail = { id, open, found: false };
    byId('managed-day')?.dispatchEvent(new CustomEvent('retorna:agenda-booking', { detail }));
    return detail.found;
  }

  async function openBooking(row, bookingId, timeZone) {
    showTask('managed-day');
    professional.value = row.professionalId;
    const local = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' });
    date.value = local.format(Number(row.startMs));
    service.value = row.serviceId ?? '';
    await loadDay();
    if (!displayBooking(bookingId, true))
      throw Error('A reserva não está mais disponível neste recorte.');
  }

  async function loadPilot(notice = '') {
    if (!pilot) return;
    const turn = ++pilotLoad;
    const feedback = byId('pilot-status');
    feedback.textContent = 'Carregando acompanhamento…';
    const content = byId('pilot-content');
    try {
      const data = await api(url + '/pilot');
      if (turn !== pilotLoad) return;
      feedback.textContent = notice;
      const renderRange = data.timeZone ? formatRange(data.timeZone) : () => '';
      const update = (message, perform) =>
        write(async () => {
          await perform();
          await loadPilot(message);
        });
      const management = element('section', '', { className: 'clinic-day-pilot-list' });
      management.append(
        element('h3', 'Gestão dos lembretes'),
        element('p', data.paused ? 'Piloto pausado' : 'Piloto ativo para ensaio'),
      );
      if (data.canConfigure && (!data.paused || data.canResume)) {
        management.append(
          button(data.paused ? 'Retomar ensaio' : 'Pausar lembretes', () =>
            update(data.paused ? 'Ensaio retomado.' : 'Lembretes pausados.', () =>
              api(url + '/pilot/policy', { ...data.policy, paused: !data.paused }, 'PUT'),
            ),
          ),
        );
      }
      const bookings = group(
        'Próximos horários · 7 dias',
        data.bookings,
        'Nenhuma reserva visível neste período.',
        (row) => {
          const state =
            row.status === 'scheduled'
              ? row.confirmed
                ? 'Confirmada'
                : 'Pendente'
              : bookingStates[row.status];
          const item = element('li');
          item.append(
            element('p', [renderRange(row), row.professional, row.service, state].join(' · ')),
            element(
              'p',
              'Responsável: ' + (row.owner || 'Supervisão') + ' · ' + pilotLabels[row.eligibility],
            ),
            button('Abrir reserva', () =>
              write(() => openBooking(row, row.id, data.timeZone), feedback),
            ),
          );
          if (row.contextId && row.status === 'scheduled' && row.eligibility !== 'opposed') {
            const decision = element('dialog', '', { className: 'clinic-day-booking-dialog' });
            const decisionTitle = element('h3', 'Permissão e oposição do contato', {
              id: 'agenda-pilot-permission-' + row.id,
              tabIndex: -1,
            });
            decision.setAttribute('aria-labelledby', decisionTitle.id);
            const trigger = button('Permissão de contato', () => {
              decision.showModal();
              decisionTitle.focus();
            });
            const heading = element('header');
            heading.append(
              decisionTitle,
              button('Fechar', () => decision.close()),
            );
            decision.append(heading);
            decision.addEventListener('close', () => trigger.focus());
            item.append(trigger, decision);
            const decisionFeedback = element('p', '', {
              role: 'status',
              className: 'clinic-day-dialog-status',
            });
            decision.append(decisionFeedback);
            const reviewed = element('input', '', { type: 'checkbox', required: true });
            const origin = chooseOption(
              {
                in_person: 'Presencial',
                phone: 'Telefone',
                clinic_record: 'Registro da clínica',
              },
              'Selecione a origem',
            );
            const selection = chooseOption(
              {
                allow: 'Autorizar lembrete',
                revoke: 'Revogar permissão',
                oppose: 'Registrar oposição',
              },
              'Selecione a decisão',
            );
            decision.append(
              form(
                [
                  field('Destino e autoridade conferidos', reviewed),
                  field('Origem', origin),
                  field('Decisão', selection),
                ],
                'Registrar decisão de contato',
                async () => {
                  const input = {
                    sessionId: row.sessionId,
                    contextId: row.contextId,
                    reviewed: reviewed.checked,
                    origin: origin.value,
                  };
                  if (selection.value === 'oppose') await api(url + '/pilot/opposition', input);
                  else
                    await api(
                      url + '/pilot/permission',
                      { ...input, allowed: selection.value === 'allow' },
                      'PUT',
                    );
                  decision.close();
                  await loadPilot('Decisão de contato registrada.');
                  content.querySelector('[aria-pressed="true"]')?.focus();
                },
                decisionFeedback,
              ),
            );
          }
          if (
            !data.paused &&
            !row.reminderPrepared &&
            row.eligibility === 'allowed' &&
            row.status === 'scheduled' &&
            !row.confirmed &&
            row.startMs > Date.now()
          ) {
            item.append(
              button('Preparar lembrete', () =>
                update('Lembrete preparado na fila de ensaio.', () =>
                  api(url + '/bookings/' + row.id + '/reminder', { revision: row.revision }),
                ),
              ),
            );
          }
          return item;
        },
        'lm-agenda-bookings',
      );
      const exceptions = group(
        'Exceções que exigem ação',
        data.exceptions,
        'Nenhuma exceção pendente no seu escopo.',
        (row) => {
          const item = element('li');
          item.append(
            element(
              'p',
              [
                pilotLabels[row.state],
                pilotLabels[row.intent],
                pilotReasons[row.code],
                row.professional,
                row.startMs == null ? '' : renderRange(row),
              ]
                .filter(Boolean)
                .join(' · '),
            ),
            element('p', 'Responsável: ' + (row.owner || row.triageOwner || 'Supervisão')),
          );
          const act = (action, message) =>
            update(message, () =>
              api(url + '/pilot/exceptions/' + row.kind + '/' + row.id, {
                action,
                revision: row.revision,
              }),
            );
          if (row.bookingId && data.timeZone)
            item.append(
              button('Abrir reserva', () =>
                write(() => openBooking(row, row.bookingId, data.timeZone)),
              ),
            );
          if (row.claimable)
            item.append(button('Assumir triagem', () => act('claim', 'Triagem atribuída.')));
          if (row.closable) {
            const resolved = element('input', '', { type: 'checkbox', required: true });
            item.append(
              form(
                [field('Procedimento da recepção concluído', resolved)],
                'Concluir tratamento',
                async () => {
                  await api(url + '/pilot/exceptions/' + row.kind + '/' + row.id, {
                    action: 'close',
                    revision: row.revision,
                  });
                  await loadPilot('Tratamento registrado.');
                },
              ),
            );
          }
          return item;
        },
        'lm-agenda-bookings',
      );
      bookings.classList.add('clinic-day-pilot-list');
      exceptions.classList.add('clinic-day-pilot-list');
      const actions = element('header', '', { className: 'clinic-day-panel-actions' });
      const panes = element('div');
      actions.append(
        button('Atualizar acompanhamento', () =>
          update('Acompanhamento atualizado.', async () => {}),
        ),
      );
      switchPanels(
        panes,
        'Áreas do acompanhamento',
        [
          { key: 'bookings', label: 'Próximas reservas · ' + data.bookings.length, pane: bookings },
          { key: 'exceptions', label: 'Exceções · ' + data.exceptions.length, pane: exceptions },
          { key: 'management', label: 'Lembretes', pane: management },
        ],
        selectedPilotLane || (data.exceptions.length ? 'exceptions' : 'bookings'),
        (key) => {
          selectedPilotLane = key;
        },
      );
      content.replaceChildren(actions, panes);
    } catch (error) {
      if (turn !== pilotLoad) return;
      content.replaceChildren(button('Tentar novamente', () => write(loadPilot)));
      feedback.textContent = error.message;
    }
  }

  function refresh() {
    write(loadDay);
  }

  function showTask(next, focus = false) {
    const previous = task;
    task = next;
    const dailyTask = ['calendar', 'managed-day', 'configuration'].includes(task);
    const hasProfessionals = !!catalog?.professionals.length;
    day.hidden = task === 'configuration';
    calendar.hidden = !dailyTask || !hasProfessionals;
    for (const id of ['availability', 'capacity', 'day-details', 'managed-day']) {
      const panel = byId(id);
      if (panel) panel.hidden = id === 'managed-day' ? task !== id : task !== 'calendar';
    }
    for (const [id, panel] of [
      ['recovery', byId('recovery')],
      ['pilot', pilot],
    ])
      panel.hidden = task !== id;
    if (task === 'pilot' && previous !== task) loadPilot();
    if (task === 'recovery' && previous !== task)
      byId('recovery').dispatchEvent(new Event('retorna:agenda-recovery-open'));
    byId('settings').hidden =
      !catalog?.canConfigure || (task !== 'configuration' && hasProfessionals);
    configuration.hidden = task !== 'configuration' || !configuration.childElementCount;
    setup.hidden = !catalog?.canConfigure || (task !== 'configuration' && hasProfessionals);
    byId('booking-receipt').hidden = !receiptBooking || !['calendar', 'managed-day'].includes(task);
    for (const control of taskLinks.querySelectorAll('[data-agenda-jump]')) {
      const key = control.dataset.agendaJump;
      control.setAttribute('aria-pressed', String(key === task));
      if (key === 'configuration') control.hidden = !catalog?.canConfigure;
      if (key === 'managed-day') control.hidden = !hasProfessionals;
    }
    if (focus) {
      const target = byId(task === 'configuration' ? 'settings' : task);
      const heading = [...(target?.querySelectorAll('h2,h3') || [])].find(
        (candidate) => !candidate.closest('[hidden]'),
      );
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    }
  }
  for (const control of taskLinks.querySelectorAll('[data-agenda-jump]'))
    control.addEventListener('click', () => showTask(control.dataset.agendaJump, true));
  for (const [name, offset] of [
    ['previous', -1],
    ['today', 0],
    ['next', 1],
  ])
    byId(name).addEventListener('click', () => {
      const current = date.value || catalog.date;
      const newDate = new Date((offset ? current : catalog.date) + 'T12:00:00Z');
      newDate.setUTCDate(newDate.getUTCDate() + offset);
      const candidate = newDate.toISOString().slice(0, 10);
      if (candidate < date.min || candidate > date.max) return;
      date.value = candidate;
      refresh();
    });

  const returnLink = byId('return');
  if (linked && scope.sessionId) {
    const target = new URLSearchParams({ focusSession: scope.sessionId });
    if (scope.requestId) target.set('solicitacao', scope.requestId);
    const supervision = fragment.get('returnTo') === 'supervision';
    returnLink.hidden = false;
    returnLink.href =
      (supervision ? '/supervisor/atendein.html' : '/atendente/chat.html') + '#' + target;
    returnLink.textContent = scope.requestId ? '← Voltar à solicitação' : '← Voltar à conversa';
  }
  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    refresh();
  });
  professional.addEventListener('change', refresh);
  service.addEventListener('change', refresh);
  date.addEventListener('change', () => {
    if (date.checkValidity()) refresh();
  });
  window.LMHeader.mount(document.querySelector('.op-topbar'), { title: 'Agenda', heading: false });
  window.LMSidebar.mount(document.getElementById('sidebar'), 'operator');
  document.getElementById('buttonLogout').addEventListener('click', () => window.LMLogout());
  const retry = byId('retry');
  function initialize() {
    retry.hidden = true;
    return write(async () => {
      try {
        await loadCatalog();
        const bookingId = fragment.get('booking');
        if (bookingId && catalog.timeZone) {
          showTask('managed-day');
          const current = await api(url + '/bookings/' + encodeURIComponent(bookingId));
          await openBooking(current, current.id, catalog.timeZone);
        } else if (
          fragment.get('tarefa') === 'recovery' ||
          ['recoveryContext', 'releasedSlot', 'reviewRecovery'].some((key) => fragment.has(key))
        ) {
          showTask('recovery');
        } else if (
          new URLSearchParams(location.search).get('tarefa') === 'configuracao' &&
          catalog.canConfigure
        ) {
          showTask('configuration');
        } else {
          showTask(task);
        }
      } catch (error) {
        retry.hidden = false;
        throw error;
      }
    });
  }
  retry.addEventListener('click', initialize);
  initialize();
})();
