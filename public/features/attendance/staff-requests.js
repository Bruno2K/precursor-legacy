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
  const requestStates = { open: 'Em aberto', resolved: 'Concluída', cancelled: 'Encerrada' };
  const outcomes = {
    handled: 'Tratada',
    answered: 'Respondida',
    handed_off: 'Assumida por uma pessoa',
    withdrawn: 'Retirada',
    duplicate: 'Duplicada',
  };
  const relationships = { self: 'Próprio paciente', representative: 'Representante verificado' };
  const pending = new Map();
  let dialog, title, context, content, status, view, trigger, dock, close;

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
    if (state.workDialog) control.className = 'care-dialog-primary';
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
    close = node('button', 'Fechar', { type: 'button' });
    close.addEventListener('click', () => dialog.close());
    const header = node('header');
    const heading = node('div');
    const eyebrow = node('p', 'Meu trabalho', { class: 'care-dialog-kicker', hidden: '' });
    heading.append(eyebrow, title);
    header.append(heading, close);
    context = node('div', '', { class: 'lm-request-context' });
    status = node('p', '', { role: 'status', tabindex: '-1', class: 'care-request-status' });
    content = node('div', '', { class: 'care-request-content' });
    dialog.append(header, context, status, content);
    dialog.addEventListener('close', () => {
      document.dispatchEvent(new Event('lm-requests-closed'));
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
    status.dataset.error = 'false';
    status.textContent = 'Carregando solicitações…';
    dialog.classList.toggle('care-requests-desk', !!view.workDialog);
    dialog.querySelector('.care-dialog-kicker').hidden = !view.workDialog;
    if (!dialog.open) {
      dock = settings.host || null;
      (dock || document.body).append(dialog);
      close.hidden = !!dock;
      title.textContent = dock?.hasAttribute('data-compact-review')
        ? 'Revisão de solicitações'
        : dock
          ? 'Pendências da recepção'
          : 'Solicitações da recepção';
      if (dock) dialog.show();
      else dialog.showModal();
    }
    if (view.workDialog)
      title.textContent = view.fromReview ? 'Revisão da solicitação' : 'Solicitações da conversa';
    if (!settings.keepFocus) title.focus();
    return view;
  }

  function invalidate() {
    view?.controller.abort();
    view = null;
    pending.clear();
    context.replaceChildren();
    content.replaceChildren();
    title.focus();
    status.dataset.error = 'true';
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
    status.dataset.error = 'false';
    try {
      await action();
    } catch (error) {
      if (state === view && error.name !== 'AbortError') {
        status.dataset.error = 'true';
        status.textContent = error.message || 'Não foi possível concluir a operação.';
        status.focus();
      }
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
    const list = node('ul', '', { class: 'lm-request-list' });
    const search = node('input', '', { type: 'search', maxlength: '100' });
    const filter = select({ open: 'Em aberto', done: 'Concluídas ou encerradas' }, 'Todas');
    const tools = node('div', '', { class: 'lm-request-filters' });
    const count = node('p', '', { role: 'status', class: 'care-request-count' });
    tools.append(
      field(
        state.compactReview ? 'Buscar por referência ou ação' : 'Buscar paciente ou pedido',
        search,
      ),
      field('Situação', filter),
    );
    const more = button(
      'Carregar mais solicitações',
      async () => {
        const result = await api(state, path + '?after=' + encodeURIComponent(after));
        const firstNew = await show(result);
        if (more.hidden && document.activeElement === document.body)
          firstNew?.querySelector('button')?.focus();
      },
      state,
    );
    const normalize = (value) =>
      value
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLocaleLowerCase('pt-BR')
        .trim();
    let after;
    const apply = () => {
      const query = normalize(search.value);
      let visible = 0;
      for (const row of list.children) {
        const group = row.dataset.state === 'open' ? 'open' : 'done';
        row.hidden = !(
          normalize(row.dataset.search).includes(query) &&
          (!filter.value || filter.value === group)
        );
        if (!row.hidden) visible++;
      }
      count.textContent = list.childElementCount
        ? (visible === 1 ? '1 solicitação exibida.' : visible + ' solicitações exibidas.') +
          (after ? ' A busca considera as solicitações carregadas.' : '')
        : emptyText;
      if (!visible && list.childElementCount) count.textContent += ' Ajuste os filtros.';
      more.hidden = !after;
    };
    async function show(result) {
      const rows = await readPage(result.requests, renderItem);
      list.append(...rows);
      // Work still pending is first, preserving server order within each situation.
      for (const row of Array.from(list.children).filter((row) => row.dataset.state !== 'open'))
        list.append(row);
      after = result.after;
      apply();
      return rows.find((row) => !row.hidden);
    }
    search.addEventListener('input', apply);
    filter.addEventListener('change', apply);
    if (first.requests.length) container.append(tools);
    container.append(count, list, more);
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

  function requestSummary(item, request, patient, contact, compactReview) {
    const objective = intents[request?.intent];
    const needsReview =
      request?.identityStatus === 'review_required' || request?.identityStatus === 'manual_review';
    const person = compactReview
      ? item.conversationClosed
        ? 'Conversa encerrada'
        : 'Conversa em andamento'
      : patient?.status === 'verified'
        ? patient.displayName
        : contact
          ? contact + ' · contato da conversa'
          : 'Paciente a conferir';
    const title = objective || (needsReview ? 'Vínculo a conferir' : 'Solicitação');
    const state = requestStates[item.state];
    const action = item.state === 'open' && actions[request?.nextAction || item.nextAction];
    return { person, title, state, action };
  }

  function queueItem(item, click, state, request, patient) {
    const row = node('li');
    const {
      person,
      title,
      state: situation,
      action,
    } = requestSummary(item, request, patient, state.contact, state.compactReview);
    row.dataset.state = item.state;
    row.dataset.search = [person, title, situation, action].filter(Boolean).join(' ');
    const description = node('div');
    if (state.workDialog) {
      const meta = node('div', '', { class: 'care-request-row-meta' });
      meta.append(
        node('span', situation, { class: 'care-request-badge' }),
        ...(item.conversationClosed ? [node('span', 'Conversa encerrada')] : []),
      );
      description.append(
        meta,
        node('strong', title, { class: 'care-request-name' }),
        node(
          'p',
          [person, !request?.intent && 'Ref. ' + item.id.slice(0, 8)].filter(Boolean).join(' · '),
        ),
      );
      if (action) description.append(node('p', 'Próximo passo: ' + action));
    } else {
      const identity = node('p');
      identity.append(node('strong', person), ' · ' + title);
      if (!request?.intent) identity.append(' · Ref. ' + item.id.slice(0, 8));
      description.append(
        identity,
        node(
          'p',
          [situation, !state.compactReview && item.conversationClosed && 'Conversa encerrada']
            .filter(Boolean)
            .join(' · '),
        ),
      );
      if (action && !state.compactReview) description.append(node('p', 'Próxima ação: ' + action));
    }
    const canBook =
      item.state === 'open' &&
      patient?.status === 'verified' &&
      ['first_appointment', 'follow_up'].includes(request?.intent) &&
      !item.conversationClosed &&
      !!state.sessionId;
    const label = action && !canBook ? action : 'Abrir solicitação';
    const control = button(label, () => click(control), state);
    control.setAttribute(
      'aria-label',
      label +
        ': ' +
        [person, title, action, !request?.intent && 'Ref. ' + item.id.slice(0, 8)]
          .filter(Boolean)
          .join(' · '),
    );
    const controls = node('div', '', { class: 'lm-request-row-actions' });
    if (canBook) controls.append(bookingLink(state, request.contextId, item.id));
    controls.append(control);
    row.append(description, controls);
    return row;
  }

  async function describeRequest(state, item) {
    const path = '/api/conversations/' + encodeURIComponent(item.sessionId || state.sessionId);
    try {
      const request = await api(state, path + '/requests/' + item.id);
      const patient =
        request.contextId && !request.conversationClosed
          ? await contextLabel(state, request.contextId, path + '/patient-contexts')
          : null;
      return { request, patient };
    } catch (error) {
      if (error.status !== 404) throw error;
      return {};
    }
  }

  function openReview(from, activeRequest, host = dock) {
    const compactReview = !!host?.hasAttribute('data-compact-review');
    const state = begin({
      trigger: from,
      host,
      compactReview,
      keepFocus: compactReview && !dock && !activeRequest,
    });
    const path = '/api/attendance-requests/review';
    state.contextLabels = new Map();
    content.append(button('Atualizar pendências', () => openReview(), state));
    run(state, null, async () => {
      const data = await api(state, path);
      const queue = section(dock ? 'Solicitações a revisar' : 'Pendências da recepção');
      await repeatedPage(
        queue,
        state,
        path,
        async (item) => {
          const { request, patient } = compactReview ? {} : await describeRequest(state, item);
          const control = queueItem(
            item,
            () => open({ sessionId: item.sessionId, requestId: item.id, fromReview: true }),
            state,
            request,
            patient,
          );
          control.querySelector('button').id = 'lm-review-' + item.id;
          return control;
        },
        data,
        'Nenhuma pendência de revisão ou de conversa encerrada.',
      );
      content.prepend(queue);
      status.textContent = '';
      if (activeRequest) {
        const row = document.getElementById('lm-review-' + activeRequest);
        (row || content.querySelector('button'))?.focus();
      }
    });
  }

  function bookingLink(state, contextId, requestId) {
    if (state.onBooking) {
      const openBooking = state.onBooking;
      const control = node('button', 'Agendar na conversa', { type: 'button' });
      if (state.workDialog) control.className = 'care-dialog-primary';
      control.addEventListener('click', () => {
        dialog.addEventListener('close', () => openBooking({ contextId, requestId }), {
          once: true,
        });
        dialog.close();
      });
      return control;
    }
    const returnTo = location.pathname.startsWith('/supervisor/') ? 'supervision' : 'attendance';
    const scope = new URLSearchParams({ sessionId: state.sessionId, contextId, returnTo });
    if (requestId) scope.set('requestId', requestId);
    return node('a', 'Reservar na Agenda', {
      class: 'lm-request-booking',
      href: '/atendente/agenda.html#' + scope,
    });
  }

  async function examine(state, requestId, target, focus) {
    const heading = target.firstElementChild;
    target.replaceChildren(heading);
    heading.textContent = 'Solicitação';
    status.textContent = 'Carregando detalhes da solicitação…';
    if (focus) status.focus();
    const request = await api(state, state.requests + '/' + requestId);
    const patient =
      request.contextId && !request.conversationClosed
        ? await api(state, state.contexts + '/' + request.contextId)
        : null;
    const {
      person,
      title,
      state: situation,
      action,
    } = requestSummary(request, request, patient, state.contact);
    heading.textContent = title;
    if (focus && document.activeElement === status) heading.focus();
    status.textContent = '';
    const summary = state.workDialog ? node('div', '', { class: 'care-request-summary' }) : target;
    if (state.workDialog) {
      target.append(summary);
      const details = node('dl');
      for (const [label, value] of [
        ['Paciente ou contato', person],
        ['Situação', situation],
        ['Próximo passo', action],
      ]) {
        if (!value) continue;
        const pair = node('div');
        pair.append(node('dt', label), node('dd', value));
        details.append(pair);
      }
      summary.append(details);
    } else {
      target.append(node('p', person), node('p', 'Situação: ' + situation));
      if (action) target.append(node('p', 'Próxima ação: ' + action));
    }
    if (request.reviewReason) summary.append(node('p', reasons[request.reviewReason]));
    if (request.conversationClosed) summary.append(node('p', 'Conversa encerrada.'));
    if (request.identityStatus === 'review_required')
      summary.append(node('p', 'Confira o vínculo novamente, preservando o pedido anterior.'));
    else if (request.identityStatus === 'manual_review')
      summary.append(node('p', 'O vínculo com o paciente ainda precisa de conferência.'));
    else if (!request.conversationClosed && patient?.status === 'verified') {
      summary.append(node('p', 'Vínculo conferido · ' + relationships[patient.relationship]));
      if (request.state === 'open' && ['first_appointment', 'follow_up'].includes(request.intent))
        summary.append(bookingLink(state, patient.contextId, request.id));
    } else if (!request.conversationClosed)
      summary.append(node('p', 'Vínculo indisponível para conferência.'));
    if (request.state !== 'open') {
      if (request.outcome) summary.append(node('p', 'Desfecho: ' + outcomes[request.outcome]));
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
    if (!request.contextId && request.identityStatus === 'manual_review' && state.review) {
      target.append(state.identity);
      state.contextAction.replaceChildren(
        button(
          'Vincular paciente à solicitação',
          async () => {
            if (!state.chosen) throw Error('Selecione e confira um paciente antes de vincular.');
            await save({ nextAction: 'work_request', contextId: state.chosen.contextId });
          },
          state,
        ),
      );
    }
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
      if (state.workDialog) {
        const block = section('Como o pedido fica agora?');
        const mode = select(
          {
            ...(nextActions.length && { action: 'Deixar em aberto com um próximo passo' }),
            ...(availableOutcomes.length && { outcome: 'Concluir com um desfecho' }),
          },
          'Selecione',
        );
        const action = select(
          Object.fromEntries(nextActions.map((value) => [value, actions[value]])),
          'Selecione o próximo passo',
        );
        const outcome = select(
          Object.fromEntries(availableOutcomes.map((value) => [value, outcomes[value]])),
          'Selecione o desfecho',
        );
        const actionField = field('Próximo passo', action);
        const outcomeField = field('Desfecho', outcome);
        mode.required = true;
        function sync() {
          actionField.hidden = mode.value !== 'action';
          outcomeField.hidden = mode.value !== 'outcome';
          action.required = !actionField.hidden;
          outcome.required = !outcomeField.hidden;
        }
        mode.addEventListener('change', sync);
        sync();
        form.append(field('Tratamento do pedido', mode), actionField, outcomeField);
        submit(form, 'Salvar tratamento', state, () =>
          save(mode.value === 'action' ? { nextAction: action.value } : { outcome: outcome.value }),
        );
        block.append(form);
        target.append(block);
        return;
      }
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
      if (state.identity && target.contains(state.identity)) {
        const other = node('details');
        other.append(node('summary', 'Outras ações da solicitação'), form);
        target.append(other);
      } else target.append(form);
    }
  }

  function contextReview(state, target) {
    const disclosure = node('details');
    disclosure.append(node('summary', 'Supervisão: criar vínculo para outro paciente'));
    const form = node('form');
    const patientId = node('input', '', { autocomplete: 'off', maxlength: '36' });
    const displayName = node('input', '', { autocomplete: 'off', maxlength: '100' });
    const relationship = select(relationships, 'Selecione');
    relationship.required = true;
    form.append(
      node(
        'p',
        'Para um paciente já cadastrado e sem vínculo, use a referência do cadastro. Para um novo cadastro, informe o nome.',
      ),
      field('Referência administrativa do cadastro existente', patientId),
      field('Nome para novo cadastro', displayName),
      field('Pessoa autorizada para este contato', relationship),
      confirmReview('Conferi a identidade e a autoridade para o atendimento administrativo.'),
    );
    submit(form, 'Confirmar vínculo', state, async () => {
      const known = patientId.value.trim();
      const name = displayName.value.trim();
      if (!!known === !!name)
        throw Error('Informe a referência do cadastro existente ou o nome para um novo cadastro.');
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

  function contextLabel(state, id, path = state.contexts) {
    const url = path + '/' + id;
    if (!state.contextLabels.has(url)) {
      const read = api(state, url).catch((error) => {
        state.contextLabels.delete(url);
        throw error;
      });
      state.contextLabels.set(url, read);
    }
    return state.contextLabels.get(url);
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
    state.contextTools.replaceChildren();
    const id = state.contextChoice.value;
    if (!id) return;
    const info = await api(state, state.contexts + '/' + id);
    if (state.contextChoice.value !== id) return;
    if (info?.status !== 'verified') {
      state.contextInfo.append(node('p', 'Vínculo indisponível para conferência.'));
      return;
    }
    state.chosen = info;
    state.contextInfo.append(node('p', 'Vínculo conferido · ' + patientLabel(info)));
    state.contextTools.append(bookingLink(state, info.contextId));
    const tools = node('details');
    tools.append(
      node('summary', 'Histórico e dados do vínculo'),
      node('p', 'Referência do cadastro: ' + info.patientId),
      node('a', 'Abrir perfil e linha do tempo', {
        href: '/atendente/agenda.html#' + new URLSearchParams({ recoveryContext: info.contextId }),
      }),
    );
    if (state.review) tools.append(correctContext(state, info));
    state.contextTools.append(tools);
  }

  function setupIdentity(state, data) {
    state.review = data.review;
    const identity = section('Selecionar paciente');
    state.identity = identity;
    state.contextOptionIds = new Set();
    state.contextChoice = select({}, 'Selecione pelo nome do paciente');
    state.contextInfo = node('div', '', { 'aria-live': 'polite' });
    state.contextAction = node('div');
    state.contextTools = node('div');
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
        state.contextInfo.textContent = 'Nenhum paciente com vínculo conferido nesta conversa.';
      after = page.after;
      more.hidden = !after;
    }
    state.contextChoice.addEventListener('change', () => {
      state.chosen = null;
      state.contextInfo.replaceChildren();
      run(state, state.contextChoice, () => selectContext(state));
    });
    identity.append(
      field('Paciente com vínculo na conversa', state.contextChoice),
      state.contextInfo,
      more,
      state.contextAction,
      state.contextTools,
    );
    if (state.review) contextReview(state, identity);
    return add(data);
  }

  function setupIntake(state, target, expanded) {
    const intake = state.workDialog ? section('Registrar uma solicitação') : node('details');
    if (state.workDialog) {
      intake.className = 'care-request-intake';
      intake.firstElementChild.tabIndex = -1;
    } else {
      intake.open = expanded;
      intake.append(node('summary', 'Novo pedido ou reserva pelo vínculo'));
    }
    const formIntro = node('div', '', { class: 'care-request-intake-intro' });
    if (state.workDialog) {
      formIntro.append(
        node('p', 'Informe o que a pessoa precisa. O pedido fica vinculado a esta conversa.'),
      );
      intake.append(formIntro);
    }
    const identityHome = node('div', '', { class: 'care-request-identity-home' });
    identityHome.append(state.identity);
    intake.append(identityHome);
    state.identityHome = identityHome;
    intake.append(node('p', 'Escolha um paciente com vínculo ou indique um motivo para revisão.'));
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
    return intake;
  }

  function open(settings) {
    const state = begin({
      sessionId: settings.sessionId,
      mobile: settings.mobile,
      contact: settings.contact,
      protocol: settings.protocol,
      requestId: settings.requestId,
      fromReview: settings.fromReview,
      workDialog: document.body.classList.contains('lm-chat') && !dock,
      onBooking: settings.onBooking,
      trigger: settings.trigger,
    });
    const path = '/api/conversations/' + encodeURIComponent(state.sessionId);
    state.requests = path + '/requests';
    state.contexts = path + '/patient-contexts';
    state.contextLabels = new Map();
    const controls = node('div', '', { class: 'lm-request-actions' });
    controls.append(button('Atualizar solicitações', () => open(state), state));
    const listView = node('div', '', { class: 'care-request-list-view' });
    const detailView = node('div', '', { hidden: '', class: 'care-request-detail-view' });
    const intakeView = state.workDialog
      ? node('div', '', { hidden: '', class: 'care-request-create-view' })
      : listView;
    listView.append(controls);
    content.append(listView, detailView);
    if (state.workDialog) content.append(intakeView);
    run(state, null, async () => {
      const list = await api(state, state.requests);
      state.supervision = !!state.fromReview || list.closed;
      context.append(
        node(
          'p',
          (state.workDialog ? '' : 'Conversa: ') +
            (state.contact || (list.closed ? 'Conversa encerrada' : 'Conversa em atendimento')),
        ),
      );
      if (state.protocol && state.protocol !== '-' && state.protocol !== '—')
        context.append(node('p', 'Protocolo: ' + state.protocol));
      if (!list.closed) {
        const data = await api(state, state.contexts);
        state.supervision ||= !!data.review;
        await setupIdentity(state, data);
      }

      const queue = section(state.workDialog ? 'Pedidos registrados' : 'Solicitações da conversa');
      queue.classList.add('care-request-queue');
      const queueHeading = queue.firstElementChild;
      queueHeading.tabIndex = -1;
      const intake = list.closed ? null : setupIntake(state, intakeView, !list.requests.length);
      if (state.workDialog) {
        if (intake) {
          const create = button(
            'Nova solicitação',
            () => {
              status.textContent = '';
              listView.hidden = true;
              intakeView.hidden = false;
              intake.firstElementChild.focus();
              content.scrollTop = 0;
            },
            state,
          );
          create.className = 'care-dialog-primary';
          controls.append(create);
          intakeView.prepend(
            button(
              'Voltar aos pedidos',
              () => {
                status.textContent = '';
                intakeView.hidden = true;
                listView.hidden = false;
                content.scrollTop = 0;
                create.focus();
              },
              state,
            ),
          );
        }
        listView.append(queue);
      } else if (intake) listView.append(queue);
      else listView.prepend(queue);
      if (state.fromReview)
        controls.append(
          button('Voltar às pendências', () => openReview(null, state.requestId), state),
        );
      if (!state.workDialog) listView.append(controls);

      const detail = section('Solicitação');
      detail.firstElementChild.tabIndex = -1;
      let lastRequest;
      const back = button(
        state.fromReview ? 'Voltar às pendências' : 'Voltar à lista',
        () => {
          if (state.fromReview) {
            openReview(null, state.requestId);
            return;
          }
          state.requestId = null;
          if (intake) {
            state.contextAction.replaceChildren();
            state.identityHome.append(state.identity);
          }
          detailView.hidden = true;
          listView.hidden = false;
          content.scrollTop = 0;
          status.textContent = '';
          const target = lastRequest?.isConnected ? lastRequest : queueHeading;
          target.focus();
        },
        state,
      );
      detailView.append(back, detail);
      async function showDetail(requestId, from) {
        lastRequest = from;
        state.requestId = requestId;
        listView.hidden = true;
        if (state.workDialog) intakeView.hidden = true;
        detailView.hidden = false;
        content.scrollTop = 0;
        await examine(state, requestId, detail, true);
      }

      await repeatedPage(
        queue,
        state,
        state.requests,
        async (item) => {
          const { request, patient } = await describeRequest(state, item);
          return queueItem(
            item,
            (control) => showDetail(item.id, control),
            state,
            request,
            patient,
          );
        },
        list,
        'Nenhuma solicitação registrada nesta conversa.',
      );
      if (state.requestId) await showDetail(state.requestId);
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

  // Only read the first open request on the returned page. Never infer a patient from a phone.
  async function preview(sessionId, signal) {
    const path = '/api/conversations/' + encodeURIComponent(sessionId);
    async function read(resource) {
      const response = await fetch(path + resource, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
      });
      if (!response.ok) throw Error('Consulta indisponível');
      return response.json();
    }
    const list = await read('/requests');
    const item = list.requests.find((row) => row.state === 'open');
    if (!item)
      return {
        text: list.after ? 'Confira os demais pedidos na lista.' : 'Nenhum pedido em aberto.',
      };
    const request = await read('/requests/' + encodeURIComponent(item.id));
    if (request.state !== 'open') return { text: 'O pedido mudou. Confira a lista.' };
    const patient =
      request.contextId && request.identityStatus === 'verified' && !list.closed
        ? await read('/patient-contexts/' + encodeURIComponent(request.contextId))
        : null;
    const name = patient?.status === 'verified' ? patientLabel(patient) : 'Paciente a conferir';
    return {
      id: item.id,
      text: [intents[request.intent] || 'Pedido em aberto', name, actions[request.nextAction]]
        .filter(Boolean)
        .join('\n'),
    };
  }

  window.LMStaffRequests = Object.freeze({
    preview,
    open,
    openReview,
    revoke,
    suspend,
    closeReview() {
      if (dock && dialog?.open) {
        dock = null;
        trigger = null;
        dialog.close();
      }
    },
  });
})();
