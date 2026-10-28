(function () {
  'use strict';
  function attach(
    socket,
    { events = ['bi-atendein', 'sentinel_clients_queue'], guardActions = true } = {},
  ) {
    const host = document.querySelector('.op-topbar');
    if (!host || host.querySelector('.op-connection')) return;
    const status = document.createElement('span');
    status.className = 'op-connection';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const slot = host.querySelector('[data-account-connection]');
    if (slot) slot.append(status);
    else host.insertBefore(status, document.getElementById('op-account-host'));
    status.classList.add('op-connection-dot');
    const detail = document.createElement('span');
    detail.className = 'op-connection-detail';
    status.append(detail);
    const needed = new Set(events);
    let pending = new Set(needed),
      ready = !needed.size,
      last = '';
    const actions =
      '#sendMessageButton,#buttonSendAudio,#attachMediaButton,#filaButton,#inputClient,#buttonTransfer,#closeChatButton,#callInputMobile,#endChatButton,#transferAgentButton';
    function render() {
      const offline = !socket.connected;
      status.dataset.state = offline ? 'offline' : ready ? 'online' : 'syncing';
      detail.textContent = offline
        ? 'Sem conexão · aguardando reconexão'
        : ready
          ? 'Conectado · atualizado às ' + last
          : 'Conectado · atualizando conversas e fila…';
      if (offline && last) detail.textContent = 'Sem conexão · última atualização ' + last;
      status.title = detail.textContent;
      status.setAttribute('aria-label', detail.textContent);
      document.body.dataset.connectionReady = String(!offline && ready);
      const dot = host.querySelector('[data-account-dot]');
      if (dot) dot.dataset.state = status.dataset.state;
      const trigger = host.querySelector('.lm-account-trigger');
      if (trigger) trigger.setAttribute('aria-label', 'Menu da conta · ' + detail.textContent);
    }
    socket.on('connect', () => {
      pending = new Set(needed);
      ready = !needed.size;
      last = new Date().toLocaleTimeString('pt-BR');
      render();
    });
    socket.on('disconnect', () => {
      ready = false;
      render();
    });
    for (const event of needed)
      socket.on(event, () => {
        if (!socket.connected) return;
        pending.delete(event);
        if (!pending.size) {
          ready = true;
          last = new Date().toLocaleTimeString('pt-BR');
        }
        render();
      });
    document.addEventListener(
      'click',
      (event) => {
        if (guardActions && (!socket.connected || !ready) && event.target.closest(actions)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          window.LMHeader?.openAccount?.();
          status.focus();
        }
      },
      true,
    );
    status.tabIndex = 0;
    render();
  }
  window.LMConnection = { attach };
})();
