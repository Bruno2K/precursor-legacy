(function () {
  'use strict';
  const input = document.getElementById('messageInputBox');
  if (!input) return;
  const user = sessionStorage.getItem('fkid');
  const prefix = 'lm:draft:' + user + ':';
  const memory = new Map();
  const ttl = 24 * 60 * 60 * 1000;
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith(prefix)) {
        try {
          const item = JSON.parse(localStorage.getItem(key));
          if (!item || Date.now() - item.updatedAt >= ttl || item.updatedAt > Date.now())
            localStorage.removeItem(key);
        } catch (_) {
          localStorage.removeItem(key);
        }
      }
  } catch (_) {
    /* Drafts still work in this tab when storage is unavailable. */
  }
  let current = '',
    busy = false,
    persistent = true;
  const state = document.getElementById('op-compose-status');
  const count = document.getElementById('op-compose-count');
  function notice(text) {
    if (state) state.textContent = text;
  }
  function resize() {
    input.style.height = 'auto';
    input.style.height = Math.min(160, Math.max(40, input.scrollHeight)) + 'px';
    if (count) count.textContent = input.value.length + '/4096';
  }
  function save() {
    resize();
    if (!user || !current) return;
    const value = { text: input.value, updatedAt: Date.now() };
    if (value.text) memory.set(current, value);
    else memory.delete(current);
    try {
      if (value.text) localStorage.setItem(current, JSON.stringify(value));
      else localStorage.removeItem(current);
      persistent = true;
    } catch (_) {
      persistent = false;
    }
    if (!busy)
      notice(
        value.text
          ? persistent
            ? 'Rascunho salvo neste navegador por até 24 horas.'
            : 'Rascunho apenas nesta aba. O navegador não permitiu salvá-lo.'
          : '',
      );
  }
  function select(mobile, protocol) {
    const next =
      user && mobile && protocol
        ? prefix + encodeURIComponent(mobile) + ':' + encodeURIComponent(protocol)
        : '';
    if (next === current) {
      resize();
      return;
    }
    save();
    current = next;
    let draft = memory.get(current);
    try {
      const raw = current && localStorage.getItem(current);
      if (raw) draft = JSON.parse(raw);
    } catch (_) {
      persistent = false;
    }
    const valid =
      draft &&
      typeof draft.text === 'string' &&
      draft.text.length <= 4096 &&
      Date.now() - draft.updatedAt < ttl &&
      draft.updatedAt <= Date.now();
    input.value = valid ? draft.text : '';
    if (!valid && current) {
      memory.delete(current);
      try {
        localStorage.removeItem(current);
      } catch (_) {
        /* Keep the editor available. */
      }
    }
    resize();
    notice(valid ? 'Rascunho recuperado para esta conversa.' : '');
  }
  function confirmed(mobile, protocol, snapshot) {
    const key = prefix + encodeURIComponent(mobile) + ':' + encodeURIComponent(protocol);
    let draft = memory.get(key);
    try {
      draft = JSON.parse(localStorage.getItem(key)) || draft;
    } catch (_) {
      /* Use this tab's draft. */
    }
    if (draft?.text === snapshot) {
      memory.delete(key);
      try {
        localStorage.removeItem(key);
      } catch (_) {
        /* Preserve other drafts. */
      }
    }
    if (current === key && input.value === snapshot) {
      input.value = '';
      resize();
    }
  }
  input.addEventListener('input', save);
  window.addEventListener('resize', resize);
  input.addEventListener('keydown', (event) => {
    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.repeat
    )
      return;
    event.preventDefault();
    document.getElementById('sendMessageButton').click();
  });
  window.addEventListener('pagehide', save);
  window.addEventListener('beforeunload', (event) => {
    if (!persistent && input.value.trim()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  window.LMComposer = {
    select,
    save,
    confirmed,
    resize,
    notice,
    clearUser() {
      current = '';
      input.value = '';
      memory.clear();
    },
    sending(value) {
      busy = value;
      const button = document.getElementById('sendMessageButton');
      button.setAttribute('aria-busy', String(value));
      button.setAttribute('aria-disabled', String(value));
      const label = button.querySelector('span');
      if (label) label.textContent = value ? 'Registrando…' : 'Enviar';
      if (value) notice('Registrando mensagem. Você pode continuar escrevendo.');
    },
  };
  resize();
})();
