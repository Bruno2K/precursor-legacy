(function () {
  'use strict';
  const panel = document.querySelector('#agenda-recovery');
  if (!panel) return;
  const status = panel.querySelector('[role=status]');
  const content = panel.querySelector('[data-recovery-content]');
  const filters = panel.querySelector('form');
  const search = filters.querySelector('input[type=search]');
  const path = '/api/agenda/recovery';
  let busy = false;
  const fragment = new URLSearchParams(location.hash.slice(1));
  let selectedContext = fragment.get('recoveryContext');
  let selectedSlot = fragment.get('releasedSlot');
  let releasedDate = fragment.get('releasedDate') || '';
  let operation;
  let profileChoice = selectedContext;
  let data;
  let activeLane = selectedSlot
    ? 'slots'
    : selectedContext
      ? 'profile'
      : fragment.has('reviewRecovery')
        ? 'offers'
        : null;

  const taskLabels = { no_show: 'Recuperação após falta', follow_up: 'Retorno administrativo' };
  const resultLabels = {
    accepted: 'Aceite registrado. Reserva criada na agenda.',
    declined: 'Recusa registrada.',
    expired: 'Oferta vencida. Consulte novamente os candidatos para a vaga.',
    ineligible:
      'A oferta perdeu a elegibilidade do contato. Confira o vínculo e a política de contato.',
    manual_review: 'A vaga mudou. Consulte outro horário na Agenda e conclua a tratativa manual.',
    resolved_manually: 'Tratativa manual concluída.',
    completed: 'Tarefa concluída.',
    corrected: 'A falta foi corrigida.',
    rebooked: 'O paciente já foi reagendado. A recuperação foi encerrada.',
    cancelled: 'Tarefa cancelada.',
    paused: 'Os contatos estão pausados.',
    link_required: 'Confirme um vínculo vigente antes do contato.',
    permission_missing: 'Falta permissão para contatar este destinatário.',
    opposed: 'Há oposição vigente para este contato.',
    outside_window: 'O contato está fora da janela configurada pela clínica.',
    not_due: 'O retorno está programado para uma data futura.',
    ready: 'Contato elegível agora. Confira a identidade e o canal antes de qualquer contato.',
  };
  const eventLabels = {
    conversation: 'Conversa',
    linked: 'Vínculo registrado',
    retired: 'Vínculo encerrado',
    booking: 'Agendamento',
    created: 'Marcado',
    rescheduled: 'Remarcado',
    cancelled: 'Cancelado',
    completed: 'Realizado',
    no_show: 'Falta',
    attendance_corrected: 'Presença corrigida',
    confirmed: 'Confirmado',
    scheduled: 'Agendado',
    corrected: 'Encerrada por correção',
    rebooked: 'Encerrada por reagendamento',
    open: 'Aberto',
    request: 'Solicitação',
    resolved: 'Resolvida',
    none: 'Sem pendência',
    work_request: 'Trabalhar solicitação',
    follow_up: 'Acompanhar retorno',
    human_handoff: 'Encaminhar à recepção',
    review_identity: 'Revisar identidade',
    review_authority: 'Revisar autoridade',
  };

  function el(tag, label, properties = {}) {
    const item = document.createElement(tag);
    if (label) item.textContent = label;
    return Object.assign(item, properties);
  }

  function button(label, action) {
    const item = el('button', label, {
      className: 'op-button',
      type: action ? 'button' : 'submit',
    });
    if (action) item.addEventListener('click', () => run(action));
    return item;
  }

  function field(label, input) {
    const wrapper = el('label', label);
    wrapper.append(input);
    return wrapper;
  }

  function form(fields, actionLabel, action) {
    const item = el('form', '', { className: 'lm-agenda-fields' });
    item.append(...fields, button(actionLabel));
    item.addEventListener('submit', (event) => {
      event.preventDefault();
      run(action);
    });
    return item;
  }

  function select(placeholder, options, selected = '') {
    const item = el('select', '', { required: true });
    item.append(el('option', placeholder, { value: '' }));
    for (const [value, label] of options) item.append(el('option', label, { value }));
    item.value = options.some(([value]) => value === selected) ? selected : '';
    return item;
  }

  function list(parent, rows, empty, render, tag = 'ul') {
    if (!rows.length) {
      parent.append(el('p', empty));
      return;
    }
    const items = el(tag);
    items.append(...rows.map(render));
    parent.append(items);
  }

  function section(title) {
    const item = el('section');
    item.append(el('h4', title));
    return item;
  }

  function when(ms) {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: data.timeZone,
    }).format(new Date(Number(ms)));
  }

  function day(value) {
    return value.split('-').reverse().join('/');
  }

  async function api(route = '', payload) {
    const response = await fetch(path + route, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...(payload === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }),
    });
    if (response.status === 401) throw Error('Entre novamente para acessar a recuperação.');
    const body = await response.json();
    if (!response.ok) throw Error(body.message || 'Não foi possível acessar a recuperação.');
    return body;
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    const focus = document.activeElement;
    panel.setAttribute('aria-busy', 'true');
    filters.inert = true;
    content.inert = true;
    status.textContent = 'Consultando recuperação e retornos…';
    try {
      await action();
      if (status.textContent === 'Consultando recuperação e retornos…') status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      panel.setAttribute('aria-busy', 'false');
      filters.inert = false;
      content.inert = false;
      busy = false;
      if (document.activeElement === document.body && focus?.isConnected) focus.focus();
    }
  }

  async function refresh(notice = '') {
    const query = new URLSearchParams({ patient: search.value.trim(), releasedDate });
    if (fragment.get('reviewRecovery')) query.set('offerSource', fragment.get('reviewRecovery'));
    data = await api('?' + query);
    content.replaceChildren();
    const current = data.contexts.find((item) => item.id === selectedContext);
    if (!current && search.value) selectedContext = null;
    const profile = profileSection();
    const wait = waitSection();
    const slots = slotsSection();
    const offers = offersSection();
    const tasks = tasksSection();
    const nav = el('div', '', { className: 'clinic-day-switch' });
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', 'Áreas de vagas e retornos');
    const lanes = [
      ['tasks', 'Tarefas', data.tasks.length, tasks],
      ['slots', 'Vagas liberadas', data.released.length, slots],
      ['offers', 'Ofertas', data.offers.length, offers],
      ['wait', 'Lista de espera', data.waiting.length, wait],
      ['profile', 'Perfil do paciente', null, profile],
    ];
    activeLane ||= data.tasks.length ? 'tasks' : data.released.length ? 'slots' : 'profile';
    const controls = new Map();
    const choose = (key) => {
      activeLane = key;
      for (const [id, , , region] of lanes) {
        region.hidden = id !== activeLane;
        controls.get(id).setAttribute('aria-pressed', String(id === activeLane));
      }
    };
    for (const [key, label, total, region] of lanes) {
      region.id = 'agenda-recovery-' + key;
      region.classList.add('clinic-day-recovery-lane');
      region.firstElementChild.tabIndex = -1;
      const jump = el('button', label + (total === null ? '' : ' · ' + total), {
        className: 'op-button',
        type: 'button',
      });
      jump.setAttribute('aria-controls', region.id);
      jump.addEventListener('click', () => choose(key));
      controls.set(key, jump);
      nav.append(jump);
    }
    content.append(nav, ...lanes.map(([, , , region]) => region));
    choose(activeLane);
    if (selectedContext) {
      try {
        await renderProfile(profile.querySelector('[data-profile]'));
      } catch (error) {
        profile.querySelector('[data-profile]').textContent = error.message;
      }
    }
    if (selectedSlot && data.released.some(({ id }) => id === selectedSlot))
      await renderCandidates(slots.querySelector('[data-candidates]'), selectedSlot);
    status.textContent = notice;
  }

  function profileSection() {
    const item = section('Perfil do paciente');
    const labels = data.contexts.map(
      (context) =>
        context.patientName +
        (context.relationship === 'representative' ? ' · por representante' : ''),
    );
    const selected = select(
      'Selecione um paciente',
      data.contexts.map((context, index) => {
        const label = labels[index];
        return [
          context.id,
          labels.indexOf(label) === labels.lastIndexOf(label)
            ? label
            : label + ' · vinculado em ' + when(new Date(context.linkedAt).getTime()),
        ];
      }),
      profileChoice,
    );
    selected.addEventListener('change', () => {
      profileChoice = selected.value;
    });
    const profile = el('div');
    profile.dataset.profile = '';
    item.append(
      form([field('Paciente vinculado', selected)], 'Abrir perfil', async () => {
        selectedContext = selected.value;
        await renderProfile(profile);
      }),
      profile,
    );
    return item;
  }

  async function renderProfile(target) {
    target.replaceChildren();
    const person = await api('/profiles/' + selectedContext);
    target.append(el('h5', person.patientName));
    const next = el('div');
    next.append(el('h5', 'Próximas tarefas'));
    list(next, person.next, 'Nenhuma tarefa aberta para este perfil.', (task) =>
      el('li', taskLabels[task.kind] + ' · ' + day(task.dueDate)),
    );
    target.append(next, el('h5', 'Linha do tempo'));
    const events = el('div');
    const contextPath = '/profiles/' + selectedContext;
    function addEvents(result) {
      list(events, result.events, 'Nenhum evento disponível.', renderEvent, 'ol');
      if (result.nextOffset === null) return;
      const more = button('Carregar eventos anteriores', async () => {
        const previous = await api(contextPath + '?offset=' + result.nextOffset);
        more.remove();
        addEvents(previous);
      });
      events.append(more);
    }
    addEvents(person);
    target.append(events);
    const dueDate = el('input', '', {
      type: 'date',
      required: true,
      min: data.today,
      value: data.today,
    });
    const contextId = selectedContext;
    const serviceWithDeadline = data.services.filter(({ returnDays }) => returnDays != null);
    const deadline = select(
      'Escolher serviço para sugerir data',
      serviceWithDeadline.map((entry) => [
        entry.id,
        entry.serviceName + ' · ' + entry.professionalName,
      ]),
    );
    deadline.required = false;
    deadline.addEventListener('change', () => {
      const selected = serviceWithDeadline.find(({ id }) => id === deadline.value);
      if (!selected) return;
      const start = new Date(data.today + 'T00:00:00Z');
      start.setUTCDate(start.getUTCDate() + selected.returnDays);
      dueDate.value = start.toISOString().slice(0, 10);
    });
    const returnFields = [field('Data de retorno na clínica', dueDate)];
    if (serviceWithDeadline.length) returnFields.unshift(field('Prazo por serviço', deadline));
    target.append(
      form(returnFields, 'Programar retorno', async () => {
        const key = contextId + dueDate.value;
        if (operation?.key !== key) operation = { key, id: crypto.randomUUID() };
        await api('/tasks', { contextId, dueDate: dueDate.value, operationId: operation.id });
        operation = null;
        await refresh('Retorno administrativo programado.');
      }),
    );
    const service = select(
      'Selecione o serviço',
      data.services.map((entry) => [entry.id, entry.serviceName + ' · ' + entry.professionalName]),
    );
    const preference = select('Selecione a preferência', [
      ['any', 'Qualquer profissional com o mesmo serviço'],
      ['selected', 'Somente o profissional selecionado'],
    ]);
    const from = el('input', '', { type: 'datetime-local', required: true });
    const until = el('input', '', { type: 'datetime-local', required: true });
    target.append(
      el('h5', 'Incluir na lista de espera'),
      form(
        [
          field('Serviço e profissional', service),
          field('Preferência', preference),
          field('Disponível a partir de', from),
          field('Disponível até', until),
        ],
        'Incluir na lista',
        async () => {
          await api('/waitlist', {
            contextId,
            serviceId: service.value,
            preference: preference.value,
            availableFrom: from.value,
            availableUntil: until.value,
          });
          await refresh('Paciente incluído na lista de espera.');
        },
      ),
    );
  }

  function renderEvent(event) {
    const at = when(new Date(event.at).getTime());
    const kind = taskLabels[event.kind] || eventLabels[event.kind];
    const action =
      event.kind === 'no_show' || event.kind === 'follow_up'
        ? { open: 'Programada', completed: 'Concluída', cancelled: 'Cancelada' }[event.action] ||
          eventLabels[event.action]
        : eventLabels[event.action];
    const detail = /^\d{4}-\d{2}-\d{2}$/.test(event.detail)
      ? day(event.detail)
      : eventLabels[event.detail] || event.detail;
    return el(
      'li',
      [at, kind, action, detail !== action && detail, event.startMs && when(event.startMs)]
        .filter(Boolean)
        .join(' · '),
    );
  }

  function waitSection() {
    const item = section('Lista de espera');
    list(item, data.waiting, 'Nenhuma entrada aberta.', (entry) => {
      const row = el(
        'li',
        [
          entry.patientName,
          entry.serviceName,
          entry.professionalName || 'Qualquer profissional',
          when(entry.fromMs) + ' até ' + when(entry.untilMs),
        ].join(' · '),
      );
      row.append(
        ' ',
        button('Retirar da lista', async () => {
          await api('/waitlist/' + entry.id + '/withdraw', {});
          selectedSlot = null;
          await refresh('Paciente retirado da lista.');
        }),
      );
      return row;
    });
    return item;
  }

  function slotsSection() {
    const item = section('Vagas por cancelamento');
    const slot = select(
      'Selecione a vaga',
      data.released.map((entry) => [
        entry.id,
        [when(entry.startMs), entry.serviceName, entry.professionalName].join(' · '),
      ]),
      selectedSlot,
    );
    const filter = el('input', '', { type: 'date', min: data.today, value: releasedDate });
    item.append(
      form([field('Data da vaga', filter)], 'Filtrar vagas por data', async () => {
        releasedDate = filter.value;
        selectedSlot = null;
        await refresh();
      }),
    );
    const candidates = el('div');
    candidates.dataset.candidates = '';
    item.append(
      form([field('Vaga liberada', slot)], 'Consultar candidatos', async () => {
        selectedSlot = slot.value;
        await renderCandidates(candidates, selectedSlot);
      }),
      candidates,
    );
    return item;
  }

  async function renderCandidates(target, slotId) {
    target.replaceChildren();
    const route = '/released/' + slotId;
    const result = await api(route + '/candidates');
    if (result.hasActiveOffer) {
      target.append(
        el('p', 'Esta vaga já tem uma oferta vigente. Registre a resposta ou aguarde o prazo.'),
      );
      return;
    }
    target.append(
      el(
        'p',
        'Ordem de entrada na lista entre os candidatos elegíveis para o serviço, profissional e horário.',
      ),
    );
    list(
      target,
      result.candidates,
      'Nenhum candidato elegível.',
      (candidate) =>
        el('li', candidate.patientName + ' · ' + when(new Date(candidate.queuedAt).getTime())),
      'ol',
    );
    if (!result.candidates.length) return;
    const choice = select(
      'Selecione o candidato',
      result.candidates.map((candidate, index) => [
        candidate.id,
        index + 1 + '. ' + candidate.patientName,
      ]),
    );
    const validity = el('input', '', {
      type: 'number',
      min: '1',
      max: '1440',
      value: '30',
      required: true,
    });
    const reviewed = el('input', '', { type: 'checkbox', required: true });
    target.append(
      form(
        [
          field('Candidato', choice),
          field('Validade em minutos', validity),
          field('Identidade e canal conferidos', reviewed),
        ],
        'Preparar oferta individual',
        async () => {
          const result = await api(route + '/offers', {
            entryId: choice.value,
            validMinutes: Number(validity.value),
            reviewed: reviewed.checked,
          });
          activeLane = 'offers';
          await refresh(
            'Oferta preparada até ' +
              when(result.expiresMs) +
              '. O contato é assistido pela recepção.',
          );
        },
      ),
    );
  }

  function offersSection() {
    const item = section('Respostas e revisão de ofertas');
    list(item, data.offers, 'Nenhuma oferta pendente de resposta ou revisão.', (offer) => {
      const row = el(
        'li',
        [
          offer.patientName,
          offer.serviceName,
          offer.professionalName,
          when(offer.startMs),
          'Válida até ' + when(offer.expiresMs),
        ].join(' · '),
      );
      const resolve = offer.state === 'manual_review';
      if (resolve) {
        const link = el('a', 'Consultar outros horários na Agenda', { href: '#agenda-calendar' });
        row.append(el('p', resultLabels.manual_review), link);
      } else if (Number(offer.expiresMs) <= Date.now()) row.append(el('p', 'Prazo encerrado.'));
      const decision = resolve
        ? null
        : select('Selecione a resposta', [
            ['accept', 'Aceitou'],
            ['decline', 'Recusou'],
          ]);
      const reviewed = el('input', '', { type: 'checkbox', required: true });
      const fields = [
        field(
          resolve ? 'Tratativa manual conferida' : 'Identidade e autoridade conferidas',
          reviewed,
        ),
      ];
      if (decision) fields.unshift(field('Resposta verificada pela recepção', decision));
      row.append(
        form(fields, resolve ? 'Concluir tratativa manual' : 'Registrar resposta', async () => {
          const result = await api('/offers/' + offer.id + '/response', {
            decision: resolve ? 'resolve' : decision.value,
            reviewed: reviewed.checked,
          });
          selectedSlot = null;
          await refresh(resultLabels[result.state]);
        }),
      );
      return row;
    });
    return item;
  }

  function tasksSection() {
    const item = section('Tarefas de recuperação e retorno');
    list(item, data.tasks, 'Nenhuma tarefa aberta.', (task) => {
      const row = el(
        'li',
        [task.patientName, taskLabels[task.kind], day(task.dueDate)].join(' · '),
      );
      const route = '/tasks/' + task.id;
      const actions = el('div', '', { className: 'lm-agenda-recovery-result' });
      row.append(
        ' ',
        button('Conferir política de contato', async () => {
          const result = await api(route, { action: 'preview' });
          const decision = el('p', resultLabels[result.state], { tabIndex: -1 });
          const label = result.state === 'ready' ? 'Contato liberado' : 'Contato bloqueado';
          decision.replaceChildren(
            el('strong', label + '. '),
            el('span', resultLabels[result.state]),
          );
          actions.replaceChildren(decision);
          requestAnimationFrame(() => decision.focus());
          if (result.state !== 'ready') return;
          const reviewed = el('input', '', { type: 'checkbox', required: true });
          actions.append(
            form(
              [field('Identidade e canal conferidos', reviewed)],
              'Concluir contato assistido',
              async () => {
                const response = await api(route, {
                  action: 'complete',
                  reviewed: reviewed.checked,
                });
                await refresh(resultLabels[response.state]);
              },
            ),
          );
        }),
        ' ',
        button('Cancelar tarefa', async () => {
          const result = await api(route, { action: 'cancel' });
          await refresh(resultLabels[result.state]);
        }),
        actions,
      );
      return row;
    });
    return item;
  }

  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    activeLane = 'profile';
    run(() => refresh());
  });
  panel.addEventListener('retorna:agenda-recovery-open', () => {
    if (!data) run(() => refresh());
  });
  if (!panel.hidden) run(() => refresh());
})();
