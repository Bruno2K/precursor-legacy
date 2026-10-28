(function () {
  'use strict';
  const get = (id) => document.getElementById(id),
    $ = window.jQuery;
  const palette = window.LMChatPalette;
  let socket,
    replies = [],
    loaded = false,
    candidate = palette.get(),
    editorOpen = false,
    paletteOpen = false,
    loadTimer;
  function status(root, message, error = false) {
    const node = root.querySelector('[data-preference-status]');
    node.textContent = message;
    node.dataset.error = String(error);
  }
  function busy(root, value) {
    root.dataset.pending = String(value);
    root.setAttribute('aria-busy', String(value));
    root.querySelectorAll('input,textarea,button').forEach((node) => {
      node.disabled = value;
    });
  }
  function command(event, payload, root, confirmed) {
    if (root.dataset.pending === 'true') return;
    if (!socket?.connected) {
      status(root, 'Sem conexão. Aguarde a reconexão para salvar.', true);
      return;
    }
    const previous = document.activeElement;
    busy(root, true);
    status(root, 'Aguardando confirmação do servidor…');
    socket.timeout(30000).emit(event, payload, (error, result) => {
      busy(root, false);
      if (error || !result?.ok) {
        status(
          root,
          error
            ? 'Resultado não confirmado. Confira as preferências ao reabrir antes de repetir.'
            : result?.message || 'Não foi possível salvar. Seu preenchimento foi mantido.',
          true,
        );
        previous?.focus();
        return;
      }
      confirmed();
      $(root).fadeOut('fast');
    });
  }
  const theme = get('editThemeModal'),
    editor = get('editAnswerModal');
  // Browsers may reveal only the caret of a textarea when tabbing. Keep the
  // complete field and its focus outline inside the scrolling editor instead.
  const replyFields = editor.querySelector('.modal-fields');
  replyFields.addEventListener('focusin', (event) => {
    if (!event.target.matches('textarea')) return;
    const viewport = replyFields.getBoundingClientRect();
    const field = event.target.getBoundingClientRect();
    const inset = 8;
    if (field.bottom > viewport.bottom - inset)
      replyFields.scrollTop += field.bottom - viewport.bottom + inset;
    else if (field.top < viewport.top + inset)
      replyFields.scrollTop -= viewport.top + inset - field.top;
  });
  function preview() {
    palette.tokens(get('op-palette-preview'), candidate);
    theme.querySelectorAll('[data-palette]').forEach((button) => {
      const selected = button.dataset.palette === candidate;
      button.setAttribute('aria-pressed', String(selected));
      button.querySelector('small').textContent = selected ? 'Selecionada' : 'Selecionar';
    });
    get('palette-name').textContent = palette.palettes.find((item) => item.id === candidate).name;
  }
  const options = get('palette-options');
  for (const item of palette.palettes) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'op-palette-option';
    button.dataset.palette = item.id;
    palette.tokens(button, item.id);
    const swatch = document.createElement('span');
    swatch.className = 'op-palette-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    const name = document.createElement('strong');
    name.textContent = item.name;
    const state = document.createElement('small');
    button.append(swatch, name, state);
    button.addEventListener('click', () => {
      candidate = item.id;
      preview();
    });
    options.append(button);
  }
  get('buttonThemeEdit').addEventListener('click', () => {
    candidate = palette.get();
    preview();
    status(theme, '');
    paletteOpen = true;
    $(theme).fadeIn('fast');
  });
  get('applyThemeButton').addEventListener('click', () =>
    command('upd_theme', { tema: candidate }, theme, () => {
      palette.apply(candidate);
      sessionStorage.setItem('tema', candidate);
      paletteOpen = false;
    }),
  );
  get('buttonThemeCancel').addEventListener('click', () => {
    paletteOpen = false;
  });
  const decode = (value) =>
    String(value || '').replace(/&#x([a-f0-9]+);/gi, (_, code) => {
      const point = parseInt(code, 16);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
    });
  function addReply(text = '') {
    const field = document.createElement('div');
    field.className = 'field op-reply-field';
    const label = document.createElement('label'),
      textarea = document.createElement('textarea'),
      remove = document.createElement('button');
    textarea.className = 'modal-input2';
    textarea.maxLength = 2000;
    textarea.rows = 3;
    textarea.value = text;
    textarea.placeholder = 'Escreva a resposta';
    remove.type = 'button';
    remove.className = 'op-reply-remove';
    remove.textContent = 'Remover';
    field.append(label, remove, textarea);
    replyFields.append(field);
    remove.addEventListener('click', () => {
      field.remove();
      if (!replyFields.children.length) addReply();
      renumber();
      replyFields.querySelector('textarea')?.focus();
    });
    renumber();
    return textarea;
  }
  function renumber() {
    [...replyFields.children].forEach((field, index) => {
      const id = 'questioInput' + (index + 1);
      field.querySelector('textarea').id = id;
      field.querySelector('label').htmlFor = id;
      field.querySelector('label').textContent = 'Resposta ' + (index + 1);
      field.querySelector('button').setAttribute('aria-label', 'Remover resposta ' + (index + 1));
    });
  }
  function hydrate() {
    replyFields.replaceChildren();
    const visible = replies.map((item) => decode(item.message)).filter((text) => text.trim());
    (visible.length ? visible : ['']).forEach(addReply);
  }
  get('add-quick-reply').addEventListener('click', () => addReply().focus());
  hydrate();
  function openEditor() {
    if (!socket) return;
    hydrate();
    window.LMForms.clear(editor);
    status(editor, loaded ? '' : 'Carregando suas respostas…');
    editorOpen = true;
    editor.querySelectorAll('textarea').forEach((node) => (node.disabled = !loaded));
    get('editQuestionsButton').disabled = !loaded;
    get('add-quick-reply').disabled = !loaded;
    if (!loaded) {
      clearTimeout(loadTimer);
      loadTimer = setTimeout(
        () =>
          status(
            editor,
            'Não foi possível carregar suas respostas. Feche e reabra o editor para tentar novamente.',
            true,
          ),
        10000,
      );
      socket.emit('bi-questions', {});
    }
    $(editor).fadeIn('fast');
  }
  get('buttonResponseEdit').addEventListener('click', openEditor);
  get('op-configure-replies').addEventListener('click', openEditor);
  get('editQuestionsButton').addEventListener('click', () => {
    const questions = [...replyFields.querySelectorAll('textarea')]
      .map((field) => ({ message: field.value.trim() }))
      .filter((item) => item.message);
    const issues = questions.flatMap((item, index) =>
      item.message.length > 2000
        ? [['questioInput' + (index + 1), 'Use até 2000 caracteres nesta resposta.']]
        : [],
    );
    if (!window.LMForms.validate(editor, issues)) return;
    command('ins-questions', { questions }, editor, () => {
      editorOpen = false;
      socket.emit('bi-questions', {});
    });
  });
  function insert(text) {
    const input = get('messageInputBox');
    if (input.disabled) {
      status(get('op-support'), 'Selecione uma conversa para usar a resposta.', true);
      return;
    }
    const next = input.value ? input.value.replace(/\s+$/, '') + '\n\n' + text : text;
    if (next.length > 4096) {
      status(
        get('op-support'),
        'A resposta ultrapassaria o limite da mensagem. Revise o rascunho antes de inserir.',
        true,
      );
      return;
    }
    input.value = next;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    status(get('op-support'), 'Resposta adicionada ao rascunho. Revise antes de enviar.');
    document.querySelector('[data-details-close]')?.click();
    input.focus();
  }
  window.LMPreferences = {
    attach(value) {
      socket = value;
      ['upd_theme', 'ins-questions', 'bi-questions'].forEach((event) =>
        socket.lmInlineErrors.add(event),
      );
      socket.on('operation_error', (error) => {
        if (error.event === 'bi-questions' && editorOpen) {
          clearTimeout(loadTimer);
          status(editor, error.message || 'Não foi possível carregar suas respostas.', true);
        }
      });
      socket.on('bi-questions', (payload) => {
        clearTimeout(loadTimer);
        const first = !loaded;
        loaded = true;
        replies = Array.isArray(payload?.questions) ? payload.questions : [];
        if (first && editorOpen) {
          hydrate();
          editor.querySelectorAll('textarea').forEach((node) => (node.disabled = false));
          get('editQuestionsButton').disabled = false;
          get('add-quick-reply').disabled = false;
          status(editor, '');
        }
        const group = get('questionsGroup');
        group.replaceChildren();
        for (const reply of replies) {
          const text = decode(reply.message);
          if (!text.trim()) continue;
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'chat-info-group-buttons';
          button.textContent = text;
          button.addEventListener('click', () => insert(text));
          group.append(button);
        }
        get('op-reply-count').textContent = group.children.length + ' de 5 respostas';
        document.querySelector('.op-replies-empty').hidden = group.children.length > 0;
      });
    },
    isPending: () => theme.dataset.pending === 'true' || editor.dataset.pending === 'true',
    isEditing: () => editorOpen || paletteOpen,
  };
  document.querySelector('.op-replies-empty').hidden = true;
  document.addEventListener(
    'click',
    (event) => {
      const root = event.target.closest('.modal');
      if (root?.dataset.pending === 'true' && event.target.closest('.close,.close-icon')) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
})();
