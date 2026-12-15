(function () {
  'use strict';
  const socket = window.LMTransport.getSocket();
  const get = (id) => document.getElementById(id);
  const $ = window.jQuery;
  const queueEvent = 'sentinel_clients_queue';
  const messagesEvent = 'bi-balanceamento';
  socket.lmInlineErrors = new Set([queueEvent, messagesEvent]);
  const status = get('sup-updated');
  const distribution = get('sup-distribution');
  const teamTable = get('sup-team-table');
  const teamBody = get('tbody');
  let lastQueueUpdate = '';
  let receivedMetrics = false;
  let receivedTeam = false;
  let messagesLoaded = false;

  function notice(id, text) {
    const element = get(id);
    if (element.textContent !== text) element.textContent = text;
    element.hidden = !text;
  }
  function queueStatus(state, text) {
    status.dataset.state = state;
    if (status.textContent !== text) status.textContent = text;
  }
  const reviewHost = get('operation-review');
  if (reviewHost) window.LMStaffRequests.openReview(null, null, reviewHost);
  let selectedSocket = null;
  let sessions = new Set();
  function connectionControls() {
    document.querySelectorAll('[data-socket]').forEach((button) => {
      button.disabled = !socket.connected;
    });
    get('confirmadeslogar').disabled =
      !socket.connected || !selectedSocket || !sessions.has(selectedSocket);
  }
  const number = (value) => (value == null ? '—' : Number(value).toLocaleString('pt-BR'));
  function duration(value) {
    if (value == null) return '—';
    const seconds = Math.max(0, Math.round(Number(value) || 0));
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((v) => String(v).padStart(2, '0'))
      .join(':');
  }
  function refresh() {
    if (socket.connected) {
      receivedMetrics = false;
      receivedTeam = false;
      socket.emit(queueEvent);
      socket.emit(messagesEvent);
    }
  }
  socket.on('connect', () => {
    get('lboperador').textContent = sessionStorage.getItem('fkname') || 'Supervisor';
    queueStatus(
      'loading',
      lastQueueUpdate
        ? 'Reconectado · atualizando os dados da fila…'
        : 'Atualizando os dados da fila…',
    );
    if (!lastQueueUpdate) notice('sup-distribution-status', 'Aguardando dados da fila…');
    if (!messagesLoaded) notice('sup-messages-status', 'Aguardando dados de mensagens…');
    if (teamTable.hidden) notice('sup-team-status', 'Aguardando dados da equipe…');
    socket.emit('add user', {
      fkid: sessionStorage.getItem('fkid'),
      fkname: sessionStorage.getItem('fkname'),
      nivel: 'Supervisor',
    });
    refresh();
    connectionControls();
  });
  socket.on('dashboard_metrics', (metrics) => {
    get('aguardando').textContent = number(metrics.waiting);
    get('EmAtendimento').textContent = number(metrics.active);
    get('AtendimentoEncerrados').textContent = number(metrics.closed);
    get('TempoMedio').textContent = duration(metrics.tma_seconds);
    get('btntempo').hidden = !Number(metrics.waiting);
    get('taf').textContent = duration(metrics.oldest_wait_seconds);
    get('sup-no-average').hidden = metrics.tma_seconds != null;
    get('sup-average-context').hidden = metrics.tma_seconds == null;
    receivedMetrics = true;
    lastQueueUpdate = new Date(metrics.updated_at).toLocaleTimeString('pt-BR');
    queueStatus('ready', 'Fila atualizada às ' + lastQueueUpdate);
    notice('sup-distribution-status', '');
    get('sup-distribution-help').hidden = false;
    const focusedTone = distribution.contains(document.activeElement)
      ? document.activeElement.dataset.tone
      : null;
    distribution.replaceChildren();
    for (const [key, label, tone] of [
      ['assigned_online', 'Com atendentes online', 'online'],
      ['assigned_offline', 'Com atendentes offline', 'offline'],
      ['unassigned', 'Sem responsável', 'unassigned'],
    ]) {
      const row = document.createElement('a');
      const count = number(metrics[key]);
      row.href = 'atendein.html?presence=' + tone;
      row.setAttribute('aria-label', label + ': ' + count + '. Abrir recorte em Trabalho em curso');
      row.className = 'sup-distribution-row';
      row.dataset.tone = tone;
      const title = document.createElement('span');
      title.textContent = label;
      const total = document.createElement('strong');
      total.textContent = count;
      const arrow = document.createElement('span');
      arrow.className = 'sup-distribution-arrow';
      arrow.textContent = '→';
      arrow.setAttribute('aria-hidden', 'true');
      const bar = document.createElement('span');
      bar.className = 'sup-bar';
      bar.setAttribute('aria-hidden', 'true');
      const progress = document.createElement('span');
      progress.style.width =
        (Number(metrics.active) ? (Number(metrics[key]) / Number(metrics.active)) * 100 : 0) + '%';
      bar.append(progress);
      row.append(title, total, arrow, bar);
      distribution.append(row);
    }
    if (focusedTone) {
      distribution
        .querySelector('[data-tone="' + focusedTone + '"]')
        ?.focus({ preventScroll: true });
    }
    const reference = get('lm-metric-context');
    reference.textContent = metrics.timezone
      ? 'Horário de referência do dia: UTC' + metrics.timezone + '.'
      : '';
    reference.hidden = !reference.textContent;
  });
  socket.on(messagesEvent, (rows) => {
    messagesLoaded = true;
    notice('sup-messages-status', rows.length ? '' : 'Nenhum dado de mensagens retornado.');
    get('sup-messages-note').hidden = !rows.length;
    const parent = get('atendeinCel');
    parent.replaceChildren();
    for (const item of rows) {
      const card = document.createElement('div');
      card.className = 'sup-channel';
      const channel = document.createElement('p');
      channel.textContent = 'Canal ' + String(item.infraMobile || 'WhatsApp').replace('@c.us', '');
      const stats = document.createElement('div');
      stats.className = 'sup-channel-stats';
      for (const [key, label] of [
        ['msgIn', 'Recebidas'],
        ['total', 'Saídas registradas'],
        ['atendeIn', 'Em atendimento'],
      ]) {
        const stat = document.createElement('span');
        const value = document.createElement('strong');
        value.textContent = number(item[key]);
        stat.append(value, document.createTextNode(label));
        stats.append(stat);
      }
      card.append(channel, stats);
      parent.append(card);
    }
  });
  socket.on('sentinel_clients_alive', (payload) => {
    receivedTeam = true;
    const focusedSession = teamBody.contains(document.activeElement)
      ? document.activeElement.dataset.socket
      : null;
    const previousCounts = new Map(
      [...teamBody.querySelectorAll('[data-agent-count]')].map((cell) => [
        cell.dataset.agentCount,
        cell.textContent,
      ]),
    );
    teamBody.replaceChildren();
    const rows = typeof payload === 'string' ? JSON.parse(payload) : payload;
    let index = 0;
    sessions = new Set();
    for (const item of rows) {
      if (!item.fkid || item.fkid.length !== 36) continue;
      sessions.add(item.socketid);
      const tr = document.createElement('tr');
      const minutes = Math.max(0, Math.floor((Date.now() - new Date(item.fkon).getTime()) / 60000));
      for (const value of [
        ++index,
        item.fkname,
        Number.isFinite(minutes) ? minutes + ' min' : '—',
      ]) {
        const td = document.createElement('td');
        td.textContent = value;
        tr.append(td);
      }
      for (const prefix of ['atendein', 'encerrain']) {
        const td = document.createElement('td');
        const count = document.createElement('span');
        count.className = 'label';
        count.dataset.agentCount = prefix + item.fkid;
        count.textContent = previousCounts.get(count.dataset.agentCount) ?? '—';
        td.append(count);
        tr.append(td);
      }
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'btn sup-secondary';
      action.textContent = 'Desconectar';
      action.setAttribute('aria-label', 'Desconectar ' + item.fkname);
      action.dataset.socket = item.socketid;
      action.dataset.name = item.fkname;
      const td = document.createElement('td');
      td.append(action);
      tr.append(td);
      teamBody.append(tr);
      [...tr.cells].forEach((cell, i) => {
        cell.dataset.label = [
          '#',
          'Atendente',
          'Tempo conectado',
          'Em atendimento',
          'Encerrados',
          'Sessão',
        ][i];
      });
    }
    teamTable.hidden = !index;
    notice('sup-team-status', index ? '' : 'Nenhum atendente conectado neste momento.');
    connectionControls();
    if (focusedSession) {
      const replacement = [...teamBody.querySelectorAll('[data-socket]')].find(
        (button) => button.dataset.socket === focusedSession,
      );
      (replacement || get('sup-team-title')).focus({ preventScroll: true });
    }
  });
  socket.on('view_agents', (payload) => {
    const rows = typeof payload === 'string' ? JSON.parse(payload) : payload;
    const totals = new Map(rows.map((item) => [item.atendimentos + item.fkto, item.total]));
    for (const count of teamBody.querySelectorAll('[data-agent-count]')) {
      count.textContent = number(totals.get(count.dataset.agentCount) ?? 0);
    }
  });
  socket.on('operation_error', ({ event }) => {
    if (event === queueEvent) {
      if (!receivedMetrics) {
        queueStatus(
          'error',
          lastQueueUpdate
            ? 'Falha ao atualizar a fila · últimos dados às ' + lastQueueUpdate
            : 'Não foi possível carregar os dados da fila',
        );
        notice(
          'sup-distribution-status',
          lastQueueUpdate
            ? 'Exibindo a última distribuição recebida.'
            : 'Distribuição indisponível no momento.',
        );
      }
      if (!receivedTeam || !teamTable.hidden) {
        notice(
          'sup-team-status',
          teamTable.hidden
            ? 'Não foi possível atualizar a equipe.'
            : receivedTeam
              ? 'Não foi possível atualizar as contagens por atendente.'
              : 'Não foi possível atualizar a equipe. Exibindo a última lista recebida.',
        );
      }
    }
    if (event === messagesEvent) {
      notice(
        'sup-messages-status',
        messagesLoaded && get('atendeinCel').childElementCount
          ? 'Não foi possível atualizar. Exibindo os últimos dados recebidos.'
          : 'Não foi possível carregar os dados de mensagens.',
      );
    }
  });
  teamBody.addEventListener('click', (event) => {
    const button = event.target.closest('[data-socket]');
    if (!button || !socket.connected) return;
    selectedSocket = button.dataset.socket;
    get('sup-disconnect-context').textContent =
      'Desconectar ' +
      button.dataset.name +
      '? A sessão de atendimento dessa pessoa será encerrada. As conversas não serão encerradas por esta ação.';
    connectionControls();
    $('#modal-default1').modal();
  });
  get('confirmadeslogar').addEventListener('click', () => {
    if (socket.connected && selectedSocket && sessions.has(selectedSocket)) {
      socket.emit('force_disconnect', { socketid: selectedSocket });
      selectedSocket = null;
    }
  });
  function offline() {
    connectionControls();
    queueStatus(
      'offline',
      lastQueueUpdate
        ? 'Sem conexão · última atualização da fila às ' + lastQueueUpdate
        : 'Sem conexão com os dados da operação',
    );
    notice(
      'sup-distribution-status',
      lastQueueUpdate
        ? 'Exibindo a última distribuição recebida.'
        : 'Distribuição indisponível enquanto a conexão não voltar.',
    );
    notice(
      'sup-messages-status',
      get('atendeinCel').childElementCount
        ? 'Sem conexão. Exibindo os últimos dados recebidos.'
        : 'Mensagens indisponíveis enquanto a conexão não voltar.',
    );
    notice(
      'sup-team-status',
      teamTable.hidden
        ? 'Equipe indisponível enquanto a conexão não voltar.'
        : 'Sem conexão. Exibindo a última lista recebida.',
    );
  }
  socket.on('disconnect', offline);
  socket.on('connect_error', offline);
  const dialog = get('modal-default1');
  let dialogOpener;
  dialog.addEventListener('show.bs.modal', () => {
    dialogOpener = document.activeElement;
  });
  dialog.addEventListener('shown.bs.modal', () => {
    dialog.querySelector('[data-bs-dismiss]')?.focus();
  });
  dialog.addEventListener('hidden.bs.modal', () => {
    const replacement = [...teamBody.querySelectorAll('[data-socket]')].find(
      (button) => button.dataset.socket === dialogOpener?.dataset.socket,
    );
    (replacement || get('sup-team-title')).focus();
    selectedSocket = null;
    connectionControls();
  });
  const interval = setInterval(refresh, 30000);
  window.addEventListener('pagehide', () => {
    clearInterval(interval);
    socket.disconnect();
  });
})();
