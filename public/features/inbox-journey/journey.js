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
  const events = {
    entered: 'Entrada',
    completed: 'Conclusão',
    abandoned: 'Abandono',
    handoff: 'Repasse',
    fallback: 'Recepção geral',
    route_corrected: 'Correção de rota',
    out_of_order: 'Fora de ordem',
  };
  const details = (key) => reasons[key] || intents[key] || 'Aguardando resposta';
  const mode = (key) => (key === 'simulated' ? 'Simulado' : 'Envio bloqueado');
  const reception = ['', 'Recepção geral'];
  let model,
    dirty = false,
    busy = false,
    manager = false,
    activePane = 'assignment',
    decision,
    editVersion = 0,
    controlsBound = false,
    selectedNode;
  const openSteps = new Set();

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
    if (!response.ok) throw Error(data.message || 'Não foi possível concluir a operação.');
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
  function input(value, max, apply) {
    const control = el('input');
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
    get('draft-state').textContent = dirty
      ? 'Alterações ainda não salvas.'
      : model.hasDraft
        ? 'Rascunho salvo. Pronto para simular ou publicar.'
        : model.revision === 0
          ? 'Modelo inicial. Revise as etapas e salve para criar seu rascunho.'
          : 'Configuração carregada. Você pode editar, salvar ou simular.';
    get('publish').disabled = dirty || model.revision === 0;
    get('publication-note').textContent = get('publish').disabled
      ? 'Salve o rascunho para habilitar a publicação.'
      : 'Publicar aplica o rascunho salvo às novas entradas.';
  }
  function notifyEdit() {
    dirty = true;
    editVersion++;
    syncDraftState();
  }
  function showPane(id, focus = true) {
    if (decision) {
      get('channel-decision').hidden = true;
      decision = null;
    }
    activePane = id;
    if (id === 'test-pane') renderSimulationOptions();
    for (const pane of document.querySelectorAll('[data-pane]')) pane.hidden = pane.id !== id;
    const area = requestedMode === 'edicao' ? 'edit-pane' : id;
    for (const link of get('journey-other-work').querySelectorAll('a')) {
      if (link.dataset.paneLink === area) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    for (const control of get('journey-nav').querySelectorAll('button'))
      control.setAttribute('aria-pressed', String(control.dataset.target === id));
    if (focus) get(id).querySelector('h2').focus();
  }
  function renderSimulationOptions() {
    get('simulation-source').textContent = dirty
      ? 'Você está testando as alterações abertas no editor.'
      : model.hasDraft
        ? 'Você está testando o rascunho salvo.'
        : model.revision === 0
          ? 'Você está testando o modelo inicial.'
          : 'Você está testando a configuração carregada.';
    const start = model.draft.nodes.find((node) => node.id === model.draft.start);
    const answers = get('simulate').elements.answers;
    get('simulation-options').replaceChildren(
      ...(start?.options || []).map((option, index) =>
        button(index + 1 + '. ' + option.label, () => {
          answers.value += (answers.value.trim() ? '\n' : '') + (index + 1);
          answers.focus();
        }),
      ),
    );
  }
  function reviewChange(trigger, label, explanation, action) {
    decision = { trigger, action };
    get('channel-decision-text').textContent = explanation;
    get('confirm-channel').textContent = label;
    get('channel-decision').hidden = false;
    get('channel-decision-text').focus();
  }
  function closeDecision() {
    get('channel-decision').hidden = true;
    const trigger = decision.trigger;
    decision = null;
    (trigger.disabled ? get('channel-title') : trigger).focus();
  }
  function sectorChoices() {
    return [reception, ...model.savedSectors.map(({ name }) => [name, name])];
  }
  function showNode(id, focus = false) {
    const children = [...get('nodes').children];
    const match = children.find((node) => node.dataset.nodeId === id);
    if (!match) return;
    selectedNode = id;
    for (const node of children) {
      node.hidden = node !== match;
      node.open = node === match;
    }
    for (const control of get('flow-outline').querySelectorAll('button')) {
      const current = control.dataset.nodeId === id;
      if (current) control.setAttribute('aria-current', 'step');
      else control.removeAttribute('aria-current');
    }
    if (focus) match.querySelector('summary').focus();
  }

  function renderDraft() {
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
        box.open = openSteps.has(node.id);
        box.addEventListener('toggle', () => {
          if (box.open) openSteps.add(node.id);
          else openSteps.delete(node.id);
        });
        const stepLabel = () =>
          (node.type === 'menu' ? 'Pergunta: ' : 'Encaminhamento: ') +
          (node.name || 'Etapa sem nome');
        const caption = el('summary', stepLabel());
        box.append(caption);
        const name = input(node.name, 50, (value) => {
          node.name = value;
          notifyEdit();
        });
        name.addEventListener('input', () => {
          caption.textContent = stepLabel();
          const outlineLabel = get('flow-outline').children[index]?.firstElementChild;
          if (outlineLabel) outlineLabel.textContent = stepLabel();
          for (const option of [get('start'), ...get('nodes').querySelectorAll('select')].flatMap(
            (field) => Array.from(field.options),
          )) {
            if (option.value === node.id) option.textContent = node.name || 'Etapa sem nome';
          }
        });
        box.append(field('Nome da etapa', name));
        if (node.type === 'route') {
          const intent = select(el('select'), Object.entries(intents), node.intent);
          const choices = sectorChoices();
          if (node.sector && !choices.some(([key]) => key === node.sector))
            choices.push([node.sector, node.sector + ' · indisponível']);
          const sector = select(el('select'), choices, node.sector);
          intent.addEventListener('change', () => {
            node.intent = intent.value;
            notifyEdit();
          });
          sector.addEventListener('change', () => {
            node.sector = sector.value || null;
            notifyEdit();
          });
          box.append(row('fields', field('Intenção', intent), field('Fila de destino', sector)));
        } else {
          box.append(
            field(
              'Pergunta ou mensagem',
              input(node.text, 320, (value) => {
                node.text = value;
                notifyEdit();
              }),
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
            });
            const item = group('Opção ' + (position + 1));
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
                  }),
                ),
                field(
                  'Sinônimos separados por vírgula',
                  input(option.aliases.join(', '), 650, (value) => {
                    option.aliases = value
                      .split(',')
                      .map((part) => part.trim())
                      .filter(Boolean);
                    notifyEdit();
                  }),
                ),
                field('Próxima etapa', destination),
                button('Remover opção', () => {
                  node.options.splice(position, 1);
                  notifyEdit();
                  renderDraft();
                  get('nodes').children[index].querySelector('summary').focus();
                }),
              ),
              move,
            );
            box.append(item);
          });
          if (node.options.length < 9)
            box.append(
              button('Adicionar opção', () => {
                node.options.push({ label: '', aliases: [], to: '' });
                notifyEdit();
                renderDraft();
                get('nodes').children[index].querySelector('fieldset:last-of-type input').focus();
              }),
            );
        }
        box.append(
          button('Remover etapa', () => {
            graph.nodes.splice(index, 1);
            openSteps.delete(node.id);
            notifyEdit();
            renderDraft();
            get('add-' + node.type).focus();
          }),
        );
        return box;
      }),
    );
    const outline = get('flow-outline');
    outline.replaceChildren();
    for (const step of get('nodes').children) {
      const item = el('li');
      const control = button(step.querySelector('summary').textContent, () =>
        showNode(step.dataset.nodeId, true),
      );
      control.dataset.nodeId = step.dataset.nodeId;
      item.append(control);
      outline.append(item);
    }
    const preferred = graph.nodes.some(({ id }) => id === selectedNode)
      ? selectedNode
      : graph.start;
    showNode(graph.nodes.some(({ id }) => id === preferred) ? preferred : graph.nodes[0]?.id);
    syncDraftState();
  }
  function renderSectors() {
    get('sectors').replaceChildren(
      ...model.sectors.map((sector, index) => {
        const box = group(sector.name || 'Setor sem nome');
        box.append(
          field(
            'Nome do setor',
            input(sector.name, 50, (value) => {
              sector.name = value;
            }),
          ),
        );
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
          members.append(row('actions', control, el('span', operator.name)));
          control.setAttribute('aria-label', operator.name);
        }
        box.append(
          members,
          button('Remover setor', () => {
            model.sectors.splice(index, 1);
            renderSectors();
          }),
        );
        return box;
      }),
    );
  }
  function renderChannel() {
    get('channel-state').textContent = !model.publishedVersion
      ? 'Sem versão publicada'
      : (model.paused ? 'Jornada pausada' : 'Jornada ativa') +
        ' · versão ' +
        model.publishedVersion;
    get('channel-context').textContent = model.channel + ' · ' + mode(model.mode);
    get('pause').hidden = !model.publishedVersion;
    get('pause').textContent = model.paused ? 'Retomar para novas entradas' : 'Pausar jornada';
    get('previous-versions').hidden = !model.versions.length;
    select(
      get('versions'),
      [['', 'Selecione'], ...model.versions.map(({ version }) => [version, 'Versão ' + version])],
      get('versions').value,
    );
    get('restore').disabled = !get('versions').value;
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
            [intents[item.intent], details(item.reason), item.sector || 'Recepção geral']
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
    const [queue, metrics] = await Promise.all([api('/queue'), api('/metrics')]);
    renderTable(
      get('queue'),
      ['Protocolo', 'Intenção', 'Motivo', 'Fila'],
      queue.map((item) => {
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
          intents[item.intent] || 'Triagem',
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
    renderTable(
      get('metrics'),
      ['Data', 'Versão', 'Modo', 'Evento', 'Motivo', 'Total'],
      metrics.map((item) => [
        item.day,
        String(item.version),
        mode(item.mode),
        events[item.event],
        details(item.reason),
        String(item.total),
      ]),
      'Ainda não há eventos para este canal.',
    );
  }
  async function change(route, input) {
    const next = await api('/' + route, { revision: model.revision, ...input });
    Object.assign(model, next);
  }
  async function reloadChannel() {
    const { publishedVersion, versions, paused } = await api('');
    Object.assign(model, { publishedVersion, versions, paused });
    renderChannel();
  }
  function bind() {
    for (const key of ['greeting', 'unknown', 'start', 'attempts', 'steps', 'idleMinutes'])
      get(key).addEventListener('input', () => {
        model.draft[key] = get(key).type === 'number' ? get(key).valueAsNumber : get(key).value;
        notifyEdit();
      });
    for (const type of ['menu', 'route'])
      get('add-' + type).addEventListener('click', () => {
        if (model.draft.nodes.length >= 24) return notice('O limite é de 24 etapas.', true);
        const id = crypto.randomUUID();
        openSteps.add(id);
        selectedNode = id;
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
        const disclosure = event.target.closest('details');
        if (disclosure) disclosure.open = true;
      },
      true,
    );
    get('draft').addEventListener(
      'submit',
      run(async () => {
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
    get('versions').addEventListener('change', () => {
      get('restore').disabled = !get('versions').value;
    });
    get('cancel-channel').addEventListener('click', closeDecision);
    get('confirm-channel').addEventListener(
      'click',
      run(async () => {
        await decision.action();
        closeDecision();
      }),
    );
    get('publish').addEventListener('click', (event) =>
      reviewChange(
        event.currentTarget,
        'Confirmar publicação',
        'Publicar o rascunho salvo para novas entradas no canal?',
        async () => {
          await change('publish', {});
          await reloadChannel();
          notice('Versão ' + model.publishedVersion + ' publicada para novas entradas.');
        },
      ),
    );
    get('restore').addEventListener('click', (event) => {
      const version = Number(get('versions').value);
      reviewChange(
        event.currentTarget,
        'Confirmar restauração',
        'Restaurar a versão ' + version + ' para novas entradas?',
        async () => {
          await change('restore', { version });
          renderChannel();
          notice('Versão ' + model.publishedVersion + ' restaurada para novas entradas.');
        },
      );
    });
    get('pause').addEventListener('click', (event) => {
      const paused = !model.paused;
      reviewChange(
        event.currentTarget,
        paused ? 'Confirmar pausa' : 'Confirmar retomada',
        paused
          ? 'Pausar e encaminhar à equipe as entradas abertas?'
          : 'Retomar a jornada para novas entradas?',
        async () => {
          await change('pause', { paused });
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
    get('simulate').addEventListener(
      'submit',
      run(async (event) => {
        const fields = new FormData(event.currentTarget);
        const result = await api('/simulate', {
          draft: model.draft,
          scenario: fields.get('scenario'),
          answers: fields
            .get('answers')
            .split('\n')
            .map((value) => value.trim())
            .filter(Boolean),
        });
        const transcript = el('ol');
        transcript.append(...result.transcript.map((message) => el('li', message)));
        get('simulation').replaceChildren(
          el('h3', 'Resultado do teste'),
          transcript,
          el(
            'p',
            result.status === 'waiting'
              ? 'Aguardando seleção administrativa.'
              : [
                  details(result.reason),
                  intents[result.intent],
                  result.queue,
                  'Identidade exige revisão humana',
                ]
                  .filter(Boolean)
                  .join(' · '),
          ),
        );
        notice('Simulação concluída sem envio.');
        const heading = get('simulation').querySelector('h3');
        heading.tabIndex = -1;
        heading.focus();
      }),
    );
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
    });
    const origin = window.LMSidebar.journeyReturn(supervisor);
    get('journey-back').href = origin.href;
    get('journey-back').textContent = '← Voltar: ' + origin.label;
    for (const link of get('journey-other-work').querySelectorAll('a')) {
      const target = new URL(link.href);
      target.searchParams.set('voltar', origin.href);
      link.href = target.pathname + target.search;
    }
    if (manager) {
      model = await api('');
      model.savedSectors = structuredClone(model.sectors);
      openSteps.add(model.draft.start);
      renderChannel();
      renderSectors();
      renderDraft();
      get('management').hidden = false;
      get('journey-other-work').hidden = false;
      get('journey-nav').hidden = requestedMode !== 'edicao';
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
        get(activePane).querySelector('h2').focus();
      notice('');
    } catch (error) {
      notice(error.message || 'Não foi possível carregar a jornada.', true);
      retry.hidden = false;
    }
  }
  get('journey-retry').addEventListener('click', () => load(true));
  load();
})();
