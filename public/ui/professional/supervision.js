(function () {
  'use strict';
  if (location.pathname !== '/profissional/meu-dia') return;
  const panel = document.getElementById('professional-supervision');
  const team = document.getElementById('supervision-team');
  const status = document.getElementById('supervision-status');
  const queue = document.getElementById('supervision-queue');
  const clock = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  let reading = 0;

  function clear() {
    reading++;
    panel.hidden = true;
    team.replaceChildren();
    queue.replaceChildren();
    status.textContent = '';
  }

  async function refresh(selection = team.value) {
    const request = ++reading;
    try {
      const query = selection ? '?' + new URLSearchParams({ team: selection }) : '';
      const response = await fetch('/api/professional/supervision' + query, {
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (request !== reading) return;
      if (selection && response.status === 403) {
        clear();
        await refresh('');
        return;
      }
      if (!response.ok) throw Error();
      const data = await response.json();
      if (request !== reading) return;
      if (!data.teams.length) {
        clear();
        return;
      }
      team.replaceChildren(...data.teams.map(({ id, name }) => new Option(name, id)));
      team.value = data.teamId;
      queue.replaceChildren();
      for (const entry of data.entries) {
        const row = document.createElement('li');
        row.textContent = entry.protocol || 'Entrada sem protocolo';
        if (Number(entry.entered) > 0)
          row.textContent += ' · desde ' + clock.format(Number(entry.entered));
        queue.append(row);
      }
      status.textContent =
        data.total === 1 ? '1 entrada na fila.' : data.total + ' entradas na fila.';
      panel.hidden = false;
    } catch {
      if (request === reading) clear();
    }
  }

  function invalidate() {
    const selection = team.value;
    clear();
    refresh(selection);
  }

  document.getElementById('supervision-refresh').onclick = () => refresh();
  team.onchange = () => refresh();
  if (window.io) {
    const socket = window.io('/professional-supervision');
    socket.on('connect', invalidate);
    socket.on('disconnect', clear);
    socket.on('supervision-changed', invalidate);
  }
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', () => refresh());
  window.addEventListener('focus', () => refresh());
  setInterval(() => {
    if (!document.hidden) refresh();
  }, 20000);
  refresh();
})();
