(function () {
  'use strict';
  const get = (id) => document.getElementById(id),
    socket = window.LMTransport.getSocket();
  if (!get('sup-audit-start')) return;
  let busy = false,
    timer,
    opener;
  const status = get('sup-audit-scope');
  function controls() {
    for (const id of ['btnLogins', 'btnBloqueio']) get(id).disabled = busy || !socket.connected;
  }
  function finish() {
    clearTimeout(timer);
    busy = false;
    controls();
    if (
      document.activeElement === document.body &&
      opener?.getClientRects().length &&
      !opener.disabled
    )
      opener.focus();
    opener = undefined;
  }
  function period() {
    const start = get('sup-audit-start').value,
      end = get('sup-audit-end').value;
    for (const suffix of ['start', 'end'])
      get('sup-audit-' + suffix).removeAttribute('aria-invalid');
    let field;
    if (!start) field = 'start';
    else if (!end || end < start || Date.parse(end) - Date.parse(start) > 365 * 86400000)
      field = 'end';
    if (field) {
      const e = new Error(
        !start
          ? 'Selecione a data inicial da auditoria.'
          : !end
            ? 'Selecione a data final da auditoria.'
            : end < start
              ? 'A data final deve ser igual ou posterior à inicial.'
              : 'Escolha um período com até 366 dias.',
      );
      get('sup-audit-' + field).setAttribute('aria-invalid', 'true');
      get('sup-audit-' + field).focus();
      throw e;
    }
    return { start: start + ' 00:00:00', end: end + ' 23:59:59' };
  }
  for (const [id, event] of [
    ['btnLogins', 'bi-loginstoxlsx'],
    ['btnBloqueio', 'bi-blocktoxls'],
  ]) {
    socket.lmInlineErrors ||= new Set();
    socket.lmInlineErrors.add(event);
    get(id).addEventListener('click', () => {
      if (busy || !socket.connected) return;
      try {
        const p = period();
        busy = true;
        opener = get(id);
        controls();
        status.textContent =
          'Preparando auditoria de ' +
          p.start.slice(0, 10).split('-').reverse().join('/') +
          ' a ' +
          p.end.slice(0, 10).split('-').reverse().join('/') +
          ' · todos os usuários.';
        socket.emit(event, event === 'bi-blocktoxls' ? { dt: [p.start, p.end] } : { filters: p });
        timer = setTimeout(() => {
          finish();
          status.textContent = 'A exportação demorou mais que o esperado. Tente novamente.';
        }, 30000);
      } catch (e) {
        status.textContent = e.message;
      }
    });
    socket.on(event, (p) => {
      finish();
      if (!p.url) {
        status.textContent = 'Não há dados para exportar neste período.';
        return;
      }
      const url = new URL(p.url, location.origin);
      if (url.origin !== location.origin) {
        status.textContent = 'O arquivo retornado não é válido.';
        return;
      }
      const link = document.createElement('a');
      link.href = url.href;
      link.textContent = 'Baixar auditoria gerada';
      status.replaceChildren(link);
    });
  }
  for (const input of document.querySelectorAll('[id^="sup-audit-"]'))
    if (input.tagName === 'INPUT')
      input.addEventListener(
        'input',
        () =>
          (status.textContent = 'Período alterado. Exporte novamente para gerar outro arquivo.'),
      );
  for (const button of document.querySelectorAll('[data-period-prefix="sup-audit-"]'))
    button.addEventListener('click', () => {
      const now = new Date(),
        end = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())),
        start = new Date(end.getTime() - (Number(button.dataset.periodDays) - 1) * 86400000);
      get('sup-audit-start').value = start.toISOString().slice(0, 10);
      get('sup-audit-end').value = end.toISOString().slice(0, 10);
      get('sup-audit-end').dispatchEvent(new Event('input', { bubbles: true }));
    });
  socket.on('operation_error', (e) => {
    if (!['bi-loginstoxlsx', 'bi-blocktoxls'].includes(e.event)) return;
    finish();
    status.textContent = e.message || 'Não foi possível gerar a auditoria.';
  });
  socket.on('disconnect', () => {
    finish();
    status.textContent = 'Sem conexão. Aguarde para exportar.';
  });
  socket.on('connect', controls);
  window.addEventListener('pagehide', () => clearTimeout(timer));
  controls();
})();
