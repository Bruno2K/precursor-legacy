(function () {
  'use strict';
  function attach(socket, actions = {}) {
    const get = (id) => document.getElementById(id);
    const bodies = [get('tbodyz'), get('tbodyb')];
    const search = get('buscarlista');
    let agents = [],
      blocks = [],
      online = socket.connected !== false;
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
    function action(label, name, index, handler) {
      const button = text('button', label);
      button.type = 'button';
      button.disabled = !online;
      button.className = 'sup-team-action';
      if (['edit', 'password', 'deactivate'].includes(handler)) button.dataset.managerOnly = '';
      if (label === 'Excluir') button.dataset.destructive = '';
      button.setAttribute('aria-label', label + ': ' + name);
      button.addEventListener('click', () => actions[handler]?.(index));
      return button;
    }
    function hidden(id, value) {
      const node = text('span', value, id);
      node.hidden = true;
      return node;
    }
    function draw() {
      const focused = document.activeElement?.getAttribute('aria-label');
      const query = fold(search.value.trim());
      bodies.forEach((body) => body.replaceChildren());
      let shown = 0;
      agents.forEach((agent, index) => {
        const profile =
          { 1: 'Gerente', 2: 'Supervisor', 3: 'Atendente' }[agent.perfil] || 'Não informado';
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
        identity.append(
          text('strong', agent.nome, 'nm' + index),
          text('small', agent.usuario, 'us' + index),
          hidden('id' + index, agent.id),
        );
        cell(row, 'Pessoa e login', identity);
        cell(row, 'Perfil', text('span', profile, 'pf' + index));
        const state = text('span', available ? 'Liberado' : 'Bloqueado', 'userLock_' + index);
        state.className = 'sup-team-state';
        state.dataset.available = String(available);
        cell(row, 'Atendimento', state);
        const actions = text('div', '');
        actions.className = 'lm-record-actions';
        actions.append(
          action('Editar', agent.nome, index, 'edit'),
          action('Alterar senha', agent.nome, index, 'password'),
          action('Excluir', agent.nome, index, 'deactivate'),
        );
        cell(row, 'Ações', actions);
        bodies[0].append(row);
      });
      let shownBlocks = 0;
      blocks.forEach((block, index) => {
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
        cell(row, 'Ação', action('Desbloquear', block.nome_atendente, index, 'unlock'));
        bodies[1].append(row);
      });
      bodies.forEach((body, index) => {
        if (body.rows.length) return;
        const row = document.createElement('tr');
        const empty = cell(
          row,
          '',
          text(
            'span',
            query
              ? 'Nenhuma pessoa corresponde à busca.'
              : index
                ? 'Nenhum bloqueio de acesso registrado.'
                : 'Nenhuma pessoa cadastrada.',
          ),
        );
        empty.colSpan = index ? 3 : 4;
        empty.className = 'sup-empty-cell';
        body.append(row);
      });
      get('sup-team-count').textContent =
        `${shown} de ${agents.length} pessoas · ${shownBlocks} ${shownBlocks === 1 ? 'bloqueio' : 'bloqueios'} no recorte` +
        (!online ? ' · Sem conexão. Informações podem estar desatualizadas.' : '');
      if (focused && document.activeElement === document.body) {
        [...document.querySelectorAll('.sup-team-action')]
          .find((button) => button.getAttribute('aria-label') === focused)
          ?.focus();
      }
    }
    function receive(payload, target) {
      try {
        const rows = typeof payload === 'string' ? JSON.parse(payload) : payload;
        if (!Array.isArray(rows)) throw new Error();
        if (target === 'agents') agents = rows;
        else blocks = rows;
        draw();
      } catch (_) {
        get('sup-team-count').textContent =
          'Não foi possível carregar a equipe. Recarregue a página para tentar novamente.';
      }
    }
    socket.on('bi-listagents', (payload) => receive(payload, 'agents'));
    socket.on('bi-listblock', (payload) => receive(payload, 'blocks'));
    search.addEventListener('input', draw);
    socket.on('connect', () => {
      online = true;
    });
    socket.on('disconnect', () => {
      online = false;
      get('sup-team-count').textContent =
        'Conexão interrompida. As informações da equipe podem estar desatualizadas.';
      bodies.forEach((body) =>
        body.querySelectorAll('button').forEach((button) => {
          button.disabled = true;
        }),
      );
    });
  }
  window.LMTeam = { attach };
})();
