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
  let attempt;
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

  function form(fields, actionLabel, commit) {
    const item = element('form', '', { className: 'lm-agenda-fields' });
    item.append(...fields, button(actionLabel));
    item.addEventListener('submit', (event) => {
      event.preventDefault();
      write(commit);
    });
    return item;
  }

  function details(label, key, parent) {
    const item = element('details');
    item.dataset.section = key;
    item.append(element('summary', label));
    parent.append(item);
    return item;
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
      for (const control of container.querySelectorAll('button,input,select'))
        control.disabled = value;
    });
  }

  async function write(commit) {
    if (saving) return;
    saving = true;
    setBusy(true);
    try {
      await commit();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      saving = false;
      setBusy(false);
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
    const pane = details('Configurar agenda da clínica', 'setup', setup);
    pane.open = !catalog.professionals.length;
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
    if (calendar.hidden && notice) await loadPilot();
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
      }
      linkChecked = true;
    } catch (_) {
      // Keep the agenda read-only for this link when it can no longer be verified.
    }
  }

  function bookingForm(data, label) {
    const body = element('div');
    if (!linkChecked) {
      body.append(
        element('p', 'Abra um vínculo vigente na conversa para reservar neste contexto.'),
      );
      return body;
    }
    if (!data.offers.length) {
      return body;
    }
    const slot = element('select', '', { required: true });
    slot.append(
      element('option', 'Selecione um horário disponível', { value: '' }),
      ...data.offers.map((offer) => element('option', label(offer), { value: offer.startMs })),
    );
    const fields = [field('Horário disponível', slot)];
    const patient = element('input', '', { required: true, maxLength: 36, autocomplete: 'off' });
    const confirmed = element('input', '', { required: true, type: 'checkbox' });
    if (linked) body.append(element('p', 'Reserva vinculada à conversa selecionada.'));
    else {
      fields.push(
        field('ID administrativo do paciente', patient),
        field('Conferi a identidade do paciente', confirmed),
      );
    }
    body.append(
      form(fields, 'Confirmar reserva', async () => {
        const offer = data.offers.find(({ startMs }) => startMs === Number(slot.value));
        if (!offer) throw Error('Selecione um horário disponível.');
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
        showBookingReceipt(booking, label);
        await loadDay('Reserva registrada.');
      }),
    );
    return body;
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

  function showBookingReceipt(booking, label) {
    const receipt = byId('booking-receipt');
    receipt.dataset.bookingId = booking.id;
    receipt.textContent =
      'Reserva ' +
      bookingStates[booking.status].toLowerCase() +
      ' · ' +
      booking.id +
      ' · Revisão ' +
      booking.revision +
      ' · ' +
      label(booking);
    receipt.hidden = false;
  }

  function chooseOption(labels, placeholder) {
    const control = element('select', '', { required: true });
    control.append(element('option', placeholder, { value: '' }));
    for (const [value, label] of Object.entries(labels))
      control.append(element('option', label, { value }));
    return control;
  }

  function manageBooking(booking, data, label) {
    const row = element('li');
    const controls = details(
      bookingStates[booking.status] + ' · ' + label(booking) + ' · ' + booking.id.slice(0, 8),
      booking.id,
      row,
    );
    const route = url + '/bookings/' + booking.id;
    const submit = async (action, fields) => {
      const current = await api(route + '/' + action, { revision: booking.revision, ...fields });
      if (byId('booking-receipt').dataset.bookingId === current.id)
        showBookingReceipt(current, label);
      return current;
    };
    const eventContent = element('div');
    if (
      booking.status === 'scheduled' &&
      booking.startMs > Date.now() &&
      booking.confirmationStatus === 'pending'
    ) {
      const checked = element('input', '', { type: 'checkbox', required: true });
      controls.append(
        form(
          [field('Identidade e autoridade conferidas', checked)],
          'Confirmar manualmente',
          async () => {
            await submit('confirm', { reviewed: checked.checked });
            await loadDay('Confirmação registrada.');
          },
        ),
      );
    }
    if (booking.status === 'scheduled') {
      const preview = element('p', '', { role: 'status' });
      controls.append(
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
          }),
        ),
        preview,
      );
    }
    if (booking.actions.reschedule) {
      const targetDay = element('input', '', { type: 'date', required: true, value: data.date });
      const slot = chooseOption({}, 'Consulte as opções');
      const results = element('div');
      targetDay.addEventListener('change', () => results.replaceChildren());
      controls.append(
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
                element('option', label(entry), { value: entry.startMs }),
              ),
            );
            results.append(
              form([field('Novo horário ofertado', slot)], 'Confirmar remarcação', async () => {
                await submit('reschedule', { startMs: Number(slot.value) });
                date.value = targetDay.value;
                await loadDay('Reserva remarcada.');
              }),
            );
          },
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
      controls.append(
        form([field('Motivo administrativo', reason)], 'Cancelar reserva', async () => {
          await submit('cancel', { reason: reason.value });
          await loadDay('Reserva cancelada.');
        }),
      );
    }
    if (booking.actions.recordAttendance) {
      const outcome = chooseOption(
        { completed: bookingStates.completed, no_show: bookingStates.no_show },
        'Selecione a presença',
      );
      controls.append(
        form([field('Presença após o horário', outcome)], 'Lançar presença', async () => {
          await submit('attendance', { status: outcome.value });
          await loadDay('Presença registrada.');
        }),
      );
    }
    if (booking.actions.correctAttendance) {
      const correction = booking.status === 'completed' ? 'no_show' : 'completed';
      const reason = chooseOption(
        { attendance_record_error: bookingReasons.attendance_record_error },
        'Selecione o motivo',
      );
      controls.append(
        form(
          [field('Motivo da correção para ' + bookingStates[correction], reason)],
          'Corrigir presença',
          async () => {
            await submit('attendance', { status: correction, reason: reason.value });
            await loadDay('Presença corrigida.');
          },
        ),
      );
    }
    controls.append(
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
        }),
      ),
      eventContent,
    );
    return row;
  }

  function revision() {
    return daily.professional.revision;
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
    const availability = group(
      'Horários disponíveis',
      data.offers,
      data.serviceId
        ? 'Sem horário disponível para o serviço nesta data.'
        : 'Não há serviço disponível para este profissional.',
      (item) => element('li', label(item)),
      'agenda-offers',
    );
    availability.append(bookingForm(data, label));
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
    day.replaceChildren(
      element(
        'p',
        data.date.split('-').reverse().join('/') + ' · Fuso da clínica: ' + data.timeZone,
      ),
      availability,
      group('Horários reservados', data.bookings, 'Sem reservas nesta data.', (booking) =>
        element('li', label(booking) + (booking.outsideHours ? ' · fora do expediente' : '')),
      ),
      group(
        'Gerenciar reservas',
        data.manageableBookings,
        'Nenhuma reserva disponível para sua equipe nesta data.',
        (booking) => manageBooking(booking, data, label),
      ),
      ...schedule,
    );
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
    pane.append(
      form(
        [field('Serviço', name), field('Duração em minutos', duration)],
        selected ? 'Salvar serviço' : 'Cadastrar serviço',
        async () => {
          await api(
            settingsPath() + '/services' + (selected ? '/' + selected.id : ''),
            {
              displayName: name.value,
              durationMinutes: Number(duration.value),
              revision: revision(),
            },
            selected ? 'PUT' : 'POST',
          );
          await loadDay('Serviço salvo.');
        },
      ),
    );
  }

  function renderConfiguration(data, expanded) {
    configuration.hidden = false;
    configuration.replaceChildren(element('h3', 'Configuração do profissional'));
    const profile = details('Nome do profissional', 'profile', configuration);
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
    const services = details('Serviços e duração', 'services', configuration);
    for (const item of data.services) serviceForm(services, item);
    serviceForm(services, null);
    renderHours(details('Expediente semanal', 'hours', configuration), data.hours);
    const blocks = details('Criar bloqueio', 'blocks', configuration);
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
    for (const item of configuration.querySelectorAll('details'))
      item.open = expanded.has(item.dataset.section);
  }

  async function loadDay(notice = '', { conflicts = [], bookingConflicts = [] } = {}) {
    const turn = ++loading;
    const selected = professional.value;
    const expanded = new Set(
      Array.from(configuration.querySelectorAll('details[open]'), (item) => item.dataset.section),
    );
    configuration.hidden = true;
    status.textContent = 'Carregando horários do dia…';
    const path = `${url}/professionals/${encodeURIComponent(selected)}`;
    const input = new URLSearchParams({ date: date.value });
    if (service.value && loadedProfessional === selected) input.set('serviceId', service.value);
    day.replaceChildren();
    const data = await api(path + '/day?' + input);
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
    if (catalog.canConfigure) {
      const config = await api(path + '/configuration');
      if (turn !== loading) return;
      if (config.professional.revision === data.professional.revision)
        renderConfiguration(config, expanded);
      else notice = 'A agenda mudou durante a consulta. Atualize para editar a revisão vigente.';
    }
    status.textContent = notice;
    if (notice) await loadPilot();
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

  async function loadPilot(notice = '') {
    if (!pilot) return;
    const feedback = byId('pilot-status');
    feedback.textContent = 'Carregando acompanhamento…';
    const content = byId('pilot-content');
    try {
      const data = await api(url + '/pilot');
      feedback.textContent = notice;
      const renderRange = data.timeZone ? formatRange(data.timeZone) : () => '';
      const update = (message, perform) =>
        write(async () => {
          await perform();
          await loadPilot(message);
        });
      const openBooking = (row, bookingId) =>
        write(async () => {
          professional.value = row.professionalId;
          const local = new Intl.DateTimeFormat('sv-SE', {
            timeZone: data.timeZone,
            dateStyle: 'short',
          });
          date.value = local.format(row.startMs);
          await loadDay();
          const target = [...day.querySelectorAll('details')].find(
            (item) => item.dataset.section === bookingId,
          );
          if (!target) throw Error('A reserva não está mais disponível neste recorte.');
          target.open = true;
          target.querySelector('summary')?.focus();
        });
      const management = element('section');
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
      content.replaceChildren(
        button('Atualizar acompanhamento', () =>
          update('Acompanhamento atualizado.', async () => {}),
        ),
        group(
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
                'Responsável: ' +
                  (row.owner || 'Supervisão') +
                  ' · ' +
                  pilotLabels[row.eligibility],
              ),
              button('Abrir reserva', () => openBooking(row, row.id)),
            );
            if (row.contextId && row.status === 'scheduled' && row.eligibility !== 'opposed') {
              const decision = details('Permissão e oposição do contato', 'permission', item);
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
                    await loadPilot('Decisão de contato registrada.');
                  },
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
        ),
        group(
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
              item.append(button('Abrir reserva', () => openBooking(row, row.bookingId)));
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
        ),
        management,
      );
    } catch (error) {
      content.replaceChildren(button('Tentar novamente', () => write(loadPilot)));
      feedback.textContent = error.message;
    }
  }

  function refresh() {
    write(loadDay);
  }

  byId('pilot-link').addEventListener('click', (event) => {
    event.preventDefault();
    pilot.focus();
    pilot.scrollIntoView({ block: 'start' });
  });
  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    refresh();
  });
  professional.addEventListener('change', refresh);
  service.addEventListener('change', refresh);
  date.addEventListener('change', () => {
    if (date.checkValidity()) refresh();
  });
  window.LMHeader.mount(document.querySelector('.op-topbar'), { title: 'Agenda' });
  window.LMSidebar.mount(document.getElementById('sidebar'), 'operator');
  document.getElementById('buttonLogout').addEventListener('click', () => window.LMLogout());
  write(loadCatalog).then(() => {
    if (catalog) return loadPilot();
    byId('pilot-status').textContent = 'Acompanhamento indisponível.';
  });
})();
