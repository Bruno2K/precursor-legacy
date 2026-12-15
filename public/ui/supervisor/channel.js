(function () {
  'use strict';
  const labels = {
    disconnected: 'Desconectado',
    connecting: 'Conectando…',
    reconnecting: 'Reconectando…',
    qr: 'Aguardando leitura do QR code',
    connected: '✓ Conectado',
    managed_by_broker: 'Conexão gerenciada pela Ótima',
  };
  const denied = 'Somente a gestão pode acessar a conexão.';
  const expiredQR = 'O QR code expirou. Aguarde a atualização da conexão.';
  const status = document.getElementById('channel-status');
  const dot = document.getElementById('channel-dot');
  const provider = document.getElementById('channel-provider');
  const number = document.getElementById('channel-number');
  const setup = document.getElementById('channel-setup');
  const checks = document.getElementById('channel-checks');
  const qrPanel = document.getElementById('channel-qr-panel');
  const image = document.getElementById('channel-qr');
  const placeholder = document.getElementById('channel-placeholder');
  const actionFeedback = document.getElementById('channel-action-feedback');
  const notice = document.getElementById('channel-notice');
  const connect = document.getElementById('channel-connect');
  const disconnect = document.getElementById('channel-disconnect');
  let timer,
    expiryTimer,
    version = 0,
    paused = false,
    busy = false;
  async function request(operation) {
    const fallback = operation
      ? 'Não foi possível concluir a ação. Tente novamente.'
      : 'Não foi possível consultar a conexão.';
    const response = await fetch('/api/messaging-channel' + (operation ? '/' + operation : ''), {
      method: operation ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    }).catch(() => {
      throw Error(fallback);
    });
    if (response.status === 401) {
      location.href = '/supervisor/';
      throw Error('Sessão encerrada.');
    }
    if (response.status === 403) throw Error(denied);
    const result = await response.json().catch(() => {
      throw Error(fallback);
    });
    if (!response.ok) throw Error(result.message || fallback);
    return result;
  }
  function clearQR() {
    clearTimeout(expiryTimer);
    qrPanel.hidden = image.hidden = true;
    image.removeAttribute('src');
  }
  function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }
  function nextStep(data, hasQR) {
    if (hasQR) {
      return 'No celular, abra WhatsApp → Aparelhos conectados → Conectar um aparelho e escaneie o QR code abaixo.';
    }
    if (data.provider !== 'baileys') {
      return 'Para ativar o canal ou verificar o vínculo, fale com o responsável pela instalação ou com a Ótima.';
    }
    if (data.error === 'LOGGED_OUT') {
      return 'O dispositivo foi desvinculado. Use Conectar WhatsApp para vinculá-lo novamente.';
    }
    if (data.error) return 'A conexão precisa de atenção. Desvincule e tente conectar novamente.';
    switch (data.state) {
      case 'connected':
        return 'O dispositivo está vinculado.';
      case 'connecting':
      case 'reconnecting':
        return 'Aguarde a atualização do estado da conexão.';
      case 'qr':
        return data.qrExpiresAt <= Date.now()
          ? expiredQR
          : 'Aguarde a disponibilização do QR code.';
      case 'disconnected':
        return 'Use Conectar WhatsApp para gerar o QR code de vinculação.';
      default:
        return 'Aguarde a próxima atualização do estado da conexão.';
    }
  }
  function render(data) {
    if (data.readiness) {
      setText(
        setup,
        data.readiness.configured
          ? 'Configuração preenchida. Consulte as orientações para testar a conexão e o envio.'
          : 'Preparação pendente. Peça ao responsável pela instalação para resolver os itens abaixo.',
      );
      const pending = data.readiness.checks.filter((item) => !item.ok);
      if (
        checks.children.length !== pending.length ||
        pending.some((item, index) => checks.children[index].textContent !== item.message)
      ) {
        const items = pending.map((check) => {
          const item = document.createElement('li');
          item.textContent = check.message;
          return item;
        });
        checks.replaceChildren(...items);
      }
    }
    setText(status, labels[data.state] || 'Indisponível');
    dot.dataset.connected = String(data.state === 'connected');
    setText(number, data.number || '—');
    setText(provider, data.provider === 'baileys' ? 'WhatsApp Web · Baileys' : 'Ótima');
    const qr =
      typeof data.qr === 'string' &&
      data.qr.startsWith('data:image/png;base64,') &&
      data.qrExpiresAt > Date.now();
    clearTimeout(expiryTimer);
    if (qr) {
      if (image.getAttribute('src') !== data.qr) image.src = data.qr;
      qrPanel.hidden = image.hidden = false;
      expiryTimer = setTimeout(
        () => {
          clearQR();
          setText(placeholder, expiredQR);
        },
        Math.max(0, data.qrExpiresAt - Date.now()),
      );
    } else clearQR();
    setText(placeholder, nextStep(data, qr));
    connect.disabled =
      busy ||
      data.provider !== 'baileys' ||
      ['connected', 'connecting', 'qr', 'reconnecting'].includes(data.state);
    disconnect.disabled = busy || data.provider !== 'baileys';
    setText(notice, data.sendsEnabled === false ? 'Envios desativados no servidor.' : '');
  }
  async function refresh() {
    clearTimeout(timer);
    if (paused) return;
    if (document.hidden || busy) {
      timer = setTimeout(refresh, 3000);
      return;
    }
    const current = ++version;
    try {
      const data = await request();
      if (current !== version || paused) return;
      render(data);
    } catch (error) {
      if (current !== version || paused) return;
      setText(status, 'Consulta indisponível');
      dot.dataset.connected = 'false';
      setText(provider, '—');
      setText(number, '—');
      setText(
        placeholder,
        error.message === denied
          ? 'Volte a Regras da clínica.'
          : 'Aguarde uma nova consulta do estado da conexão.',
      );
      setText(setup, 'Não foi possível consultar a configuração.');
      checks.replaceChildren();
      setText(notice, error.message);
      clearQR();
      connect.disabled = disconnect.disabled = true;
    }
    if (!paused) timer = setTimeout(refresh, 3000);
  }
  for (const [button, operation] of [
    [connect, 'connect'],
    [disconnect, 'disconnect'],
  ])
    button.addEventListener('click', async () => {
      if (
        operation === 'disconnect' &&
        !window.confirm('Desvincular este WhatsApp? Será necessário escanear um novo QR code.')
      )
        return;
      const restoreFocus = document.activeElement === button;
      const current = ++version;
      clearTimeout(timer);
      clearQR();
      busy = true;
      setText(
        placeholder,
        operation === 'connect' ? 'Solicitando conexão…' : 'Solicitando desvinculação…',
      );
      setText(actionFeedback, '');
      connect.disabled = disconnect.disabled = true;
      try {
        const data = await request(operation);
        if (current === version && !paused) render(data);
      } catch (error) {
        if (!paused) setText(actionFeedback, error.message);
      } finally {
        busy = false;
        await refresh();
        if (!paused && restoreFocus && document.activeElement === document.body) {
          (button.disabled ? status : button).focus();
        }
      }
    });
  window.addEventListener('pagehide', () => {
    paused = true;
    ++version;
    clearTimeout(timer);
    clearQR();
  });
  window.addEventListener('pageshow', () => {
    paused = false;
    refresh();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      ++version;
      clearTimeout(timer);
      clearQR();
    } else refresh();
  });
  refresh();
})();
