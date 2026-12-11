(function () {
  'use strict';
  const intents = {
    first_appointment: 'Primeira consulta',
    follow_up: 'Retorno',
    reschedule: 'Remarcação',
    cancellation: 'Cancelamento',
    question: 'Dúvida',
    human_handoff: 'Atendimento humano',
  };
  const actions = {
    review_identity: 'Conferir identidade',
    review_authority: 'Conferir autoridade',
    work_request: 'Tratar solicitação',
    follow_up: 'Retomar contato',
    human_handoff: 'Encaminhar à equipe',
    none: 'Concluída',
  };
  const reasons = {
    identity_unconfirmed: 'Telefone compartilhado ou identidade ainda não confirmada',
    authority_unconfirmed: 'Familiar, acompanhante ou terceiro sem autoridade confirmada',
    off_hours: 'Fora do expediente',
    human_handoff: 'Pediu uma pessoa, mensagem sensível ou dúvida no atendimento',
  };
  const outcomes = {
    handled: 'Tratada',
    answered: 'Respondida',
    handed_off: 'Assumida por uma pessoa',
    withdrawn: 'Retirada',
    duplicate: 'Duplicada',
  };
  const relationships = { self: 'Próprio paciente', representative: 'Representante verificado' };
  const pending = new Map();
  let dialog, title, context, content, status, view, trigger;

  function node(tag, label, attributes = {}) {
    const element = document.createElement(tag);
    if (label) element.textContent = label;
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  }

  function button(label, action, state) {
    const control = node('button', label, { type: 'button' });
    control.addEventListener('click', () => run(state, control, action));
    return control;
  }

  function select(items, placeholder) {
    const input = node('select');
    if (placeholder) input.append(node('option', placeholder, { value: '' }));
    for (const [value, label] of Object.entries(items))
      input.append(node('option', label, { value }));
    return input;
  }

  function field(label, control) {
    const container = node('label', label);
    container.append(control);
    return container;
  }

  function submit(form, label, state, action) {
    const control = node('button', label, { type: 'submit' });
    form.append(control);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      run(state, control, action);
    });
  }

  function confirmReview(label) {
    const check = node('input', '', { type: 'checkbox', required: '' });
    const wrapper = node('label');
    wrapper.append(check, ' ' + label);
    return wrapper;
  }

  function initialize() {
    if (dialog) return;
    dialog = node('dialog', '', {
      class: 'lm-staff-requests',
      'aria-labelledby': 'lm-request-title',
    });
    title = node('h2', 'Solicitações da recepção', {
      id: 'lm-request-title',
      tabindex: '-1',
      autofocus: '',
    });
    const close = node('button', 'Fechar', { type: 'button' });
    close.addEventListener('click', () => dialog.close());
    const header = node('header');
    header.append(title, close);
    context = node('div');
    status = node('p', '', { role: 'status', 'aria-live': 'polite' });
    content = node('div');
    dialog.append(header, context, status, content);
    dialog.addEventListener('close', () => {
      view?.controller.abort();
      view = null;
      pending.clear();
      context.replaceChildren();
      content.replaceChildren();
      status.textContent = '';
      trigger?.focus();
      trigger = null;
    });
    document.body.append(dialog);
  }

  function begin(settings) {
    initialize();
    if (settings.trigger) trigger = settings.trigger;
    view?.controller.abort();
    view = { ...settings, controller: new AbortController() };
    context.replaceChildren();
    content.replaceChildren();
    status.textContent = 'Carregando solicitações…';
    if (!dialog.open) dialog.showModal();
    title.focus();
    return view;
  }

  function invalidate() {
    view?.controller.abort();
    view = null;
    pending.clear();
    context.replaceChildren();
    content.replaceChildren();
    title.focus();
    status.textContent = 'Acesso indisponível. Abra uma conversa atribuída ou volte à carteira.';
  }

  async function api(state, url, body, method = 'POST') {
    const response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: state.controller.signal,
      ...(body == null
        ? {}
        : {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
    });
    if (state !== view) throw new DOMException('Ação interrompida', 'AbortError');
    if (response.status === 401 || response.status === 403) {
      invalidate();
      throw new DOMException('Acesso indisponível', 'AbortError');
    }
    const result = await response.json();
    if (!response.ok)
      throw Object.assign(Error(result.message || 'Não foi possível concluir a operação.'), {
        status: response.status,
      });
    return result;
  }

  async function run(state, control, action) {
    if (state !== view || state.busy) return;
    state.busy = true;
    const selection = state.contextChoice;
    const returnToSelection = selection && document.activeElement === selection;
    if (selection) selection.disabled = true;
    if (control) control.disabled = true;
    try {
      await action();
    } catch (error) {
      if (state === view && error.name !== 'AbortError')
        status.textContent = error.message || 'Não foi possível concluir a operação.';
    } finally {
      state.busy = false;
      if (control) control.disabled = false;
      if (selection) selection.disabled = false;
      if (
        returnToSelection &&
        state === view &&
        (document.activeElement === document.body || document.activeElement === dialog)
      )
        selection.focus();
    }
  }

  function section(title) {
    const container = node('section');
    if (title) container.append(node('h3', title));
    return container;
  }

  async function repeatedPage(container, state, path, renderItem, first, emptyText) {
    const list = node('ul');
    const more = button(
      'Carregar mais',
      async () => {
        const result = await api(state, path + '?after=' + encodeURIComponent(after));
        await show(result);
      },
      state,
    );
    let after;
    async function show(result) {
      const rows = await readPage(result.requests, renderItem);
      list.append(...rows);
      disambiguate(list.querySelectorAll('[data-option-label]'));
      after = result.after;
      more.hidden = !after;
    }
    if (!first.requests.length) container.append(node('p', emptyText));
    more.hidden = true;
    container.append(list, more);
    await show(first);
  }

  // The list endpoints return references only. Keep detail reads bounded per page.
  async function readPage(items, read) {
    const results = [];
    for (let index = 0; index < items.length; index += 4)
      results.push(...(await Promise.all(items.slice(index, index + 4).map(read))));
    return results;
  }

  function disambiguate(controls) {
    const counts = new Map();
    for (const control of controls) {
      const label = control.dataset.optionLabel;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    for (const control of controls) {
      const label = control.dataset.optionLabel;
      control.textContent =
        counts.get(label) > 1 ? label + ' · Ref. ' + control.dataset.optionRef : label;
    }
  }

  function patientLabel(info) {
    return info.displayName + ' · ' + relationships[info.relationship];
  }

  function queueItem(item, click, state, request, patient) {
    const row = node('li');
    const action = item.state === 'open' ? actions[item.nextAction] : 'Concluída';
    const objective = intents[request?.intent];
    const label = [
      objective,
      patient?.status === 'verified' ? patientLabel(patient) : null,
      action,
      item.conversationClosed ? 'Conversa encerrada' : null,
      objective ? null : 'Ref. ' + item.id.slice(0, 8),
    ]
      .filter(Boolean)
      .join(' · ');
    const control = button(label, click, state);
    control.dataset.optionLabel = label;
    control.dataset.optionRef = item.id;
    row.append(control);
    return row;
  }

  async function describeRequest(state, item) {
    try {
      const request = await api(state, state.requests + '/' + item.id);
      const patient =
        request.contextId && !request.conversationClosed
          ? await contextLabel(state, request.contextId)
          : null;
      return { request, patient };
    } catch (error) {
      if (error.status !== 404) throw error;
      return {};
    }
  }

  function openReview(from) {
    const state = begin({ trigger: from });
    const path = '/api/attendance-requests/review';
    content.append(button('Atualizar pendências', () => openReview(), state));
    run(state, null, async () => {
      const data = await api(state, path);
      const queue = section('Pendências da recepção');
      await repeatedPage(
        queue,
        state,
        path,
        (item) =>
          queueItem(
            item,
            () => open({ sessionId: item.sessionId, requestId: item.id, fromReview: true }),
            state,
          ),
        data,
        'Nenhuma pendência de revisão ou de conversa encerrada.',
      );
      content.prepend(queue);
      status.textContent = '';
    });
  }

  function bookingLink(state, contextId, requestId) {
    const scope = new URLSearchParams({ sessionId: state.sessionId, contextId });
    if (requestId) scope.set('requestId', requestId);
    return node('a', 'Abrir agenda para reservar', { href: '/atendente/agenda.html#' + scope });
  }

  async function examine(state, requestId, target, scroll = false) {
    const heading = target.firstElementChild;
    target.replaceChildren(heading, node('p', 'Carregando detalhes da solicitação…'));
    let request, patient;
    try {
      request = await api(state, state.requests + '/' + requestId);
      if (request.contextId && !request.conversationClosed)
        patient = await api(state, state.contexts + '/' + request.contextId);
    } finally {
      target.replaceChildren(heading);
    }
    if (request.intent) target.append(node('p', 'Objetivo: ' + intents[request.intent]));
    if (request.reviewReason) target.append(node('p', reasons[request.reviewReason]));
    if (request.identityStatus === 'review_required')
      target.append(node('p', 'O vínculo requer nova conferência. Preservar o pedido anterior.'));
    else if (request.identityStatus === 'manual_review')
      target.append(node('p', 'Identidade ou autoridade em revisão.'));
    else if (!request.conversationClosed) {
      if (patient?.status === 'verified') {
        target.append(node('p', 'Paciente: ' + patientLabel(patient)));
        if (request.state === 'open' && ['first_appointment', 'follow_up'].includes(request.intent))
          target.append(bookingLink(state, patient.contextId, request.id));
      } else target.append(node('p', 'Vínculo indisponível para conferência.'));
    }
    target.append(node('p', 'Próxima ação: ' + actions[request.nextAction]));
    if (scroll) heading.focus();
    if (request.state !== 'open') {
      if (request.outcome) target.append(node('p', outcomes[request.outcome]));
      return;
    }
    const save = async (change) => {
      await api(
        state,
        state.requests + '/' + requestId,
        { revision: request.revision, ...change },
        'PATCH',
      );
      open({ ...state, requestId, notice: 'Solicitação atualizada.' });
    };
    const form = node('form');
    const choices =
      request.identityStatus === 'verified'
        ? ['work_request', 'follow_up', 'human_handoff']
        : ['review_identity', 'review_authority', 'follow_up', 'human_handoff'];
    const nextActions = request.identityStatus === 'review_required' ? [] : choices;
    const availableOutcomes =
      request.identityStatus === 'verified'
        ? ['handled', 'answered', 'handed_off', 'withdrawn', 'duplicate']
        : request.identityStatus === 'manual_review'
          ? ['handed_off', 'withdrawn', 'duplicate']
          : state.supervision
            ? ['withdrawn', 'duplicate']
            : [];
    if (nextActions.length || availableOutcomes.length) {
      const decision = select({}, 'Selecione uma ação ou um desfecho');
      for (const [label, prefix, values, descriptions] of [
        ['Próximas ações', 'a:', nextActions, actions],
        ['Desfechos', 'o:', availableOutcomes, outcomes],
      ]) {
        if (!values.length) continue;
        const group = node('optgroup', '', { label });
        for (const value of values)
          group.append(node('option', descriptions[value], { value: prefix + value }));
        decision.append(group);
      }
      decision.required = true;
      form.append(field('Próxima ação ou desfecho', decision));
      submit(form, 'Salvar tratamento', state, () =>
        save({
          [decision.value.startsWith('a:') ? 'nextAction' : 'outcome']: decision.value.slice(2),
        }),
      );
      target.append(form);
    }
    if (!request.contextId && request.identityStatus === 'manual_review' && state.review) {
      target.append(
        button(
          'Vincular paciente selecionado',
          async () => {
            if (!state.chosen) throw Error('Selecione e confira um vínculo antes de continuar.');
            await save({ nextAction: 'work_request', contextId: state.chosen.contextId });
          },
          state,
        ),
      );
    }
  }

  function contextReview(state, target) {
    const disclosure = node('details');
    disclosure.append(node('summary', 'Supervisão: confirmar novo vínculo'));
    const form = node('form');
    const patientId = node('input', '', { autocomplete: 'off', maxlength: '36' });
    const displayName = node('input', '', { autocomplete: 'off', maxlength: '100' });
    const relationship = select(relationships, 'Selecione');
    relationship.required = true;
    form.append(
      field('ID administrativo de paciente ainda sem vínculo', patientId),
      field('Nome do paciente para novo cadastro', displayName),
      field('Pessoa autorizada para este contato', relationship),
      confirmReview('Conferi a identidade e a autoridade para o atendimento administrativo.'),
    );
    submit(form, 'Confirmar vínculo', state, async () => {
      const known = patientId.value.trim();
      const name = displayName.value.trim();
      if (!!known === !!name)
        throw Error('Informe somente o ID interno ou o nome de um cadastro novo.');
      const identity = known ? { patientId: known } : { displayName: name };
      const decision = {
        ...identity,
        expectedMobile: state.review.expectedMobile,
        relationship: relationship.value,
        reviewed: true,
      };
      const key = JSON.stringify(decision);
      if (state.contextDraft?.key !== key) state.contextDraft = { key, id: crypto.randomUUID() };
      const verified = await api(state, state.contexts, {
        ...decision,
        contextId: state.contextDraft.id,
      });
      addContextOptions(state, [verified]);
      state.contextChoice.value = verified.contextId;
      await selectContext(state);
      form.reset();
      state.contextDraft = null;
      status.textContent = 'Vínculo confirmado.';
    });
    disclosure.append(form);
    target.append(disclosure);
  }

  function correctContext(state, info) {
    const disclosure = node('details');
    disclosure.append(node('summary', 'Corrigir ou retirar este vínculo'));
    const form = node('form');
    const method = select(
      {
        correct: 'Revisar telefone ou representação',
        revoke: 'Revogar autoridade deste contato',
        retire: 'Retirar seleção desta conversa',
      },
      'Selecione',
    );
    method.required = true;
    const number = node('input', '', {
      inputmode: 'numeric',
      maxlength: '15',
      pattern: '[0-9]{8,15}',
      autocomplete: 'off',
    });
    number.value = state.review.expectedMobile;
    const relation = select(relationships);
    relation.value = info.relationship;
    const numberField = field('Telefone conferido, somente dígitos', number);
    const relationField = field('Representação conferida', relation);
    form.append(
      field('Correção', method),
      numberField,
      relationField,
      confirmReview('Conferi qual vínculo deve ser corrigido ou retirado.'),
    );
    function sync() {
      numberField.hidden = relationField.hidden = method.value !== 'correct';
      number.required = method.value === 'correct';
    }
    method.addEventListener('change', sync);
    sync();
    submit(form, 'Confirmar correção', state, async () => {
      const route = state.contexts + '/' + info.contextId;
      if (method.value === 'retire') await api(state, route + '/retirement', { reviewed: true });
      else
        await api(state, route + '/contact-correction', {
          contactLinkId: info.contactLinkId,
          replacementMobile: method.value === 'revoke' ? null : number.value,
          relationship: relation.value,
          reviewed: true,
        });
      open({ ...state, notice: 'Seleção ou autoridade atualizada.' });
    });
    disclosure.append(form);
    return disclosure;
  }

  function contextLabel(state, id) {
    if (!state.contextLabels.has(id)) {
      const read = api(state, state.contexts + '/' + id).catch((error) => {
        state.contextLabels.delete(id);
        throw error;
      });
      state.contextLabels.set(id, read);
    }
    return state.contextLabels.get(id);
  }

  function addContextOptions(state, page) {
    for (const info of page) {
      if (info?.status !== 'verified' || state.contextOptionIds.has(info.contextId)) continue;
      state.contextOptionIds.add(info.contextId);
      const option = node('option', patientLabel(info), { value: info.contextId });
      option.dataset.optionLabel = option.textContent;
      option.dataset.optionRef = info.patientId;
      state.contextChoice.append(option);
    }
    disambiguate(state.contextChoice.querySelectorAll('[data-option-label]'));
  }

  async function selectContext(state) {
    state.chosen = null;
    state.contextInfo.replaceChildren();
    const id = state.contextChoice.value;
    if (!id) return;
    const info = await api(state, state.contexts + '/' + id);
    if (state.contextChoice.value !== id) return;
    if (info?.status !== 'verified') {
      state.contextInfo.append(node('p', 'Vínculo indisponível para conferência.'));
      return;
    }
    state.chosen = info;
    state.contextInfo.append(
      node('p', 'Paciente selecionado: ' + patientLabel(info)),
      node('p', 'ID administrativo do paciente: ' + info.patientId),
      bookingLink(state, info.contextId),
    );
    if (state.review) state.contextInfo.append(correctContext(state, info));
  }

  function setupIdentity(state, data, target) {
    state.review = data.review;
    const identity = section('Paciente e autoridade');
    state.contextOptionIds = new Set();
    state.contextChoice = select({}, 'Selecione pelo nome do paciente');
    state.contextInfo = node('div', '', { 'aria-live': 'polite' });
    const more = button(
      'Carregar mais vínculos',
      async () => {
        const page = await api(state, state.contexts + '?after=' + encodeURIComponent(after));
        await add(page);
      },
      state,
    );
    let after;
    more.hidden = true;
    async function add(page) {
      const labels = await readPage(page.contextIds, (id) => contextLabel(state, id));
      addContextOptions(state, labels);
      if (!state.contextOptionIds.size && !page.after)
        state.contextInfo.textContent = 'Nenhum vínculo conferido para esta conversa.';
      after = page.after;
      more.hidden = !after;
    }
    state.contextChoice.addEventListener('change', () => {
      state.chosen = null;
      state.contextInfo.replaceChildren();
      run(state, state.contextChoice, () => selectContext(state));
    });
    identity.append(
      field('Paciente com vínculo conferido', state.contextChoice),
      state.contextInfo,
      more,
    );
    if (state.review) contextReview(state, identity);
    target.append(identity);
    return add(data);
  }

  function setupIntake(state, target, expanded) {
    const intake = node('details');
    intake.open = expanded;
    intake.append(node('summary', 'Registrar solicitação'));
    intake.append(node('p', 'Use o paciente selecionado acima ou indique um motivo para revisão.'));
    const form = node('form');
    const intent = select(intents, 'Selecione');
    intent.required = true;
    const reason = select(reasons, 'Nenhum');
    form.append(
      field('Objetivo do pedido', intent),
      field('Motivo para revisão ou encaminhamento', reason),
    );
    submit(form, 'Registrar solicitação', state, async () => {
      const decision = {
        intent: intent.value,
        reviewReason: reason.value || null,
        contextId: state.chosen?.contextId ?? null,
      };
      if (!decision.contextId && !decision.reviewReason)
        throw Error('Selecione e confira um vínculo ou escolha o motivo de revisão.');
      const key = JSON.stringify([state.sessionId, decision]);
      if (!pending.has(key)) pending.set(key, crypto.randomUUID());
      const result = await api(state, state.requests, {
        ...decision,
        operationId: pending.get(key),
      });
      pending.delete(key);
      open({ ...state, requestId: result.id, notice: 'Solicitação registrada.' });
    });
    intake.append(form);
    target.append(intake);
  }

  function open(settings) {
    const state = begin({
      sessionId: settings.sessionId,
      mobile: settings.mobile,
      contact: settings.contact,
      protocol: settings.protocol,
      requestId: settings.requestId,
      fromReview: settings.fromReview,
      trigger: settings.trigger,
    });
    const path = '/api/conversations/' + encodeURIComponent(state.sessionId);
    state.requests = path + '/requests';
    state.contexts = path + '/patient-contexts';
    state.contextLabels = new Map();
    const controls = node('div', '', { class: 'lm-request-actions' });
    controls.append(button('Atualizar solicitações', () => open(state), state));
    if (state.fromReview)
      controls.append(button('Voltar às pendências', () => openReview(), state));
    const body = node('div');
    content.append(controls);
    run(state, null, async () => {
      const list = await api(state, state.requests);
      state.supervision = !!state.fromReview || list.closed;
      context.append(
        node('p', 'Conversa: ' + (state.contact || (list.closed ? 'Encerrada' : 'Em atendimento'))),
      );
      if (state.protocol && state.protocol !== '-' && state.protocol !== '—')
        context.append(node('p', 'Protocolo: ' + state.protocol));
      if (!list.closed) {
        const data = await api(state, state.contexts);
        state.supervision ||= !!data.review;
        await setupIdentity(state, data, body);
      }
      const detail = section('Detalhes da solicitação');
      detail.firstElementChild.tabIndex = -1;
      detail.hidden = !state.requestId;
      const queue = section('Solicitações da conversa');
      body.append(queue, detail);
      await repeatedPage(
        queue,
        state,
        state.requests,
        async (item) => {
          const { request, patient } = await describeRequest(state, item);
          return queueItem(
            item,
            async () => {
              state.requestId = item.id;
              detail.hidden = false;
              status.textContent = '';
              await examine(state, item.id, detail, true);
            },
            state,
            request,
            patient,
          );
        },
        list,
        'Nenhuma solicitação registrada.',
      );
      if (!list.closed) setupIntake(state, body, !list.requests.length);
      try {
        if (state.requestId) await examine(state, state.requestId, detail);
      } finally {
        if (state === view) content.prepend(body);
      }
      if (settings.notice && state.requestId) detail.firstElementChild.focus();
      status.textContent = settings.notice || '';
    });
  }

  function revoke(mobile) {
    if (dialog?.open && view?.mobile != null && String(view.mobile) === String(mobile))
      invalidate();
  }

  function suspend() {
    if (dialog?.open && view) invalidate();
  }

  window.LMStaffRequests = Object.freeze({ open, openReview, revoke, suspend });
})();
