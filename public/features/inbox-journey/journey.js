(function () {
  'use strict';
  const get = (id) => document.getElementById(id);
  const base = '/api/inbox-journey';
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
    manager = false;

  function el(tag, value) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    return node;
  }
  function notice(message, error = false) {
    get('notice').textContent = message;
    get('notice').dataset.error = error;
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
      document.querySelector('main').setAttribute('aria-busy', 'true');
      try {
        await operation(event);
      } catch (error) {
        notice(error.message, true);
      } finally {
        busy = false;
        document.querySelector('main').removeAttribute('aria-busy');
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
  function notifyEdit() {
    dirty = true;
    get('publish').disabled = true;
  }
  function sectorChoices() {
    return [reception, ...model.savedSectors.map(({ name }) => [name, name])];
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
        const box = group(node.name || 'Etapa sem nome');
        const name = input(node.name, 50, (value) => {
          node.name = value;
          notifyEdit();
        });
        name.addEventListener('input', () => {
          const caption = node.name || 'Etapa sem nome';
          box.querySelector('legend').textContent = caption;
          for (const option of [get('start'), ...get('nodes').querySelectorAll('select')].flatMap(
            (field) => Array.from(field.options),
          )) {
            if (option.value === node.id) option.textContent = caption;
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
                }),
              ),
            );
            box.append(item);
          });
          if (node.options.length < 9)
            box.append(
              button('Adicionar opção', () => {
                node.options.push({ label: '', aliases: [], to: '' });
                notifyEdit();
                renderDraft();
              }),
            );
        }
        box.append(
          button('Remover etapa', () => {
            graph.nodes.splice(index, 1);
            notifyEdit();
            renderDraft();
          }),
        );
        return box;
      }),
    );
    get('publish').disabled = dirty;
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
    get('channel-state').textContent = [
      model.channel,
      mode(model.mode),
      model.publishedVersion ? 'Versão ' + model.publishedVersion : 'Sem versão publicada',
      model.paused ? 'Pausada' : '',
      'Opções em texto',
    ]
      .filter(Boolean)
      .join(' · ');
    get('pause').textContent = model.paused ? 'Retomar para novas entradas' : 'Pausar jornada';
    select(
      get('versions'),
      [['', 'Selecione'], ...model.versions.map(({ version }) => [version, 'Versão ' + version])],
      '',
    );
  }
  function renderTable(target, headings, records, empty) {
    if (!records.length) {
      target.replaceChildren(el('p', empty));
      return;
    }
    const table = el('table');
    const header = table.createTHead().insertRow();
    for (const title of headings) {
      const cell = el('th', title);
      cell.scope = 'col';
      header.append(cell);
    }
    const body = table.createTBody();
    for (const record of records) {
      const line = body.insertRow();
      for (const value of record) line.insertCell().append(value ?? '');
    }
    target.replaceChildren(row('table-scroll', table));
  }
  async function refresh() {
    const assigned = await api('/assigned');
    get('assignment').hidden = false;
    renderTable(
      get('assigned'),
      ['Protocolo', 'Intenção', 'Motivo', 'Liberação'],
      assigned.map((item) => [
        item.protocol,
        intents[item.intent],
        details(item.reason),
        button(
          'Liberar próximas entradas',
          run(async () => {
            await api('/assigned/' + encodeURIComponent(item.id) + '/release', {});
            await refresh();
            notice('Próximas entradas liberadas após o encerramento.');
          }),
        ),
      ]),
      'Nenhum atendimento encaminhado está atribuído a você.',
    );
    if (!manager) return;
    const [queue, metrics] = await Promise.all([api('/queue'), api('/metrics')]);
    renderTable(
      get('queue'),
      ['Protocolo', 'Intenção', 'Motivo', 'Fila'],
      queue.map((item) => {
        const sector = select(el('select'), sectorChoices(), item.sector);
        sector.setAttribute('aria-label', 'Fila do protocolo ' + item.protocol);
        return [
          item.protocol,
          intents[item.intent] || 'Triagem',
          details(item.reason),
          row(
            'actions',
            sector,
            button(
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
              }),
            ),
          ),
        ];
      }),
      'Nenhuma entrada da jornada está na fila.',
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
        model.draft.nodes.push({
          id: crypto.randomUUID(),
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
      'submit',
      run(async () => {
        await change('draft', { draft: model.draft });
        dirty = false;
        get('publish').disabled = false;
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
    get('publish').addEventListener(
      'click',
      run(async () => {
        await change('publish', {});
        await reloadChannel();
        notice('Versão ' + model.publishedVersion + ' publicada para novas entradas.');
      }),
    );
    get('restore').addEventListener(
      'click',
      run(async () => {
        await change('restore', { version: Number(get('versions').value) });
        renderChannel();
        notice('Versão ' + model.publishedVersion + ' restaurada para novas entradas.');
      }),
    );
    get('pause').addEventListener(
      'click',
      run(async () => {
        await change('pause', { paused: !model.paused });
        renderChannel();
        await refresh();
        notice(
          model.paused
            ? 'Jornada pausada. As entradas abertas foram encaminhadas.'
            : 'Jornada retomada para novas entradas.',
        );
      }),
    );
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
        get('simulation').replaceChildren(
          ...result.transcript.map((message) => el('p', message)),
          el(
            'p',
            result.status === 'waiting'
              ? 'Aguardando seleção administrativa.'
              : [
                  details(result.reason),
                  intents[result.intent],
                  result.queue,
                  'Identidade exige revisão humana',
                ].join(' · '),
          ),
        );
        notice('Simulação concluída sem envio.');
      }),
    );
  }
  run(async () => {
    const response = await fetch('/auth/me');
    if (!response.ok) {
      location.assign('/');
      return;
    }
    manager = Number((await response.json()).perfil) === 1;
    if (manager) {
      model = await api('');
      model.savedSectors = structuredClone(model.sectors);
      renderChannel();
      renderSectors();
      renderDraft();
      bind();
      get('management').hidden = false;
    }
    await refresh();
    notice('');
  })();
})();
