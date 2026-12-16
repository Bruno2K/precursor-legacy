(function () {
  'use strict';
  const get = (id) => document.getElementById(id);
  const base = '/api/inbox-journey';
  const requestedMode = new URLSearchParams(location.search).get('modo');
  const intents = {
    first_appointment: 'Agendar',
    follow_up: 'Retorno',
    reschedule: 'Remarcar',
    cancellation: 'Cancelar',
    question: 'Dúvidas',
    human_handoff: 'Falar com uma pessoa',
  };
  const reasons = {
    new_contact: 'Novo contato',
    routed: 'Enviado à recepção',
    human_requested: 'Pessoa solicitada',
    manual_review: 'Revisão humana',
    free_text: 'Texto livre para revisão',
    media: 'Mídia para revisão',
    human_hold: 'Em atendimento humano',
    human_active: 'Conversa humana ativa',
    human_takeover: 'Assumido pela equipe',
    reply_reference: 'Resposta com referência para revisão',
    reminder_reply: 'Resposta a lembrete',
    paused: 'Jornada pausada',
    off_hours: 'Fora do expediente',
    attempt_limit: 'Limite de tentativas',
    step_limit: 'Limite de etapas',
    timeout: 'Inatividade',
    stale_event: 'Evento fora de ordem',
    sector_unavailable: 'Setor indisponível',
    send_failed: 'Falha simulada',
    send_blocked: 'Envio bloqueado',
    shared_phone: 'Telefone compartilhado',
    configuration_unavailable: 'Jornada indisponível',
    manual: 'Alteração pela gestão',
  };
  const details = (key) => reasons[key] || intents[key] || 'Aguardando resposta';
  const reception = ['', 'Recepção geral'];
  const inspectorViews = [
    ['rules', 'flow-open-rules', 'flow-entry-rules', 'Regras de entrada'],
    ['intents', 'flow-open-intents', 'flow-intents', 'Intenções da jornada'],
    ['sectors', 'flow-open-sectors', 'flow-sectors', 'Setores da recepção'],
  ];
  let model,
    dirty = false,
    busy = false,
    manager = false,
    activePane = 'assignment',
    decision,
    editVersion = 0,
    controlsBound = false,
    selectedNode,
    inspectorMode,
    inspectorTrigger,
    canvas,
    simulation,
    draftConflict = false;

  function el(tag, value) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    return node;
  }
  function notice(message, error = false) {
    get('notice').textContent = message ? (error ? '⚠ ' : '✓ ') + message : '';
    get('notice').dataset.error = error;
    if (error) get('notice').focus();
  }
  async function api(route, input) {
    const response = await fetch(
      base + route,
      input === undefined
        ? undefined
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
          },
    );
    const data = await response.json();
    if (!response.ok)
      throw Object.assign(Error(data.message || 'Não foi possível concluir a operação.'), {
        status: response.status,
        nodeId: data.nodeId,
        currentRevision: data.currentRevision,
      });
    return data;
  }
  function run(operation) {
    return async (event) => {
      event?.preventDefault();
      if (busy) return;
      busy = true;
      const control = event?.submitter || event?.currentTarget;
      control?.setAttribute('aria-disabled', 'true');
      if (event) {
        get('notice').textContent = 'Aguarde…';
        get('notice').dataset.error = false;
      }
      try {
        await operation(event);
      } catch (error) {
        notice(error.message, true);
        if (error.nodeId && model.draft.nodes.some(({ id }) => id === error.nodeId)) {
          showPane('edit-pane', false);
          showNode(error.nodeId, true);
          const step = [...get('nodes').children].find(
            ({ dataset }) => dataset.nodeId === error.nodeId,
          );
          step.querySelector('summary').setAttribute('aria-describedby', 'notice');
        }
      } finally {
        busy = false;
        control?.removeAttribute('aria-disabled');
      }
    };
  }
  function select(node, choices, value) {
    node.replaceChildren(
      ...choices.map(([key, name]) => {
        const item = el('option', name);
        item.value = key;
        return item;
      }),
    );
    node.value = value ?? '';
    if (node.selectedIndex < 0) node.selectedIndex = 0;
    return node;
  }
  function field(name, control) {
    const label = el('label', name);
    label.append(control);
    return label;
  }
  function input(value, max, apply, tag = 'input') {
    const control = el(tag);
    if (tag === 'textarea') control.rows = 4;
    control.value = value;
    control.maxLength = max;
    control.addEventListener('input', () => apply(control.value));
    return control;
  }
  function button(name, action) {
    const control = el('button', name);
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }
  function group(title) {
    const control = el('fieldset');
    control.append(el('legend', title));
    return control;
  }
  function row(className, ...controls) {
    const control = el('div');
    control.className = className;
    control.append(...controls);
    return control;
  }
  function syncDraftState() {
    get('draft-state').textContent = draftConflict
      ? 'Outra aba salvou um rascunho. Sua edição permanece aberta.'
      : dirty
        ? 'Alterações ainda não salvas.'
        : model.hasDraft
          ? 'Rascunho salvo. Pronto para simular ou publicar.'
          : model.revision === 0
            ? 'Modelo inicial. Revise as etapas e salve para criar seu rascunho.'
            : 'Configuração carregada. Você pode editar, salvar ou simular.';
    get('save-draft').disabled = draftConflict;
    get('load-latest-draft').hidden = !draftConflict;
    get('publish').disabled = dirty || draftConflict || !model.hasDraft;
    get('publication-note').textContent = get('publish').disabled
      ? draftConflict
        ? 'Há um rascunho mais recente em outra aba.'
        : 'Salve o rascunho para habilitar a publicação.'
      : 'Publicar aplica o rascunho salvo às novas entradas.';
  }
  function notifyEdit() {
    model.draft.triage = true;
    dirty = true;
    editVersion++;
    syncDraftState();
  }
  function showPane(id, focus = true) {
    if (decision) closeDecision(false);
    activePane = id;
    get('main-content').dataset.journeyPane = id;
    for (const pane of document.querySelectorAll('[data-pane]')) pane.hidden = pane.id !== id;
    get('journey-draft-actions').hidden = id !== 'edit-pane';
    if (id === 'edit-pane') canvas?.prepare();
    if (id === 'test-pane') simulation.open();
    for (const control of get('journey-nav').querySelectorAll('button'))
      control.setAttribute('aria-pressed', String(control.dataset.target === id));
    if (focus) (id === 'edit-pane' ? get('flow-canvas') : get(id).querySelector('h2')).focus();
  }
  function reviewChange(trigger, label, explanation, action) {
    decision = { trigger, action };
    get('channel-decision-text').textContent = explanation;
    get('confirm-channel').textContent = label;
    get('channel-decision').showModal();
  }
  function closeDecision(restoreFocus = true) {
    if (!decision) return;
    const { trigger } = decision;
    decision = null;
    get('channel-decision').close();
    if (restoreFocus)
      (trigger.isConnected && !trigger.disabled ? trigger : get('channel-title')).focus();
  }
  function sectorChoices() {
    return [reception, ...model.savedSectors.map(({ name }) => [name, name])];
  }
  function showNode(id, focus = false) {
    const children = [...get('nodes').children];
    const match = children.find((node) => node.dataset.nodeId === id);
    if (!match) return;
    selectedNode = id;
    showInspector('node');
    for (const node of children) {
      node.hidden = node !== match;
      node.open = node === match;
    }
    canvas.select(id);
    if (focus) {
      canvas.reveal(id);
      get('flow-inspector').querySelector('.flow-inspector-content').scrollTop = 0;
      match.querySelector('summary').focus({ preventScroll: true });
    }
  }

  function showInspector(mode, restoreFocus = false) {
    const previous = inspectorMode;
    inspectorMode = mode;
    get('flow-inspector').hidden = !mode;
    for (const [key, buttonId, paneId] of inspectorViews) {
      get(buttonId).setAttribute('aria-expanded', String(key === mode));
      get(paneId).hidden = key !== mode;
    }
    get('flow-inspector-title').textContent =
      inspectorViews.find(([key]) => key === mode)?.[3] ?? 'Detalhes da etapa';
    get('nodes').hidden = mode !== 'node';
    if (mode !== 'node') canvas.select(undefined);
    if (restoreFocus) {
      if (previous === 'node') canvas.focus(selectedNode);
      else inspectorTrigger?.focus();
    }
  }

  function openInspector(mode, trigger) {
    inspectorTrigger = trigger;
    showInspector(mode);
    get('flow-inspector').querySelector('.flow-inspector-content').scrollTop = 0;
    get('flow-inspector-title').focus({ preventScroll: true });
  }

  function intentChoices() {
    return [
      ...Object.entries(intents),
      ...(model.customIntents || []).map(({ id, name }) => [id, name]),
    ];
  }

  function renderIntents() {
    get('intent-list').replaceChildren(...intentChoices().map(([, name]) => el('li', name)));
  }

  function renderCanvas() {
    canvas.render(model.draft, model.teams);
  }

  function renderDraft() {
    canvas ??= window.createJourneyCanvas(
      get('flow-canvas'),
      (id) => showNode(id, true),
      el,
      button,
    );
    const graph = model.draft;
    for (const key of ['greeting', 'unknown', 'attempts', 'steps', 'idleMinutes'])
      get(key).value = graph[key];
    const nodeChoices = () => graph.nodes.map(({ id, name }) => [id, name || 'Etapa sem nome']);
    select(
      get('start'),
      [
        ['', 'Selecione'],
        ...nodeChoices().filter(
          ([id]) => graph.nodes.find((node) => node.id === id).type === 'menu',
        ),
      ],
      graph.start,
    );
    get('nodes').replaceChildren(
      ...graph.nodes.map((node, index) => {
        const box = el('details');
        box.className = 'journey-step';
        box.dataset.nodeId = node.id;
        const stepLabel = () =>
          (node.type === 'menu' ? 'Pergunta: ' : 'Encaminhamento: ') +
          (node.name || 'Etapa sem nome');
        const caption = el('summary', stepLabel());
        caption.addEventListener('click', (event) => event.preventDefault());
        box.append(caption);
        const name = input(node.name, 50, (value) => {
          node.name = value;
          notifyEdit();
        });
        name.addEventListener('input', () => {
          caption.textContent = stepLabel();
          renderCanvas();
          for (const option of [get('start'), ...get('nodes').querySelectorAll('select')].flatMap(
            (field) => Array.from(field.options),
          )) {
            if (option.value === node.id) option.textContent = node.name || 'Etapa sem nome';
          }
        });
        box.append(field('Nome da etapa', name));
        if (node.type === 'route') {
          const intent = select(el('select'), intentChoices(), node.intent);
          const choices = [
            ['', model.draft.triage ? 'Contingência humana' : 'Recepção geral'],
            ...model.teams.map(({ id, name }) => ['team:' + id, name]),
          ];
          // Existing routes keep their previous sector until the Gestor chooses a replacement.
          if (node.sector) choices.push(['legacy:' + node.sector, node.sector + ' · setor legado']);
          if (node.teamId && !choices.some(([key]) => key === 'team:' + node.teamId))
            choices.push(['team:' + node.teamId, 'Equipe indisponível']);
          const sector = select(
            el('select'),
            choices,
            node.teamId ? 'team:' + node.teamId : node.sector ? 'legacy:' + node.sector : '',
          );
          intent.addEventListener('change', () => {
            node.intent = intent.value;
            notifyEdit();
          });
          sector.addEventListener('change', () => {
            const value = sector.value;
            node.sector = value.startsWith('legacy:') ? value.slice(7) : null;
            if (value.startsWith('team:')) node.teamId = value.slice(5);
            else delete node.teamId;
            notifyEdit();
            renderCanvas();
          });
          box.append(row('fields', field('Intenção', intent), field('Fila de destino', sector)));
        } else {
          box.append(
            field(
              'Pergunta ou mensagem',
              input(
                node.text,
                320,
                (value) => {
                  node.text = value;
                  notifyEdit();
                  renderCanvas();
                },
                'textarea',
              ),
            ),
          );
          node.options.forEach((option, position) => {
            const destination = select(
              el('select'),
              [['', 'Selecione'], ...nodeChoices()],
              option.to,
            );
            destination.addEventListener('change', () => {
              option.to = destination.value;
              notifyEdit();
              renderCanvas();
            });
            const item = group('Opção ' + (position + 1));
            item.className = 'flow-option-fields';
            const reorder = (direction) => {
              const next = position + direction;
              [node.options[position], node.options[next]] = [node.options[next], option];
              notifyEdit();
              renderDraft();
              get('nodes')
                .children[index].querySelectorAll('fieldset')
                [next].querySelector('input')
                .focus();
            };
            const move = row('actions');
            if (position > 0)
              move.append(button('Subir opção ' + (position + 1), () => reorder(-1)));
            if (position + 1 < node.options.length)
              move.append(button('Descer opção ' + (position + 1), () => reorder(1)));
            item.append(
              row(
                'fields',
                field(
                  'Texto da opção',
                  input(option.label, 50, (value) => {
                    option.label = value;
                    notifyEdit();
                    renderCanvas();
                  }),
                ),
                field(
                  'Respostas equivalentes, separadas por vírgula',
                  input(option.aliases.join(', '), 650, (value) => {
                    option.aliases = value
                      .split(',')
                      .map((part) => part.trim())
                      .filter(Boolean);
                    notifyEdit();
                  }),
                ),
                field('Próxima etapa', destination),
              ),
              move,
            );
            const remove = button('Remover opção ' + (position + 1), () => {
              node.options.splice(position, 1);
              notifyEdit();
              renderDraft();
              const step = get('nodes').children[index];
              const items = step.querySelectorAll('.flow-option-fields');
              (
                items[Math.min(position, items.length - 1)]?.querySelector('input') ??
                step.querySelector('.flow-add-option')
              ).focus();
            });
            remove.className = 'flow-remove';
            move.append(remove);
            box.append(item);
          });
          if (node.options.length < 9) {
            const add = button('Adicionar opção', () => {
              node.options.push({ label: '', aliases: [], to: '' });
              notifyEdit();
              renderDraft();
              get('nodes').children[index].querySelector('fieldset:last-of-type input').focus();
            });
            add.className = 'flow-add-option';
            box.append(add);
          }
        }
        const remove = button('Remover etapa', () => {
          graph.nodes.splice(index, 1);
          showInspector();
          notifyEdit();
          renderDraft();
          get('add-' + node.type).focus();
        });
        remove.className = 'flow-remove';
        box.append(remove);
        return box;
      }),
    );
    renderCanvas();
    if (inspectorMode === 'node' && graph.nodes.some(({ id }) => id === selectedNode))
      showNode(selectedNode);
    else showInspector(inspectorMode === 'node' ? undefined : inspectorMode);
    syncDraftState();
  }
  function renderSectors() {
    get('sectors').replaceChildren(
      ...model.sectors.map((sector, index) => {
        const box = group(sector.name || 'Novo setor');
        box.className = 'flow-sector-fields';
        const name = input(sector.name, 50, (value) => {
          sector.name = value;
          box.querySelector('legend').textContent = value.trim() || 'Novo setor';
        });
        box.append(field('Nome do setor', name));
        const members = group('Atendentes do setor');
        for (const operator of model.operators) {
          const control = el('input');
          control.type = 'checkbox';
          control.checked = sector.members.includes(operator.id);
          control.addEventListener('change', () => {
            sector.members = control.checked
              ? [...sector.members, operator.id]
              : sector.members.filter((id) => id !== operator.id);
          });
          const member = el('label');
          member.className = 'flow-sector-member';
          member.append(control, el('span', operator.name));
          members.append(member);
        }
        if (!model.operators.length) members.append(el('p', 'Nenhum atendente disponível.'));
        const remove = button('Remover setor', () => {
          model.sectors.splice(index, 1);
          renderSectors();
          const sectors = get('sectors').children;
          (
            sectors[Math.min(index, sectors.length - 1)]?.querySelector('input') ??
            get('add-sector')
          ).focus();
        });
        remove.className = 'flow-remove';
        box.append(members, remove);
        return box;
      }),
    );
    if (!model.sectors.length) {
      const empty = el('p', 'Nenhum setor cadastrado.');
      empty.className = 'flow-inspector-empty';
      get('sectors').append(empty);
    }
  }
  const publicationDate = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium',
  });
  const publicationImpact = () =>
    model.paused
      ? 'A jornada permanece pausada até que você a retome. Jornadas em curso mantêm a versão de origem.'
      : 'A publicação vale para novas entradas. Jornadas em curso mantêm a versão de origem.';

  function renderChannel() {
    get('pause').hidden = !model.publishedVersion;
    get('pause').textContent = model.paused ? 'Retomar para novas entradas' : 'Pausar jornada';
    get('version-empty').hidden = model.versions.length > 0;
    const history = get('version-history');
    history.replaceChildren(
      ...model.versions.map(({ version, publishedAt }) => {
        const current = version === model.publishedVersion;
        const item = el('li');
        item.className = 'flow-version';
        if (current) item.dataset.current = '';
        const status = el(
          'span',
          current ? (model.paused ? 'Atual · pausada' : 'Ativa') : 'Histórica',
        );
        status.className = 'flow-version-status';
        const date = publishedAt ? new Date(publishedAt) : null;
        const timestamp = el('p', 'Data de publicação indisponível');
        if (date && Number.isFinite(date.getTime())) {
          const time = el('time', publicationDate.format(date));
          time.dateTime = date.toISOString();
          timestamp.replaceChildren(document.createTextNode('Publicada em '), time);
        }
        item.append(
          row('flow-version-description', el('strong', 'Versão ' + version), status, timestamp),
        );
        if (!current) {
          const trigger = button('Reativar versão ' + version, () => {
            if (busy || decision) return;
            const revision = model.revision;
            reviewChange(
              trigger,
              'Confirmar reativação',
              'A versão ' +
                version +
                ' será copiada para uma nova publicação. O rascunho e o histórico serão preservados. ' +
                publicationImpact(),
              async () => {
                const { publishedVersion } = await change('restore', { version, revision });
                await reloadChannel();
                notice(
                  'Versão ' + publishedVersion + ' publicada a partir da versão ' + version + '.',
                );
              },
            );
          });
          item.append(trigger);
        }
        return item;
      }),
    );
    select(
      get('simulation-version'),
      [
        ['', 'Rascunho neste editor'],
        ...model.versions.map(({ version }) => [String(version), 'Versão ' + version]),
      ],
      get('simulation-version').value,
    );
  }
  function renderTable(target, headings, records, empty, stack = false) {
    if (!records.length) {
      const message = el('p', empty);
      message.className = 'journey-empty';
      target.replaceChildren(message);
      return;
    }
    const table = el('table');
    const head = table.createTHead();
    const header = head.insertRow();
    if (stack) {
      table.setAttribute('role', 'table');
      table.setAttribute('aria-labelledby', 'queue-title');
      head.setAttribute('role', 'rowgroup');
      header.setAttribute('role', 'row');
    }
    for (const title of headings) {
      const cell = el('th', title);
      cell.scope = 'col';
      if (stack) cell.setAttribute('role', 'columnheader');
      header.append(cell);
    }
    const body = table.createTBody();
    if (stack) body.setAttribute('role', 'rowgroup');
    for (const record of records) {
      const line = body.insertRow();
      if (stack) line.setAttribute('role', 'row');
      record.forEach((value, index) => {
        const cell = line.insertCell();
        if (stack) {
          const label = el('span', headings[index]);
          label.className = 'queue-cell-label';
          label.setAttribute('aria-hidden', 'true');
          cell.setAttribute('role', 'cell');
          cell.append(label);
        }
        cell.append(value ?? '');
      });
    }
    if (stack) {
      target.replaceChildren(table);
    } else {
      const scroll = row('table-scroll', table);
      scroll.tabIndex = 0;
      scroll.setAttribute('role', 'region');
      scroll.setAttribute('aria-labelledby', 'journey-metrics-title');
      target.replaceChildren(scroll);
    }
  }
  const correctionReasons = {
    wrong_destination: 'Destino inadequado',
    ambiguous_option: 'Opção ambígua',
    other_administrative: 'Outro motivo administrativo',
  };
  function teamCorrection(item) {
    if (item.coverage !== 'ready') return el('span', 'Aguardando cobertura');
    const choices = model.teams.filter(({ id }) => id !== item.teamId);
    const target = select(el('select'), [
      ['', 'Selecione'],
      ...choices.map(({ id, name }) => [id, name]),
    ]);
    const reason = select(el('select'), [['', 'Selecione'], ...Object.entries(correctionReasons)]);
    const group = el('details');
    group.append(
      el('summary', 'Corrigir destino'),
      el('p', 'Origem: ' + item.team),
      field('Novo destino', target),
      field('Motivo', reason),
    );
    let attempt;
    group.append(
      button(
        'Confirmar correção',
        run(async () => {
          if (!target.value || !reason.value) return notice('Selecione a equipe e o motivo.', true);
          if (!attempt || attempt.to !== target.value || attempt.reason !== reason.value)
            attempt = {
              id: item.id,
              from: item.teamId,
              to: target.value,
              reason: reason.value,
              operation: crypto.randomUUID(),
              revision: item.queueRevision,
            };
          await api('/queue/correct-team', attempt);
          await refresh();
          notice('Destino corrigido.');
          get('queue-title').focus();
        }),
      ),
    );
    return group;
  }

  let indicatorRequest = 0;
  async function loadIndicators() {
    const sequence = ++indicatorRequest;
    const form = get('indicator-filters');
    const panel = get('metrics');
    panel.replaceChildren(el('p', 'Carregando indicadores…'));
    try {
      const data = await api('/indicators?' + new URLSearchParams(new FormData(form)));
      if (sequence !== indicatorRequest) return;
      for (const { name, value } of form.elements) {
        if (name && !value && data.filters[name]) form.elements[name].value = data.filters[name];
      }
      const version = String(data.filters.version ?? '');
      select(
        form.elements.version,
        [['', 'Todas'], ...data.versions.map(({ version }) => [String(version), 'V' + version])],
        version,
      );
      select(
        form.elements.team,
        [['', 'Todas'], ...data.teams.map(({ id, name }) => [id, name])],
        data.filters.team,
      );
      const {
        entries,
        handoffs,
        fallbacks,
        corrections,
        taken,
        waiting,
        unmeasured,
        averageSeconds,
      } = data.totals;
      panel.replaceChildren();
      if (!entries) {
        panel.append(
          el(
            'p',
            data.filters.mode === 'preview'
              ? 'As simulações do editor não geram entradas operacionais.'
              : 'Nenhuma entrada corresponde aos filtros.',
          ),
        );
        return;
      }
      const percent = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(
        (fallbacks / entries) * 100,
      );
      const seconds = averageSeconds === null ? 'sem medição' : Math.round(averageSeconds) + ' s';
      const totals = el('ul');
      totals.append(
        ...[
          'Entradas: ' + entries,
          'Repasses: ' + handoffs,
          'Fallback: ' + fallbacks + '/' + entries + ' (' + percent + '%)',
          'Correções: ' + corrections,
          'Tempo médio até a tomada: ' + seconds + ' · ' + taken + ' tomadas válidas',
          'Sem tomada: ' + waiting,
          ...(unmeasured ? ['Tomadas antigas sem medição: ' + unmeasured] : []),
        ].map((line) => el('li', line)),
      );
      panel.append(totals);
      const teamNames = new Map(data.teams.map(({ id, name }) => [id, name]));
      const audit = el('div');
      panel.append(el('h3', 'Correções confirmadas'), audit);
      renderTable(
        audit,
        ['Protocolo', 'Versão', 'Origem', 'Destino', 'Motivo', 'Autor', 'Hora'],
        data.audit.map((event) => [
          event.protocol,
          'V' + event.version,
          teamNames.get(event.fromTeam),
          teamNames.get(event.toTeam),
          correctionReasons[event.reason],
          event.actorName ?? event.actor,
          new Date(event.at).toLocaleString('pt-BR'),
        ]),
        'Nenhuma correção neste recorte.',
      );
    } catch {
      if (sequence !== indicatorRequest) return;
      panel.replaceChildren(
        el('p', 'Não foi possível carregar os indicadores.'),
        button('Tentar novamente', loadIndicators),
      );
    }
  }

  async function refresh() {
    const assigned = await api('/assigned');
    get('assignment').hidden = manager && activePane !== 'assignment';
    const assignment = get('assigned');
    if (!assigned.length) {
      const message = el('p', 'Nenhum atendimento encaminhado está atribuído a você.');
      message.className = 'journey-empty';
      assignment.replaceChildren(message);
    } else {
      const list = el('ul');
      list.className = 'journey-assignments';
      for (const item of assigned) {
        const card = el('li');
        const protocol = el('h3', item.protocol);
        const link = el('a', 'Abrir conversa');
        link.className = 'journey-resume';
        link.setAttribute('aria-label', 'Abrir conversa ' + item.protocol);
        link.href = '/atendente/chat.html#' + new URLSearchParams({ focusSession: item.id });
        const review = el('details');
        review.append(
          el('summary', 'Liberar próximas entradas'),
          el(
            'p',
            'A conversa atribuída continua com a equipe. Libere as próximas entradas quando terminar.',
          ),
          button(
            'Confirmar liberação',
            run(async () => {
              await api('/assigned/' + encodeURIComponent(item.id) + '/release', {});
              await refresh();
              notice('Próximas entradas liberadas.');
              get('assigned-title').focus();
            }),
          ),
        );
        card.append(
          protocol,
          el(
            'p',
            [
              item.option || item.intentLabel || intents[item.intent],
              details(item.reason),
              item.team || item.sector || 'Recepção geral',
            ]
              .filter(Boolean)
              .join(' · '),
          ),
          link,
          review,
        );
        list.append(card);
      }
      assignment.replaceChildren(list);
    }
    if (!manager || activePane !== 'queue-pane') return;
    const queue = await api('/queue');
    renderTable(
      get('queue'),
      ['Protocolo', 'Intenção', 'Motivo', 'Fila'],
      queue.map((item) => {
        if (item.coverage)
          return [
            item.protocol,
            item.option || item.intentLabel || intents[item.intent],
            details(item.reason),
            row(
              'queue-routing',
              el('span', item.team ?? 'Aguardando cobertura'),
              teamCorrection(item),
            ),
          ];
        const sector = select(el('select'), sectorChoices(), item.sector);
        sector.setAttribute('aria-label', 'Fila do protocolo ' + item.protocol);
        const correct = button(
          item.state === 'automation' ? 'Encaminhar para equipe' : 'Corrigir fila',
          run(async () => {
            await api('/queue/correct', {
              id: item.id,
              sector: sector.value || null,
              expectedSector: item.sector,
              expectedState: item.state,
            });
            await refresh();
            notice('Fila atualizada.');
            const next = [...get('queue').querySelectorAll('button')].find(
              (control) => control.dataset.queueId === String(item.id),
            );
            (next || get('queue-title')).focus();
          }),
        );
        correct.dataset.queueId = item.id;
        correct.setAttribute('aria-label', correct.textContent + ' · ' + item.protocol);
        return [
          item.protocol,
          item.intentLabel || intents[item.intent] || 'Triagem',
          details(item.reason),
          row(
            'queue-routing',
            el('span', 'Fila atual: ' + (item.sector || 'Recepção geral')),
            row('queue-controls', sector, correct),
          ),
        ];
      }),
      'Nenhuma entrada da jornada está na fila.',
      true,
    );
    await loadIndicators();
  }

  async function reviewConflict(error) {
    closeDecision(false);
    try {
      const latest = await api('');
      draftConflict =
        JSON.stringify(model.savedDraft) !== JSON.stringify(latest.hasDraft ? latest.draft : null);
      Object.assign(model, {
        revision: latest.revision,
        publishedVersion: latest.publishedVersion,
        versions: latest.versions,
        paused: latest.paused,
        teams: latest.teams,
        customIntents: latest.customIntents,
      });
      renderChannel();
      renderIntents();
      syncDraftState();
      error.message = draftConflict
        ? 'Outra aba salvou um rascunho. A sua edição foi preservada. Carregue o rascunho salvo no Editor para continuar editando.'
        : 'A jornada mudou em outra aba. A versão atual foi atualizada na tela. Revise antes de confirmar novamente.';
    } catch {
      error.message = 'Não foi possível carregar a configuração atual. Sua edição foi preservada.';
    }
  }

  async function loadLatestDraft() {
    if (
      dirty &&
      !window.confirm('Carregar o rascunho do servidor e descartar as alterações locais?')
    ) {
      notice('');
      return;
    }
    const latest = await api('');
    Object.assign(model, {
      revision: latest.revision,
      draft: latest.draft,
      hasDraft: latest.hasDraft,
      publishedVersion: latest.publishedVersion,
      versions: latest.versions,
      paused: latest.paused,
      teams: latest.teams,
      customIntents: latest.customIntents,
      savedDraft: latest.hasDraft ? structuredClone(latest.draft) : null,
    });
    draftConflict = false;
    dirty = false;
    editVersion++;
    renderIntents();
    renderChannel();
    renderDraft();
    get('flow-canvas').focus({ preventScroll: true });
    notice('Rascunho do servidor carregado.');
  }

  async function change(route, input) {
    try {
      const next = await api('/' + route, { revision: model.revision, ...input });
      Object.assign(model, next);
      return next;
    } catch (error) {
      if (error.currentRevision !== undefined) await reviewConflict(error);
      throw error;
    }
  }
  async function reloadChannel() {
    const { publishedVersion, versions, paused } = await api('');
    Object.assign(model, { publishedVersion, versions, paused });
    renderChannel();
    syncDraftState();
  }
  function bind() {
    for (const [mode, id] of inspectorViews) {
      const trigger = get(id);
      trigger.addEventListener('click', () => openInspector(mode, trigger));
    }
    get('flow-close-inspector').addEventListener('click', () => showInspector(undefined, true));
    get('flow-inspector').addEventListener('keydown', (event) => {
      if (event.key === 'Escape') showInspector(undefined, true);
    });
    const name = get('intent-name');
    const registerIntent = run(async () => {
      const value = name.value.trim();
      if (!value) throw Error('Informe o nome da intenção.');
      await change('intents', { name: value });
      if (name.value.trim() === value) name.value = '';
      renderIntents();
      renderDraft();
      get('intent-status').textContent = 'Intenção cadastrada: ' + value;
      notice('');
    });
    get('add-intent').addEventListener('click', registerIntent);
    name.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) void registerIntent(event);
    });
    name.addEventListener('input', () => {
      get('intent-status').textContent = '';
    });
    for (const key of ['greeting', 'unknown', 'start', 'attempts', 'steps', 'idleMinutes'])
      get(key).addEventListener('input', () => {
        model.draft[key] = get(key).type === 'number' ? get(key).valueAsNumber : get(key).value;
        notifyEdit();
        if (key === 'start') renderCanvas();
      });
    for (const type of ['menu', 'route'])
      get('add-' + type).addEventListener('click', () => {
        if (model.draft.nodes.length >= 24) return notice('O limite é de 24 etapas.', true);
        const id = crypto.randomUUID();
        selectedNode = id;
        showInspector('node');
        model.draft.nodes.push({
          id,
          name: '',
          type,
          ...(type === 'menu'
            ? { text: '', options: [] }
            : { intent: 'human_handoff', sector: null }),
        });
        notifyEdit();
        renderDraft();
        canvas.reveal(id);
        get('nodes').lastElementChild.querySelector('input').focus();
      });
    get('add-sector').addEventListener('click', () => {
      if (model.sectors.length >= 12) return notice('O limite é de 12 setores.', true);
      model.sectors.push({ name: '', members: [] });
      renderSectors();
      get('sectors').lastElementChild.querySelector('input').focus();
    });
    get('draft').addEventListener(
      'invalid',
      (event) => {
        if (get('flow-entry-rules').contains(event.target))
          openInspector('rules', get('flow-open-rules'));
        const disclosure = event.target.closest('details');
        if (disclosure) disclosure.open = true;
      },
      true,
    );
    get('draft').addEventListener(
      'submit',
      run(async () => {
        if (draftConflict) throw Error('Carregue primeiro o rascunho salvo pela outra aba.');
        const submitted = editVersion;
        await change('draft', { draft: model.draft });
        dirty = submitted !== editVersion;
        model.hasDraft = true;
        syncDraftState();
        notice('Rascunho salvo.');
      }),
    );
    get('save-sectors').addEventListener(
      'click',
      run(async () => {
        await change('sectors', { sectors: model.sectors });
        model.savedSectors = structuredClone(model.sectors);
        renderDraft();
        await refresh();
        notice('Setores salvos.');
      }),
    );
    for (const control of document.querySelectorAll('[data-target]'))
      control.addEventListener('click', () => {
        if (!busy) showPane(control.dataset.target);
      });
    get('indicator-filters').addEventListener('submit', (event) => {
      event.preventDefault();
      void loadIndicators();
    });
    get('load-latest-draft').addEventListener('click', run(loadLatestDraft));
    get('cancel-channel').addEventListener('click', () => closeDecision());
    get('channel-decision').addEventListener('cancel', (event) => {
      event.preventDefault();
      if (!busy) closeDecision();
    });
    get('confirm-channel').addEventListener(
      'click',
      run(async () => {
        const current = decision;
        if (!current) return;
        try {
          await current.action();
        } finally {
          if (decision === current) closeDecision();
        }
      }),
    );
    get('publish').addEventListener(
      'click',
      run(async (event) => {
        const trigger = event.currentTarget;
        const revision = model.revision;
        try {
          await api('/preflight', { revision, draft: model.savedDraft });
        } catch (error) {
          if (error.status === 409) await reviewConflict(error);
          throw error;
        }
        reviewChange(
          trigger,
          'Confirmar publicação',
          'O rascunho salvo será publicado como uma nova versão. ' + publicationImpact(),
          async () => {
            const { publishedVersion } = await change('publish', { revision });
            await reloadChannel();
            notice('Versão ' + publishedVersion + ' publicada.');
          },
        );
      }),
    );
    get('pause').addEventListener('click', (event) => {
      const paused = !model.paused;
      const revision = model.revision;
      reviewChange(
        event.currentTarget,
        paused ? 'Confirmar pausa' : 'Confirmar retomada',
        paused
          ? 'Pausar e encaminhar à equipe as entradas abertas?'
          : 'Retomar a jornada para novas entradas?',
        async () => {
          await change('pause', { paused, revision });
          renderChannel();
          await refresh();
          notice(
            paused
              ? 'Jornada pausada. As entradas abertas foram encaminhadas.'
              : 'Jornada retomada para novas entradas.',
          );
        },
      );
    });
    get('refresh').addEventListener(
      'click',
      run(async () => {
        await refresh();
        notice('Fila e indicadores atualizados.');
      }),
    );
    simulation = window.createJourneySimulation({
      get,
      el,
      button,
      api,
      draft: () => model.draft,
      editVersion: () => editVersion,
      describe: (result) =>
        [
          details(result.reason),
          result.intentLabel || intents[result.intent],
          result.queue,
          result.reason === 'timeout' ? result.idleMinutes + ' min' : null,
        ]
          .filter(Boolean)
          .join(' · '),
    });
  }
  async function initialize() {
    const response = await fetch('/auth/me', { cache: 'no-store' });
    if (response.status === 401) {
      location.assign('/');
      return;
    }
    if (!response.ok) throw Error('Não foi possível verificar seu acesso à jornada.');
    const account = await response.json();
    const supervisor = [1, 2].includes(Number(account.perfil));
    manager = Number(account.perfil) === 1;
    const role = supervisor ? 'supervisor' : 'operator';
    window.LMHeader.mount(document.querySelector('[data-journey-header]'), {
      role,
      account,
      heading: false,
      title: 'Jornada',
      loginPath: supervisor ? '/supervisor/' : '/atendente/',
    });
    window.LMSidebar.mount(document.querySelector('[data-lm-sidebar]'), role, {
      manager: supervisor,
      journeyManager: manager,
    });
    if (manager) {
      model = await api('');
      model.savedSectors = structuredClone(model.sectors);
      model.savedDraft = model.hasDraft ? structuredClone(model.draft) : null;
      if (!model.hasDraft && !model.publishedVersion)
        Object.assign(model.draft, { triage: true, attempts: 2 });
      renderChannel();
      renderSectors();
      renderIntents();
      renderDraft();
      get('management').hidden = false;
      get('journey-editor-bar').hidden = requestedMode !== 'edicao';
      if (requestedMode === 'edicao') get('main-content').dataset.journeyEditor = '';
      const initial =
        requestedMode === 'edicao'
          ? 'edit-pane'
          : requestedMode === 'fila'
            ? 'queue-pane'
            : 'assignment';
      get('journey-title').textContent =
        initial === 'edit-pane'
          ? 'Fluxo de entrada'
          : initial === 'queue-pane'
            ? 'Entradas da jornada'
            : 'Repasses da jornada';
      showPane(initial, false);
      if (!controlsBound) {
        bind();
        controlsBound = true;
      }
    }
    await refresh();
  }
  async function load(retrying = false) {
    const retry = get('journey-retry');
    retry.hidden = true;
    notice('Carregando jornada…');
    if (retrying) get('notice').focus();
    try {
      await initialize();
      if (retrying && document.activeElement === get('notice'))
        (activePane === 'edit-pane'
          ? get('flow-canvas')
          : get(activePane).querySelector('h2')
        ).focus();
      notice('');
    } catch (error) {
      notice(error.message || 'Não foi possível carregar a jornada.', true);
      retry.hidden = false;
    }
  }
  get('journey-retry').addEventListener('click', () => load(true));
  load();
})();
