(function () {
  'use strict';
  if (sessionStorage.getItem('perfil') !== '1') return;
  const get = (part) => document.getElementById('work-coverage-' + part);
  const details = get('panel');
  const form = get('form');
  const list = get('list');
  const select = get('team');
  const status = get('status');
  const save = get('save');
  const wait = window.LMWorkWait;
  let current;
  let writing = false;
  let reading = 0;
  let settingsDirty = false;

  async function request(path, body) {
    const response = await fetch(
      '/api/team-work/coverage' + path,
      body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    const result = await response.json();
    if (!response.ok) throw Error(result.message || 'Atualize a cobertura e tente novamente.');
    return result;
  }

  function append(parent, tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    parent.append(node);
    return node;
  }

  function render() {
    const settingValue = select.value;
    const currentSelections = new Map(
      [...list.querySelectorAll('select[data-entry]')].map((field) => [
        field.dataset.entry,
        field.value,
      ]),
    );
    select.replaceChildren(
      new Option('Sem contingência cadastrada', ''),
      ...current.teams.map(
        (team) => new Option(team.name + (team.covered ? '' : ' · sem cobertura'), team.id),
      ),
    );
    if (settingsDirty && [...select.options].some(({ value }) => value === settingValue))
      select.value = settingValue;
    else select.value = current.teamId || '';
    save.disabled = false;
    list.replaceChildren();
    if (!current.waiting.length) append(list, 'p', 'Nenhuma entrada aguardando cobertura.');
    for (const item of current.waiting) {
      const entry = append(list, 'article', '');
      entry.className = 'teams-sector';
      append(entry, 'h4', [item.name, item.protocol].filter(Boolean).join(' · '));
      if (item.originalTeam) append(entry, 'p', 'Destino original: ' + item.originalTeam);
      if (item.kind === 'handoff') {
        const history = append(entry, 'details', '');
        append(history, 'summary', 'Histórico e trilha');
        const content = append(history, 'div', '');
        history.addEventListener('toggle', async () => {
          if (!history.open) return;
          content.textContent = 'Consultando histórico…';
          try {
            const result = await request('/handoff/' + item.id);
            content.replaceChildren();
            for (const log of result.logs)
              append(
                content,
                'p',
                [log.fromname, log.msgtext || log.msgcaption || log.msgtype]
                  .filter(Boolean)
                  .join(' · '),
              );
            if (!result.logs.length) append(content, 'p', 'Nenhuma mensagem nesta conversa.');
            for (const event of result.audit) {
              const action = {
                'work.owner_revoked': 'Desligamento',
                'work.team_retired': 'Desativação de equipe',
                'work.coverage_recovered': 'Recuperação',
              }[event.action];
              append(
                content,
                'p',
                [
                  action,
                  event.actor,
                  event.previousOwner && 'Titular anterior: ' + event.previousOwner,
                  new Date(event.at).toLocaleString('pt-BR'),
                ]
                  .filter(Boolean)
                  .join(' · '),
              );
            }
          } catch (error) {
            content.textContent = error.message;
          }
        });
      }
      append(entry, 'p', wait.reason[item.reason]);
      append(entry, 'p', 'Espera desde a chegada: ').append(wait.clock(item.entered));
      const recovery = append(entry, 'form', '');
      recovery.className = 'teams-mapping';
      const label = append(recovery, 'label', 'Destino para recuperar ' + item.protocol);
      const choices = append(label, 'select', '');
      choices.className = 'form-control';
      choices.required = true;
      choices.dataset.entry = item.kind + ':' + item.id;
      choices.append(new Option('Selecione um destino com cobertura', ''));
      const options = current.teams.filter(
        ({ id }) =>
          !item.originalTeamId ||
          [item.originalTeamId, item.plannedTeamId, current.teamId].includes(id),
      );
      for (const option of options) {
        const node = new Option(
          option.name + (option.covered ? '' : ' · sem cobertura'),
          option.id,
        );
        node.disabled = !option.covered;
        choices.append(node);
      }
      const prior = currentSelections.get(choices.dataset.entry);
      if ([...choices.options].some((option) => !option.disabled && option.value === prior))
        choices.value = prior;
      const submit = append(recovery, 'button', 'Recuperar entrada');
      submit.type = 'submit';
      submit.className = 'btn sup-secondary';
      submit.disabled = !options.some(({ covered }) => covered);
      recovery.addEventListener('submit', (event) => {
        event.preventDefault();
        change(
          '/recover',
          { kind: item.kind, id: item.id, teamId: choices.value, revision: item.revision },
          'Entrada disponibilizada para a equipe.',
        );
      });
    }
  }

  function editingRecovery() {
    return (
      document.activeElement?.closest('#work-coverage-list form, #work-coverage-list details') ||
      list.querySelector('details[open]')
    );
  }

  async function load(message) {
    if (writing) return;
    const sequence = ++reading;
    if (message !== undefined) status.textContent = 'Consultando cobertura…';
    try {
      const result = await request('');
      if (sequence !== reading || writing || (message === undefined && editingRecovery())) return;
      current = result;
      render();
      if (message !== undefined) status.textContent = message;
    } catch (error) {
      if (sequence === reading) status.textContent = error.message;
    }
  }

  async function change(path, value, message) {
    if (writing) return;
    writing = true;
    reading++;
    status.textContent = 'Confirmando cobertura…';
    let result = message;
    try {
      await request(path, value);
      settingsDirty = false;
    } catch (error) {
      result = error.message;
    } finally {
      writing = false;
    }
    await load(result);
    get('refresh').focus();
  }

  details.addEventListener('toggle', () => {
    if (details.open) load('');
  });
  select.addEventListener('change', () => {
    settingsDirty = true;
  });
  function refreshVisible() {
    if (!details.open || document.hidden || settingsDirty || writing || editingRecovery()) return;
    load();
  }
  const socket = window.LMTransport.getSocket();
  socket.on('access-policy-changed', () => {
    reading++;
    current = null;
    settingsDirty = false;
    list.replaceChildren();
    select.replaceChildren();
    save.disabled = true;
    if (details.open) load('Acesso atualizado.');
  });
  socket.on('receive_queue', refreshVisible);
  socket.on('team-intake-changed', refreshVisible);
  window.setInterval(refreshVisible, 15000);
  get('refresh').addEventListener('click', () => load('Cobertura atualizada.'));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    change('', { teamId: select.value || null, revision: current.revision }, 'Contingência salva.');
  });
})();
