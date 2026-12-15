(function () {
  'use strict';
  const get = (id) => document.getElementById(id);
  function restoreFocus(opener) {
    const key = opener?.dataset.teamAction;
    const replacement =
      key &&
      [...document.querySelectorAll('[data-team-action]')].find(
        (button) => button.dataset.teamAction === key && !button.closest('[hidden]'),
      );
    const target = replacement || opener;
    if (target?.isConnected && !target.disabled) {
      target.focus();
      if (document.activeElement === target) return;
    }
    if (get('sup-team-tab-1').getAttribute('aria-selected') === 'true') {
      get('sup-team-tab-1').focus();
    } else {
      get('buscarlista').focus();
    }
  }
  function attach(socket, actions = {}) {
    const bodies = [get('tbodyz'), get('tbodyb')];
    const search = get('buscarlista');
    const lists = {
      agents: { rows: [], phase: 'loading' },
      blocks: { rows: [], phase: 'loading' },
    };
    const status = get('sup-team-count');
    let counts = [0, 0];
    let online = socket.connected !== false;
    const fold = (value) =>
      String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    function text(tag, value, id) {
      const node = document.createElement(tag);
      node.textContent = value ?? '';
      if (id) node.id = id;
      return node;
    }
    function cell(row, label, ...nodes) {
      const td = document.createElement('td');
      td.dataset.label = label;
      td.append(...nodes);
      row.append(td);
      return td;
    }
    function action(label, record, index, handler) {
      const button = text('button', label);
      button.type = 'button';
      button.disabled = !online;
      button.className = 'sup-team-action';
      if (['edit', 'password', 'deactivate'].includes(handler)) button.dataset.managerOnly = '';
      if (label === 'Excluir') button.dataset.destructive = '';
      button.dataset.teamAction = JSON.stringify([handler, record.id]);
      button.setAttribute('aria-label', label + ': ' + (record.nome || record.nome_atendente));
      button.addEventListener('click', () => actions[handler]?.(index, button));
      return button;
    }
    function hidden(id, value) {
      const node = text('span', value, id);
      node.hidden = true;
      return node;
    }
    function listMessage(key) {
      const list = lists[key];
      if (list.phase === 'loading')
        return key === 'agents' ? 'Carregando equipe…' : 'Carregando bloqueios…';
      if (list.phase === 'error')
        return key === 'agents'
          ? 'Não foi possível carregar a equipe. Recarregue a página para tentar novamente.'
          : 'Não foi possível carregar os bloqueios. Recarregue a página para tentar novamente.';
      return '';
    }
    function updateStatus() {
      const isBlocks = get('sup-team-tab-1').getAttribute('aria-selected') === 'true';
      const key = isBlocks ? 'blocks' : 'agents';
      const [people, blocks] = counts;
      const isFiltered = search.value.trim() !== '';
      const blockCount = `${blocks} de ${lists.blocks.rows.length} bloqueios`;
      const count = isBlocks
        ? blockCount + (isFiltered ? ' · busca da equipe aplicada' : '')
        : `${people} de ${lists.agents.rows.length} pessoas`;
      let message = listMessage(key) || count;
      if (!online) {
        message =
          lists[key].phase === 'loading'
            ? 'Sem conexão. Aguardando para carregar os dados.'
            : message + ' · Sem conexão. Informações podem estar desatualizadas.';
      }
      if (status.textContent !== message) status.textContent = message;
    }
    function draw() {
      const focused = document.activeElement?.closest('[data-team-action]');
      const { agents, blocks } = lists;
      const query = fold(search.value.trim());
      bodies.forEach((body) => body.replaceChildren());
      let shown = 0;
      agents.rows.forEach((agent, index) => {
        const profile =
          { 1: 'Gestor', 2: 'Supervisor', 3: 'Atendente', 4: 'Profissional' }[agent.perfil] ||
          'Não informado';
        const available = Number(agent.userLock) !== 0;
        if (
          !fold(
            [agent.nome, agent.usuario, profile, available ? 'Liberado' : 'Bloqueado'].join(' '),
          ).includes(query)
        )
          return;
        shown++;
        const row = document.createElement('tr');
        const identity = text('div', '');
        identity.className = 'lm-record-info';
        const login = text('small', 'Login: ');
        login.append(text('span', agent.usuario, 'us' + index));
        identity.append(
          text('strong', agent.nome, 'nm' + index),
          login,
          hidden('id' + index, agent.id),
        );
        cell(row, 'Pessoa e login', identity);
        cell(row, 'Perfil', text('span', profile, 'pf' + index));
        const state = text(
          'span',
          Number(agent.perfil) === 4 ? 'Agenda própria' : available ? 'Liberado' : 'Bloqueado',
          'userLock_' + index,
        );
        state.className = 'sup-team-state';
        state.dataset.available = String(available);
        cell(row, 'Atendimento', state);
        const actions = text('div', '');
        actions.className = 'lm-record-actions';
        actions.append(
          action('Editar', agent, index, 'edit'),
          action('Alterar senha', agent, index, 'password'),
          action('Excluir', agent, index, 'deactivate'),
        );
        if (Number(agent.perfil) === 4) {
          const profileLink = text('a', 'Configurar perfil');
          profileLink.className = 'sup-team-action';
          profileLink.dataset.managerOnly = '';
          profileLink.href =
            '/supervisor/perfil-profissional?conta=' + encodeURIComponent(agent.id);
          profileLink.setAttribute('aria-label', 'Configurar perfil: ' + agent.nome);
          actions.append(profileLink);
        }
        cell(row, 'Ações', actions);
        bodies[0].append(row);
      });
      let shownBlocks = 0;
      blocks.rows.forEach((block, index) => {
        if (!fold(block.nome_atendente).includes(query)) return;
        shownBlocks++;
        const row = document.createElement('tr');
        cell(
          row,
          'Pessoa',
          text('strong', block.nome_atendente, 'unm' + index),
          hidden('idunb' + index, block.id),
          hidden('fkidunb' + index, block.fkid_atendente),
        );
        const date = new Date(block.data_bloqueio);
        const stamp = Number.isFinite(date.getTime())
          ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(
              date,
            )
          : 'Data não informada';
        cell(row, 'Bloqueio', text('span', stamp));
        cell(row, 'Ação', action('Desbloquear', block, index, 'unlock'));
        bodies[1].append(row);
      });
      bodies.forEach((body, index) => {
        const key = index ? 'blocks' : 'agents';
        if (body.rows.length || listMessage(key)) return;
        const message = index
          ? query
            ? 'Nenhum bloqueio corresponde à busca da equipe.'
            : 'Nenhum bloqueio de acesso registrado.'
          : query
            ? 'Nenhuma pessoa corresponde à busca.'
            : 'Nenhuma pessoa cadastrada.';
        const row = document.createElement('tr');
        row.className = 'team-status-row';
        const empty = cell(row, '', text('span', message));
        empty.colSpan = index ? 3 : 4;
        empty.className = 'sup-empty-cell';
        body.append(row);
      });
      counts = [shown, shownBlocks];
      updateStatus();
      if (focused && document.activeElement === document.body) restoreFocus(focused);
    }
    function receive(payload, target) {
      try {
        const rows = typeof payload === 'string' ? JSON.parse(payload) : payload;
        if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== 'object'))
          throw new Error();
        lists[target].rows = rows;
        lists[target].phase = 'ready';
      } catch (_) {
        lists[target].phase = 'error';
      }
      draw();
    }
    socket.on('bi-listagents', (payload) => receive(payload, 'agents'));
    socket.on('bi-listblock', (payload) => receive(payload, 'blocks'));
    search.addEventListener('input', draw);
    document.addEventListener('lm:tabchange', updateStatus);
    socket.on('connect', () => {
      online = true;
      updateStatus();
    });
    socket.on('disconnect', () => {
      online = false;
      updateStatus();
      bodies.forEach((body) =>
        body.querySelectorAll('button').forEach((button) => {
          button.disabled = true;
        }),
      );
    });
  }
  window.LMTeam = { attach, restoreFocus };
})();
