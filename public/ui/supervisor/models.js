(function () {
  'use strict';
  const get = (id) => document.getElementById(id),
    $ = window.jQuery;
  const socket = window.LMTransport.getSocket();
  const rows = new Map();
  const savedPreview = get('model-preview');
  savedPreview.addEventListener('hidden.bs.modal', () => {
    const image = savedPreview.querySelector('img');
    image.removeAttribute('src');
    image.hidden = true;
  });

  let previewUrl;
  const preview = document.createElement('img');
  preview.id = 'sup-template-preview-image';
  preview.alt = 'Prévia da imagem do modelo';
  preview.hidden = true;
  get('sup-template-preview-text').before(preview);
  function updatePreview() {
    get('sup-template-preview-text').textContent =
      get('texto_template').value || 'A mensagem aparecerá aqui enquanto você escreve.';
  }
  function clearPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    preview.removeAttribute('src');
    preview.hidden = true;
    updatePreview();
  }
  get('texto_template').addEventListener('input', updatePreview);
  get('modal-default').addEventListener('hidden.bs.modal', clearPreview);
  window.addEventListener('pagehide', clearPreview);

  let selected,
    page = 0,
    loaded = false,
    listState = 'loading';
  get('lboperador').textContent = sessionStorage.getItem('fkname') || 'Supervisor';
  socket.lmInlineErrors ||= new Set();
  socket.lmInlineErrors.add('list_template');
  const button = (text, action, item, danger = false) => {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'btn ' + (danger ? 'btn-danger' : 'btn-default');
    node.textContent = text;
    node.dataset.action = action;
    node.dataset.id = item.id;
    node.setAttribute('aria-label', text + ': ' + item.nome_template);
    return node;
  };
  const library = get('model-library');
  const search = get('model-search');
  const results = get('model-results-status');
  const retry = get('model-retry');
  function showListStatus(count, term) {
    retry.hidden = listState !== 'error';
    if (listState === 'error') {
      results.textContent = loaded
        ? 'Não foi possível atualizar os modelos. A lista anterior continua disponível.'
        : 'Não foi possível carregar os modelos.';
    } else if (listState === 'loading') {
      results.textContent = loaded ? 'Atualizando modelos…' : 'Carregando mensagens…';
    } else {
      results.textContent = count
        ? count === 1
          ? '1 modelo'
          : count + ' modelos'
        : term
          ? 'Nenhum modelo corresponde à busca.'
          : 'Nenhum modelo cadastrado.';
    }
  }
  function listFailed() {
    listState = 'error';
    showListStatus();
  }
  function requestList() {
    if (!socket.connected) {
      listFailed();
      return;
    }
    if (document.activeElement === retry) search.focus();
    listState = 'loading';
    showListStatus();
    socket.emit('list_template');
  }
  socket.on('connect', requestList);
  socket.on('disconnect', listFailed);
  socket.on('connect_error', listFailed);
  socket.on('operation_error', ({ event } = {}) => {
    if (event === 'list_template') listFailed();
  });
  retry.addEventListener('click', requestList);
  function draw() {
    const term = search.value.trim().toLocaleLowerCase('pt-BR');
    const filtered = [...rows.values()].filter(
      ({ nome_template, codigo_template, texto_template }) =>
        [nome_template, codigo_template, texto_template]
          .join(' ')
          .toLocaleLowerCase('pt-BR')
          .includes(term),
    );
    const total = Math.max(1, Math.ceil(filtered.length / 10));
    page = Math.min(page, total - 1);
    library.replaceChildren();
    for (const item of filtered.slice(page * 10, page * 10 + 10)) {
      const card = document.createElement('li');
      const title = document.createElement('h3');
      title.textContent = item.nome_template;
      title.tabIndex = -1;
      const code = document.createElement('p');
      code.className = 'message-code';
      code.textContent = item.codigo_template || 'Sem código vinculado';
      const excerpt = document.createElement('p');
      excerpt.className = 'message-sample';
      excerpt.textContent = item.texto_template;
      const actions = document.createElement('div');
      actions.className = 'lm-record-actions';
      const extra = button('Mais dados', 'details', item);
      extra.setAttribute('aria-expanded', 'false');
      actions.append(
        button('Ver prévia', 'preview', item),
        button('Vincular código', 'code', item),
        extra,
        button('Excluir', 'delete', item, true),
      );
      card.append(title, code, excerpt, actions);
      library.append(card);
    }
    showListStatus(filtered.length, term);
    get('model-prev').disabled = page === 0;
    get('model-next').disabled = page + 1 === total;
    get('model-pages').hidden = total === 1;
    get('model-page').textContent = 'Página ' + (page + 1) + ' de ' + total;
  }
  search.addEventListener('input', () => {
    page = 0;
    draw();
  });
  function changePage(offset) {
    page += offset;
    draw();
    library.querySelector('h3')?.focus();
  }
  get('model-prev').addEventListener('click', () => changePage(-1));
  get('model-next').addEventListener('click', () => changePage(1));
  socket.on('list_template', (payload) => {
    if (!Array.isArray(payload)) {
      listFailed();
      return;
    }
    loaded = true;
    listState = 'ready';
    const active = library.contains(document.activeElement) ? document.activeElement.dataset : null;
    rows.clear();
    payload.forEach((item) => rows.set(String(item.id), item));
    draw();
    if (active) {
      const replacement = [...library.querySelectorAll('button')].find(
        ({ dataset }) => dataset.id === active.id && dataset.action === active.action,
      );
      (replacement || search).focus();
    }
  });
  library.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    selected = rows.get(target.dataset.id);
    if (!selected) return;
    if (target.dataset.action === 'preview') {
      get('model-preview-name').textContent = selected.nome_template;
      savedPreview.querySelector('.sup-saved-preview-text').textContent =
        selected.texto_template || '';
      const image = savedPreview.querySelector('img');
      const href = selected.image_template && window.LMSecurity.safeUrl(selected.image_template);
      image.hidden = !href;
      if (href) image.src = href;
      else image.removeAttribute('src');
      $('#model-preview').modal('show');
    } else if (target.dataset.action === 'details') {
      const card = target.closest('li');
      const previous = card.querySelector('[data-model-detail]');
      if (previous) {
        previous.remove();
        target.textContent = 'Mais dados';
        target.setAttribute('aria-label', 'Mais dados: ' + selected.nome_template);
        target.setAttribute('aria-expanded', 'false');
        return;
      }
      const details = window.LMRecords.details([
        ['Nome', selected.nome_template],
        ['Código do provedor', selected.codigo_template],
        ['Mensagem completa', selected.texto_template],
      ]);
      if (selected.image_template) {
        const href = window.LMSecurity.safeUrl(selected.image_template);
        if (href) {
          const link = document.createElement('a');
          link.href = selected.image_template;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = 'Abrir imagem do modelo';
          details.append(link);
        }
      }
      details.dataset.modelDetail = '';
      card.append(details);
      target.textContent = 'Ocultar dados';
      target.setAttribute('aria-label', 'Ocultar dados: ' + selected.nome_template);
      target.setAttribute('aria-expanded', 'true');
    } else if (target.dataset.action === 'code') {
      get('nome_template_uni').value = selected.nome_template;
      get('texto_template_uni').value = selected.texto_template;
      get('codigo_template_uni').value = selected.codigo_template || '';
      $('#modal-default-unique').modal('show');
    } else {
      get('model-delete-context').textContent =
        'Excluir o modelo “' +
        selected.nome_template +
        '”? Ele deixará de estar disponível para novas abordagens. Esta ação não pode ser desfeita pela plataforma.';
      $('#modal-default3').modal('show');
    }
  });
  get('atendenv').addEventListener('click', () => {
    ['nome_template', 'texto_template', 'imagem_template'].forEach((id) => (get(id).value = ''));
    get('file-chosen').textContent = 'Selecionar imagem';
    clearPreview();
    $('#modal-default').modal('show');
  });
  get('imagem_template').addEventListener('change', () => {
    const file = get('imagem_template').files[0];
    get('file-chosen').textContent = file?.name || 'Selecionar imagem';
    clearPreview();
    if (
      file &&
      ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) &&
      file.size <= 5 * 1024 * 1024
    ) {
      previewUrl = URL.createObjectURL(file);
      preview.src = previewUrl;
      preview.hidden = false;
    }
  });
  async function upload(file) {
    if (window.LMRuntime?.localTestMode)
      throw new Error(
        'No ambiente local, o envio de imagens ao serviço externo está desativado. A prévia funciona sem enviar o arquivo.',
      );
    const data = new FormData();
    data.append('inserirdoc', file);
    const response = await fetch('https://cdn.ubicuacloud.com/upload', {
      method: 'POST',
      body: data,
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error('Não foi possível carregar a imagem. Tente novamente.');
    const result = await response.json();
    if (!/^[a-zA-Z0-9_.-]{1,200}$/.test(result.hashfile || ''))
      throw new Error('O serviço não confirmou a imagem.');
    return 'https://cdn.ubicuacloud.com/file/' + result.hashfile;
  }
  get('registeratend').addEventListener('click', async () => {
    const root = get('modal-default');
    if (root.dataset.pending === 'true') return;
    const name = get('nome_template').value.trim(),
      text = get('texto_template').value.trim(),
      file = get('imagem_template').files[0];
    const issues = [];
    if (!name || name.length > 250)
      issues.push(['nome_template', 'Informe um nome com até 250 caracteres.']);
    if (!text || text.length > 16000)
      issues.push(['texto_template', 'Informe uma mensagem com até 16.000 caracteres.']);
    if (
      file &&
      (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) ||
        file.size > 5 * 1024 * 1024)
    )
      issues.push(['imagem_template', 'Use JPG, PNG, WebP ou GIF de até 5 MB.']);
    if (!window.LMForms.validate(root, issues)) return;
    let image;
    if (file) {
      const controls = [...root.querySelectorAll('input,textarea,button')].map((field) => [
        field,
        field.disabled,
      ]);
      root.dataset.pending = 'true';
      root.setAttribute('aria-busy', 'true');
      controls.forEach(([field]) => {
        field.disabled = true;
      });
      window.LMAdmin.status(root, 'Carregando imagem…');
      try {
        image = await upload(file);
      } catch (error) {
        window.LMAdmin.status(root, error.message || 'Falha ao carregar a imagem.', true);
        return;
      } finally {
        root.dataset.pending = 'false';
        root.removeAttribute('aria-busy');
        controls.forEach(([field, disabled]) => {
          field.disabled = disabled;
        });
        get('registeratend').focus();
      }
    }
    await window.LMAdmin.run(
      socket,
      'add_template',
      { nome_template: name, texto_template: text, image_template: image || null },
      'modal-default',
      'registeratend',
      requestList,
    );
  });
  get('registeratend-uni').addEventListener('click', () => {
    const code = get('codigo_template_uni').value.trim();
    if (
      !window.LMForms.validate(
        get('modal-default-unique'),
        !code || code.length > 250
          ? [['codigo_template_uni', 'Informe o código do provedor com até 250 caracteres.']]
          : [],
      )
    )
      return;
    window.LMAdmin.run(
      socket,
      'upd_template',
      { id: selected.id, codigo_template: code },
      'modal-default-unique',
      'registeratend-uni',
      requestList,
    );
  });
  get('confirmaenc').addEventListener('click', () =>
    window.LMAdmin.run(
      socket,
      'del_template',
      { id: selected.id },
      'modal-default3',
      'confirmaenc',
      requestList,
    ),
  );
})();
