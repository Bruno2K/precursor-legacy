(function () {
  'use strict';
  if (sessionStorage.getItem('perfil') !== '1') return;
  const get = (id) => document.getElementById('teams-' + id);
  const tab = document.getElementById('sup-team-tab-3');
  tab.hidden = false;
  const editor = get('editor');
  const status = get('status');
  const refresh = get('refresh');
  const add = get('add');
  const errorMessage = get('editor-error');
  const fallback = 'Não foi possível concluir. Tente novamente.';
  const fold = (value) =>
    value
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLocaleLowerCase('pt-BR');
  let data;
  let editing;
  let selected = new Set();
  let saving = false;
  let reading = 0;

  function el(tag, content) {
    const node = document.createElement(tag);
    if (content) node.textContent = content;
    return node;
  }

  async function request(path, method = 'GET', body) {
    const response = await fetch('/api/teams' + path, {
      method,
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.message || fallback);
    return result;
  }

  function memberLabel(member) {
    return member.name + ' · ' + member.login + (member.active === 0 ? ' (inativa)' : '');
  }

  function renderPeople() {
    const filter = fold(get('search').value.trim());
    const inactive = (editing?.members || []).filter(
      (member) => !member.active && selected.has(member.id),
    );
    const people = [...data.people, ...inactive].filter(({ name }) => fold(name).includes(filter));
    get('member-status').textContent =
      selected.size + ' selecionada(s).' + (people.length ? '' : ' Nenhuma pessoa encontrada.');
    get('people').replaceChildren(
      ...people.map((member) => {
        const label = el('label');
        const input = el('input');
        input.type = 'checkbox';
        input.checked = selected.has(member.id);
        input.addEventListener('change', () => {
          if (input.checked) selected.add(member.id);
          else selected.delete(member.id);
          get('member-status').textContent = selected.size + ' selecionada(s).';
        });
        label.append(input, document.createTextNode(memberLabel(member)));
        return label;
      }),
    );
  }

  function open(team) {
    if (saving) return;
    editing = team;
    selected = new Set((team?.members || []).map(({ id }) => id));
    errorMessage.textContent = '';
    get('editor-title').textContent = team ? 'Editar equipe' : 'Nova equipe';
    get('name').value = team?.name || '';
    get('conversations').checked = !!team?.conversations;
    get('requests').checked = !!team?.requests;
    get('search').value = '';
    editor.hidden = false;
    renderPeople();
    get('name').focus();
  }

  function close(teamId) {
    editor.hidden = true;
    const edit = [...get('list').querySelectorAll('button')].find(
      (item) => item.dataset.team === teamId,
    );
    (edit || add).focus();
  }

  function renderTeams() {
    const list = get('list');
    list.replaceChildren();
    if (!data.teams.length) {
      list.append(el('li', 'Nenhuma equipe cadastrada.'));
      return;
    }
    for (const team of data.teams) {
      const item = el('li');
      const title = el('h3', team.name);
      if (team.retiredAt) {
        item.append(title, el('p', 'Equipe desativada'));
        list.append(item);
        continue;
      }
      const kinds = [team.conversations && 'Conversas', team.requests && 'Solicitações'].filter(
        Boolean,
      );
      const members = team.members.map(memberLabel);
      const edit = el('button', 'Editar');
      edit.type = 'button';
      edit.className = 'btn sup-secondary';
      edit.dataset.team = team.id;
      edit.setAttribute('aria-label', 'Editar equipe: ' + team.name);
      edit.addEventListener('click', () => open(team));
      const retire = el('button', 'Desativar');
      retire.type = 'button';
      retire.className = 'btn sup-secondary';
      retire.setAttribute('aria-label', 'Desativar equipe: ' + team.name);
      retire.addEventListener('click', () =>
        window.LMTeamRetirement.open(team.id, retire, async () => {
          await load('Equipe desativada.');
          add.focus();
        }),
      );
      item.append(
        title,
        el('p', kinds.join(' · ') || 'Sem capacidade de recebimento'),
        el('p', members.length ? members.join(', ') : 'Sem integrantes'),
        edit,
        retire,
      );
      list.append(item);
    }
  }

  function mappingForm(channel, route, eligible) {
    const form = el('form');
    form.className = 'teams-mapping';
    const label = el('label', 'Equipe para ' + route.name);
    const select = el('select');
    select.className = 'form-control';
    select.required = true;
    select.append(new Option('Selecione uma equipe', ''));
    const options = eligible.map((team) => {
      const members = team.members.filter(({ active }) => active).map(memberLabel);
      return {
        team,
        caption: team.name + ' · ' + (members.join(', ') || 'Sem integrantes'),
      };
    });
    for (const { team, caption } of options) {
      const duplicate =
        options.filter((option) => fold(option.caption) === fold(caption)).length > 1;
      const option = new Option(
        duplicate ? caption + ' (diferencie o nome da equipe)' : caption,
        team.id,
      );
      option.disabled = duplicate;
      select.append(option);
    }
    select.value = route.teamId ?? '';
    const submit = el('button', 'Confirmar mapeamento');
    submit.type = 'submit';
    submit.className = 'btn sup-secondary';
    submit.disabled = ![...select.options].some((option) => option.value && !option.disabled);
    const result = el('p');
    result.setAttribute('role', 'status');
    label.append(select);
    form.append(label, submit, result);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const teamId = select.value;
      select.disabled = submit.disabled = true;
      result.textContent = 'Salvando mapeamento…';
      try {
        await request('/journey-mappings', 'POST', {
          scope: channel.scope,
          version: route.version,
          node: route.node,
          teamId,
          expectedTeamId: route.teamId,
        });
        route.teamId = teamId;
        result.textContent = 'Mapeamento preparado.';
      } catch (error) {
        result.textContent = error.message || fallback;
        refresh.hidden = false;
      } finally {
        select.disabled = submit.disabled = false;
      }
    });
    return form;
  }

  function renderJourneys() {
    const container = get('journeys');
    container.replaceChildren();
    const eligible = data.teams.filter(({ conversations }) => conversations);
    let hasSector = false;
    data.journeys.forEach((channel, index) => {
      if (!channel.sectors.length) return;
      hasSector = true;
      if (data.journeys.length > 1)
        container.append(el('h3', 'Configuração de canal ' + (index + 1)));
      for (const sector of channel.sectors) {
        const block = el('section');
        block.className = 'teams-sector';
        block.append(el('h4', sector.name));
        if (!sector.registered) block.append(el('p', 'Referência sem setor cadastrado.'));
        else if (sector.members.length)
          block.append(
            el(
              'p',
              'Integrantes do setor: ' +
                sector.members
                  .map(({ name, active }) =>
                    name ? name + (active ? '' : ' (inativa)') : 'Cadastro ausente',
                  )
                  .join(', '),
            ),
          );
        else block.append(el('p', 'Setor sem integrantes.'));
        if (sector.draft.length) block.append(el('p', 'Rascunho: ' + sector.draft.join(', ')));
        const total = sector.sessions.reduce((sum, row) => sum + row.total, 0);
        if (total)
          block.append(
            el(
              'p',
              new Intl.NumberFormat('pt-BR').format(total) +
                ' registro(s) de atendimento no setor.',
            ),
          );
        if (data.teams.filter(({ name }) => fold(name) === fold(sector.name)).length > 1)
          block.append(
            el(
              'p',
              'Nome ambíguo. Há mais de uma equipe com esse nome. Confira os integrantes antes de escolher.',
            ),
          );
        for (const route of sector.versions) {
          const current = route.version === channel.publishedVersion;
          const team = data.teams.find(({ id }) => id === route.teamId);
          block.append(
            el(
              'p',
              (current ? 'Publicada' : 'Histórico') +
                ' · versão ' +
                route.version +
                ' · ' +
                route.name +
                (!current && team ? ' → ' + team.name : ''),
            ),
          );
          if (current) block.append(mappingForm(channel, route, eligible));
        }
        container.append(block);
      }
    });
    if (!hasSector) container.append(el('p', 'Nenhum setor encontrado na Jornada.'));
    get('inventory').hidden = false;
  }

  async function load(message) {
    const requestId = ++reading;
    status.textContent = 'Carregando equipes…';
    refresh.hidden = true;
    try {
      const result = await request('');
      if (requestId !== reading) return false;
      data = result;
      renderTeams();
      renderJourneys();
      add.disabled = false;
      status.textContent = message || '';
      return true;
    } catch (error) {
      if (requestId !== reading) return false;
      status.textContent = [message, error.message || fallback].filter(Boolean).join(' ');
      refresh.hidden = false;
      return false;
    }
  }

  window.LMTransport.getSocket().on('access-policy-changed', () => {
    reading++;
    data = null;
    editing = null;
    selected.clear();
    editor.hidden = true;
    add.disabled = true;
    get('list').replaceChildren();
    get('people').replaceChildren();
    get('journeys').replaceChildren();
    get('inventory').hidden = true;
    const retirement = document.getElementById('team-retirement-dialog');
    if (retirement.open) retirement.close();
    if (tab.getAttribute('aria-selected') === 'true') load('Acesso atualizado.');
  });
  document.addEventListener('lm:tabchange', (event) => {
    if (event.detail.panel === 'sup-team-3' && !data && !refresh.disabled) refresh.click();
  });
  refresh.addEventListener('click', async () => {
    if (saving) return;
    refresh.disabled = true;
    const wasEditing = !editor.hidden;
    const id = editing?.id;
    if (await load('Equipes e referências atualizadas.')) {
      if (wasEditing) {
        const current = data.teams.find((team) => team.id === id);
        if (current && current.revision !== editing?.revision) {
          errorMessage.textContent =
            'A equipe tem uma versão mais recente. Para conferir, cancele e reabra a edição.';
        }
        get('name').focus();
      } else add.focus();
    }
    refresh.disabled = false;
  });
  add.addEventListener('click', () => open());
  get('search').addEventListener('input', renderPeople);
  get('cancel').addEventListener('click', () => close(editing?.id));
  editor.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    const body = {
      name: get('name').value,
      conversations: get('conversations').checked,
      requests: get('requests').checked,
      members: [...selected],
    };
    const id = editing?.id;
    if (editing) body.revision = editing.revision;
    saving = true;
    editor.setAttribute('aria-busy', 'true');
    for (const control of editor.elements) control.disabled = true;
    errorMessage.textContent = '';
    try {
      const team = await request(id ? '/' + id : '', id ? 'PUT' : 'POST', body);
      await load(id ? 'Equipe atualizada.' : 'Equipe cadastrada.');
      close(team.id);
    } catch (error) {
      errorMessage.textContent = error.message || fallback;
      refresh.hidden = false;
    } finally {
      editor.removeAttribute('aria-busy');
      for (const control of editor.elements) control.disabled = false;
      saving = false;
    }
  });
})();
