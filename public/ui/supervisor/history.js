(function () {
  'use strict';
  function safeUrl(value) {
    try {
      const url = new URL(String(value), location.origin);
      return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
    } catch (_) {
      return null;
    }
  }
  function render(contacts, logs, area) {
    const parent = document.getElementById(area);
    if (!parent) return;
    parent.replaceChildren();
    parent.classList.add('sup-history', 'lm-conversation');
    const legend = document.createElement('p');
    legend.className = 'sup-history-timezone';
    legend.textContent =
      'Horários das mensagens: ' +
      Intl.DateTimeFormat().resolvedOptions().timeZone +
      ' (fuso deste navegador).';
    parent.append(legend);
    let previousDate = '';
    for (const original of logs) {
      const item = { ...original };
      if (typeof item.msgtext === 'string' && item.msgtext.includes('filemanager.gupshup.io')) {
        try {
          const media = JSON.parse(item.msgtext);
          if (media.file) {
            item.msgurl = media.file;
            item.msgtype = 'document';
            item.msgtext = '';
          }
        } catch (_) {
          /* Keep ordinary text if it is not a media object. */
        }
      }
      const date = new Date(item.recordedAt || item.dt);
      const valid = Number.isFinite(date.getTime());
      const day = valid ? date.toLocaleDateString('pt-BR') : 'Data não disponível';
      if (day !== previousDate) {
        const divider = document.createElement('div');
        divider.className = 'sup-history-day';
        divider.textContent = day;
        parent.append(divider);
        previousDate = day;
      }
      const url = safeUrl(item.msgurl);
      const author =
        item.msgdir === 'o'
          ? item.fromname || 'Equipe'
          : contacts[0]?.mobile || item.fromname || 'Contato';
      const text = ['chat', 'transfer'].includes(item.msgtype)
        ? item.msgtext
        : item.msgcaption || (!url ? item.msgtext : '');
      parent.append(
        window.LMBubbles.element({
          direction: item.msgdir === 'o' ? 'out' : 'in',
          type: item.msgtype,
          text: text || '',
          url: url || '',
          caption: item.msgcaption || '',
          time: valid
            ? date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
            : '—',
          dateTime: valid ? date.toISOString() : undefined,
          author,
          ack: item.ack,
        }),
      );
    }
    if (!logs.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Nenhuma mensagem disponível para este atendimento.';
      parent.append(empty);
    }
  }
  window.LMHistory = Object.freeze({ render });
})();
