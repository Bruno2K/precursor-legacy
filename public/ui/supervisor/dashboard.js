(function () {
  'use strict';
  const socket = window.LMTransport.getSocket();
  const get = (id) => document.getElementById(id);
  const $ = window.jQuery;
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
  const number = (value) => Number(value || 0).toLocaleString('pt-BR');
  function duration(value) {
    if (value == null) return '—';
    const seconds = Math.max(0, Math.round(Number(value) || 0));
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((v) => String(v).padStart(2, '0'))
      .join(':');
  }
  function refresh() {
    if (socket.connected) {
      socket.emit('sentinel_clients_queue');
      socket.emit('bi-balanceamento');
    }
  }
  socket.on('connect', () => {
    get('lboperador').textContent = sessionStorage.getItem('fkname') || 'Supervisor';
    document.querySelector('.sup-live').dataset.connected = 'true';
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
    get('sup-updated').textContent =
      'Atualizado às ' + new Date(metrics.updated_at).toLocaleTimeString('pt-BR');
    const distribution = get('sup-distribution');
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
      row.href = 'atendein.html?presence=' + tone;
      row.setAttribute(
        'aria-label',
        label + ': ' + number(metrics[key]) + '. Abrir carteira filtrada',
      );
      row.className = 'sup-distribution-row';
      row.dataset.tone = tone;
      const title = document.createElement('span');
      title.textContent = label;
      const bar = document.createElement('div');
      bar.className = 'sup-bar';
      const progress = document.createElement('span');
      progress.style.width =
        (Number(metrics.active) ? (Number(metrics[key]) / Number(metrics.active)) * 100 : 0) + '%';
      bar.append(progress);
      const total = document.createElement('strong');
      total.textContent = number(metrics[key]);
      row.append(title, bar, total);
      distribution.append(row);
    }
    if (focusedTone) distribution.querySelector('[data-tone="' + focusedTone + '"]')?.focus();
    get('lm-metric-context').textContent =
      `O tempo médio inclui as pausas entre o início e o encerramento da conversa. Horário de referência do dia: UTC${metrics.timezone}.`;
  });
  socket.on('bi-balanceamento', (rows) => {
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
    const tbody = get('tbody');
    const focusedSession = tbody.contains(document.activeElement)
      ? document.activeElement.dataset.socket
      : null;
    tbody.replaceChildren();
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
        count.id = prefix + item.fkid;
        count.textContent = '0';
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
      tbody.append(tr);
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
    if (!index) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.textContent = 'Nenhum atendente conectado neste momento.';
      tr.append(td);
      tbody.append(tr);
    }
    connectionControls();
    if (focusedSession) {
      const replacement = [...tbody.querySelectorAll('[data-socket]')].find(
        (button) => button.dataset.socket === focusedSession,
      );
      (replacement || get('sup-team-title')).focus();
    }
  });
  socket.on('view_agents', (payload) => {
    const rows = typeof payload === 'string' ? JSON.parse(payload) : payload;
    for (const item of rows) {
      const target = get(item.atendimentos + item.fkto);
      if (target) target.textContent = number(item.total);
    }
  });
  get('tbody').addEventListener('click', (event) => {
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
  socket.on('disconnect', () => {
    connectionControls();
    document.querySelector('.sup-live').dataset.connected = 'false';
    get('sup-updated').textContent = 'Sem conexão · os dados podem estar desatualizados';
  });
  const dialog = get('modal-default1');
  let dialogOpener;
  dialog.addEventListener('show.bs.modal', () => {
    dialogOpener = document.activeElement;
  });
  dialog.addEventListener('shown.bs.modal', () => {
    dialog.querySelector('[data-bs-dismiss]')?.focus();
  });
  dialog.addEventListener('hidden.bs.modal', () => {
    const replacement = [...get('tbody').querySelectorAll('[data-socket]')].find(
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
