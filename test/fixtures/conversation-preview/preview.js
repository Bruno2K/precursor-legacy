(function () {
  'use strict';
  const get = (id) => document.getElementById(id),
    owned = new Set(),
    original = window.LMSecurity.safeUrl;
  // Only blob URLs created by this isolated preview can enter the real renderers.
  window.LMSecurity.safeUrl = (value) =>
    owned.has(value) ? window.LMSecurity.escapeText(value) : original(value);
  function release() {
    for (const url of owned) URL.revokeObjectURL(url);
    owned.clear();
  }
  function add(kind, value, caption = '', direction = get('sim-side').value) {
    const time = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      name = direction === 'out' ? 'Você · simulação' : 'Contato fictício',
      side = direction === 'out' ? 'Right' : 'Left';
    let markup;
    if (kind === 'text') markup = window.LMMessageRenderers['message' + side](value, time, 0, name);
    else if (kind === 'image')
      markup = window.LMMessageRenderers['messageImage' + side](value, caption, time, 0, name);
    else if (kind === 'audio')
      markup = window.LMMessageRenderers['messageAudio' + side](value, caption, time, name);
    else markup = window.LMMessageRenderers['messageAttach' + side](value, caption, time, name);
    get('sim-messages').querySelector('.sim-empty')?.remove();
    get('sim-messages').insertAdjacentHTML('beforeend', markup);
    const bubble = get('sim-messages').lastElementChild;
    bubble.querySelectorAll('a').forEach((a) => (a.rel = 'noopener noreferrer'));
    get('sim-messages').scrollTop = get('sim-messages').scrollHeight;
    get('sim-status').textContent =
      'Adicionado apenas à simulação. Nada foi enviado ou gravado no banco.';
  }
  get('sim-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = get('sim-text').value.trim();
    if (!text) return;
    add('text', text);
    get('sim-text').value = '';
    get('sim-text').focus();
  });
  get('sim-text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      get('sim-form').requestSubmit();
    }
  });
  get('sim-attach').addEventListener('click', () => get('sim-file').click());
  get('sim-file').addEventListener('change', () => {
    const file = get('sim-file').files[0];
    if (!file) return;
    if (
      !/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type) &&
      !file.type.startsWith('audio/') &&
      file.type !== 'application/pdf'
    ) {
      get('sim-status').textContent =
        'Para este teste, escolha uma imagem PNG, JPEG, WebP, GIF ou AVIF, um PDF ou um áudio.';
      get('sim-file').value = '';
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      get('sim-status').textContent = 'Escolha um arquivo de até 25 MB para a simulação.';
      get('sim-file').value = '';
      return;
    }
    const url = URL.createObjectURL(file);
    owned.add(url);
    const kind =
      file.type.startsWith('image/') && !file.type.includes('svg')
        ? 'image'
        : file.type.startsWith('audio/')
          ? 'audio'
          : 'document';
    add(kind, url, file.name);
    get('sim-file').value = '';
  });
  get('sim-clear').addEventListener('click', () => {
    get('sim-messages').replaceChildren();
    release();
    const empty = document.createElement('p');
    empty.className = 'sim-empty';
    empty.textContent = 'Digite uma mensagem ou anexe imagem, PDF ou áudio para testar os balões.';
    get('sim-messages').append(empty);
    get('sim-status').textContent = 'Conversa simulada limpa.';
  });
  get('sim-examples').addEventListener('click', () => {
    add('text', 'Olá! Gostaria de saber como posso ajudar.', '', 'in');
    add('text', 'Olá! Vou compartilhar algumas informações para você conferir.', '', 'out');
    add('image', new URL('sample.svg', location.href).href, 'Imagem de exemplo', 'in');
    add('document', new URL('sample.pdf', location.href).href, 'Documento de teste.pdf', 'out');
    add('audio', new URL('sample.wav', location.href).href, 'Áudio de exemplo', 'in');
  });
  window.addEventListener('pagehide', release);
  window.LMTheme?.sync();
  get('sim-clear').click();
})();
