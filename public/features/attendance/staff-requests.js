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
  let dialog, content, status, view, trigger;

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
    const title = node('h2', 'Solicitações da recepção', { id: 'lm-request-title' });
    const close = node('button', 'Fechar', { type: 'button' });
    close.addEventListener('click', () => dialog.close());
    const header = node('header');
    header.append(title, close);
    status = node('p', '', { role: 'status', 'aria-live': 'polite' });
    content = node('div');
    dialog.append(header, status, content);
    dialog.addEventListener('close', () => {
      view?.controller.abort();
      view = null;
      pending.clear();
      content.replaceChildren();
      status.textContent = '';
      trigger?.focus();
    });
    document.body.append(dialog);
  }

  function begin(settings) {
    initialize();
    if (settings.trigger) trigger = settings.trigger;
    view?.controller.abort();
    view = { ...settings, controller: new AbortController() };
    content.replaceChildren();
    status.textContent = 'Carregando…';
    if (!dialog.open) dialog.showModal();
    return view;
  }

  function invalidate() {
    view?.controller.abort();
    view = null;
    pending.clear();
    content.replaceChildren();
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
    if (!response.ok) throw Error(result.message || 'Não foi possível concluir a operação.');
    return result;
  }

  async function run(state, control, action) {
    if (state !== view || state.busy) return;
    state.busy = true;
    if (control) control.disabled = true;
    try {
      await action();
    } catch (error) {
      if (state === view && error.name !== 'AbortError')
        status.textContent = error.message || 'Não foi possível concluir a operação.';
    } finally {
      state.busy = false;
      if (control) control.disabled = false;
    }
  }

  function section(title) {
    const container = node('section');
    if (title) container.append(node('h3', title));
    return container;
  }

  function repeatedPage(container, state, path, renderItem, first, emptyText) {
    const list = node('ul');
    const more = button(
      'Carregar mais',
      async () => {
        const result = await api(state, path + '?after=' + encodeURIComponent(after));
        show(result);
      },
      state,
    );
    let after;
    function show(result) {
      for (const item of result.requests) list.append(renderItem(item));
      after = result.after;
      more.hidden = !after;
    }
    if (!first.requests.length) container.append(node('p', emptyText));
    container.append(list, more);
    show(first);
  }

  function queueItem(item, click, state) {
    const row = node('li');
    const action = item.state === 'open' ? actions[item.nextAction] : 'Concluída';
    const label =
      action +
      ' · ' +
      item.id.slice(0, 8) +
      (item.conversationClosed ? ' · conversa encerrada' : '');
    row.append(button(label, click, state));
    return row;
  }

  function openReview(from) {
    const state = begin({ trigger: from, reviewQueue: true });
    const path = '/api/attendance-requests/review';
    run(state, null, async () => {
      const data = await api(state, path);
      const queue = section('Pendências da recepção');
      repeatedPage(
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
      content.append(queue);
      status.textContent = '';
    });
  }

  function bookingLink(state, contextId, requestId) {
    const scope = new URLSearchParams({ sessionId: state.sessionId, contextId });
    if (requestId) scope.set('requestId', requestId);
    return node('a', 'Abrir agenda para reservar', { href: '/atendente/agenda.html#' + scope });
  }

  async function examine(state, requestId, target, scroll = false) {
    target.replaceChildren();
    const request = await api(state, state.requests + '/' + requestId);
    if (scroll) target.scrollIntoView?.({ block: 'nearest' });
    if (request.intent) target.append(node('p', intents[request.intent]));
    if (request.reviewReason) target.append(node('p', reasons[request.reviewReason]));
    if (request.identityStatus === 'review_required')
      target.append(node('p', 'O vínculo requer nova conferência. Preservar o pedido anterior.'));
    else if (request.identityStatus === 'manual_review')
      target.append(node('p', 'Identidade ou autoridade em revisão.'));
    else if (!request.conversationClosed)
      target.append(
        button(
          'Conferir paciente desta solicitação',
          async () => {
            const info = await api(state, state.contexts + '/' + request.contextId);
            if (info?.status === 'verified') {
              name.textContent = info.displayName + ' · ' + relationships[info.relationship];
              if (
                request.state === 'open' &&
                ['first_appointment', 'follow_up'].includes(request.intent)
              )
                name.append(' ', bookingLink(state, info.contextId, request.id));
            } else {
              name.textContent = 'Vínculo indisponível para conferência.';
            }
          },
          state,
        ),
      );
    const name = node('p');
    target.append(name);
    target.append(node('p', 'Próxima ação: ' + actions[request.nextAction]));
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
    const decisions = {};
    for (const action of nextActions) decisions['a:' + action] = actions[action];
    for (const outcome of availableOutcomes) decisions['o:' + outcome] = outcomes[outcome];
    if (Object.keys(decisions).length) {
      const decision = select(decisions, 'Selecione');
      decision.required = true;
      form.append(field('Próxima ação ou desfecho', decision));
      submit(form, 'Salvar ação', state, () =>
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
    disclosure.append(node('summary', 'Confirmar vínculo após conferência'));
    const form = node('form');
    const patientId = node('input', '', { autocomplete: 'off', maxlength: '36' });
    const displayName = node('input', '', { autocomplete: 'off', maxlength: '100' });
    const relationship = select(relationships, 'Selecione');
    relationship.required = true;
    form.append(
      field('ID interno conhecido do paciente', patientId),
      field('Nome para novo cadastro quando a identidade for inédita', displayName),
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
      const option = addContextOption(state, verified.contextId);
      state.contextChoice.value = option.value;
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

  function addContextOption(state, id) {
    const selectInput = state.contextChoice;
    const existing = Array.from(selectInput.options).find((option) => option.value === id);
    if (existing) return existing;
    const option = node('option', 'Vínculo ' + id.slice(0, 8), { value: id });
    selectInput.append(option);
    return option;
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
      node('p', info.displayName + ' · ' + relationships[info.relationship]),
      node('p', 'ID administrativo do paciente: ' + info.patientId),
      bookingLink(state, info.contextId),
    );
    if (state.review) state.contextInfo.append(correctContext(state, info));
  }

  function setupIntake(state, data, target) {
    state.review = data.review;
    const identity = section('Paciente e autoridade');
    state.contextChoice = select({}, 'Sem vínculo selecionado');
    state.contextInfo = node('div');
    const more = button(
      'Carregar mais vínculos',
      async () => {
        const page = await api(state, state.contexts + '?after=' + encodeURIComponent(after));
        add(page);
      },
      state,
    );
    let after;
    function add(page) {
      page.contextIds.forEach((id) => addContextOption(state, id));
      after = page.after;
      more.hidden = !after;
    }
    add(data);
    state.contextChoice.addEventListener('change', () => {
      state.chosen = null;
      state.contextInfo.replaceChildren();
      run(state, state.contextChoice, () => selectContext(state));
    });
    identity.append(
      field('Selecionar vínculo conferido', state.contextChoice),
      state.contextInfo,
      more,
    );
    if (state.review) contextReview(state, identity);
    const intake = section('Registrar solicitação');
    const form = node('form');
    const intent = select(intents, 'Selecione');
    intent.required = true;
    const reason = select(reasons, 'Nenhum');
    form.append(field('Intenção', intent), field('Motivo para revisão ou encaminhamento', reason));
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
    target.append(identity, intake);
  }

  function open(settings) {
    const state = begin({
      sessionId: settings.sessionId,
      mobile: settings.mobile,
      requestId: settings.requestId,
      fromReview: settings.fromReview,
      trigger: settings.trigger,
    });
    const path = '/api/conversations/' + encodeURIComponent(state.sessionId);
    state.requests = path + '/requests';
    state.contexts = path + '/patient-contexts';
    run(state, null, async () => {
      const list = await api(state, state.requests);
      state.supervision = !!state.fromReview || list.closed;
      const controls = node('div', '', { class: 'lm-request-actions' });
      controls.append(button('Atualizar', () => open(state), state));
      if (state.fromReview)
        controls.append(button('Voltar às pendências', () => openReview(), state));
      content.append(controls);
      if (!list.closed) {
        const data = await api(state, state.contexts);
        state.supervision ||= !!data.review;
        setupIntake(state, data, content);
      }
      const detail = section('Acompanhamento');
      const queue = section('Solicitações da conversa');
      repeatedPage(
        queue,
        state,
        state.requests,
        (item) =>
          queueItem(
            item,
            async () => {
              state.requestId = item.id;
              await examine(state, item.id, detail, true);
            },
            state,
          ),
        list,
        'Nenhuma solicitação registrada.',
      );
      content.append(queue, detail);
      if (state.requestId) await examine(state, state.requestId, detail);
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
