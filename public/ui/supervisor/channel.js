(function () {
  'use strict';
  const labels = {
    disconnected: 'Desconectado',
    connecting: 'Conectando…',
    reconnecting: 'Reconectando…',
    qr: 'Aguardando leitura do QR code',
    connected: 'Conectado',
    wrong_number: 'Número diferente do configurado',
    managed_by_broker: 'Conexão gerenciada pela Ótima',
  };
  const status = document.getElementById('channel-status');
  const image = document.getElementById('channel-qr');
  const placeholder = document.getElementById('channel-placeholder');
  const notice = document.getElementById('channel-notice');
  const connect = document.getElementById('channel-connect');
  const disconnect = document.getElementById('channel-disconnect');
  let timer,
    expiryTimer,
    version = 0,
    paused = false,
    busy = false;
  async function request(operation) {
    const response = await fetch('/api/messaging-channel' + (operation ? '/' + operation : ''), {
      method: operation ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (response.status === 401) {
      location.href = '/supervisor/';
      throw Error('Sessão encerrada.');
    }
    if (response.status === 403) throw Error('Somente a gestão pode acessar a conexão.');
    const result = await response.json();
    if (!response.ok) throw Error(result.message || 'Não foi possível consultar a conexão.');
    return result;
  }
  function clearQR() {
    clearTimeout(expiryTimer);
    image.hidden = true;
    image.removeAttribute('src');
    placeholder.hidden = false;
  }
  function render(data) {
    if (data.readiness) {
      document.getElementById('channel-setup').textContent = data.readiness.configured
        ? 'Configuração preenchida. A conexão e o envio ainda precisam ser testados.'
        : 'Preparação pendente. Peça ao responsável pela instalação para resolver os itens abaixo.';
      const list = document.getElementById('channel-checks');
      list.replaceChildren();
      for (const check of data.readiness.checks.filter((item) => !item.ok)) {
        const item = document.createElement('li');
        item.textContent = check.message;
        list.appendChild(item);
      }
    }
    clearTimeout(expiryTimer);
    status.textContent = labels[data.state] || 'Indisponível';
    document.getElementById('channel-dot').dataset.connected = String(data.state === 'connected');
    document.getElementById('channel-number').textContent = data.number || '—';
    document.getElementById('channel-provider').textContent =
      data.provider === 'baileys' ? 'WhatsApp Web · Baileys' : 'Ótima';
    const qr =
      typeof data.qr === 'string' &&
      data.qr.startsWith('data:image/png;base64,') &&
      data.qrExpiresAt > Date.now();
    image.hidden = !qr;
    if (qr) {
      image.src = data.qr;
      expiryTimer = setTimeout(
        () => {
          clearQR();
          placeholder.textContent = 'QR expirado. Aguarde a atualização da conexão.';
        },
        Math.max(0, data.qrExpiresAt - Date.now()),
      );
    } else image.removeAttribute('src');
    placeholder.hidden = !!qr;
    placeholder.textContent =
      data.state === 'connected'
        ? 'WhatsApp vinculado'
        : data.provider !== 'baileys'
          ? 'Este servidor utiliza o broker Ótima.'
          : 'Clique em conectar para gerar o QR code.';
    connect.disabled =
      busy ||
      data.provider !== 'baileys' ||
      ['connected', 'connecting', 'qr', 'reconnecting'].includes(data.state);
    disconnect.disabled = busy || data.provider !== 'baileys';
    notice.textContent =
      data.error === 'NUMBER_MISMATCH'
        ? 'Desvincule e conecte o número definido em CCS_MOBILE.'
        : data.error === 'LOGGED_OUT'
          ? 'O dispositivo foi desvinculado. Conecte novamente.'
          : data.error
            ? 'A conexão precisa de atenção. Desvincule e tente novamente.'
            : data.sendsEnabled === false
              ? 'Envios desativados no servidor.'
              : '';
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
      notice.textContent = error.message;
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
      ++version;
      clearTimeout(timer);
      clearQR();
      busy = true;
      connect.disabled = disconnect.disabled = true;
      try {
        render(await request(operation));
      } catch (error) {
        notice.textContent = error.message;
      } finally {
        busy = false;
        refresh();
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
