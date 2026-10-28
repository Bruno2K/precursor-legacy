(function () {
  'use strict';
  const get = (id) => document.getElementById(id),
    $ = window.jQuery;
  const socket = window.LMTransport.getSocket();
  const rows = new Map();
  const savedPreview = document.createElement('div');
  savedPreview.className = 'modal fade';
  savedPreview.id = 'model-preview';
  savedPreview.tabIndex = -1;
  savedPreview.setAttribute('role', 'dialog');
  savedPreview.setAttribute('aria-labelledby', 'model-preview-title');
  savedPreview.innerHTML =
    '<div class="modal-dialog"><div class="modal-content"><div class="modal-header"><h2 class="modal-title" id="model-preview-title">Prévia do modelo</h2><button type="button" class="close" data-bs-dismiss="modal" aria-label="Fechar prévia">×</button></div><div class="modal-body"><p id="model-preview-name"></p><div class="sup-saved-preview"><img alt="Imagem do modelo" hidden><p class="sup-saved-preview-text"></p></div></div><div class="modal-footer"><button type="button" class="btn btn-default" data-bs-dismiss="modal">Fechar</button></div></div></div>';
  document.body.append(savedPreview);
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

  let selected, table;
  get('lboperador').textContent = sessionStorage.getItem('fkname') || 'Supervisor';
  socket.on('connect', () => socket.emit('list_template'));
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
  socket.on('list_template', (payload) => {
    if (!Array.isArray(payload)) return;
    rows.clear();
    payload.forEach((item) => rows.set(String(item.id), item));
    if (table) {
      table.clear().rows.add(payload).draw(false);
      return;
    }
    table = $('#tbodyNew').DataTable({
      data: payload,
      pageLength: 10,
      ordering: false,
      searching: true,
      layout: {
        topStart: null,
        topEnd: { search: { placeholder: 'Nome, código ou mensagem' } },
        bottomStart: 'info',
        bottomEnd: 'paging',
      },
      language: {
        search: 'Buscar modelos:',
        info: '_START_–_END_ de _TOTAL_ modelos',
        infoEmpty: 'Nenhum modelo cadastrado',
        infoFiltered: ' (de _MAX_)',
        emptyTable: 'Nenhum modelo cadastrado. Use Criar modelo para começar.',
        zeroRecords: 'Nenhum modelo corresponde à busca.',
        paginate: { next: 'Próximo', previous: 'Anterior', first: 'Primeiro', last: 'Último' },
      },
      columns: [
        { data: 'nome_template', render: window.DataTable.render.text() },
        {
          data: 'codigo_template',
          defaultContent: 'Não vinculado',
          render: window.DataTable.render.text(),
        },
        { data: 'texto_template', render: window.DataTable.render.text() },
        { data: null, searchable: false, render: () => '' },
      ],
      createdRow(row, item) {
        const labels = ['Modelo', 'Código do provedor', 'Mensagem', 'Ações'];
        [...row.cells].forEach((cell, index) => (cell.dataset.label = labels[index]));
        const excerpt = document.createElement('div');
        excerpt.className = 'sup-model-excerpt';
        excerpt.textContent = item.texto_template;
        row.cells[2].replaceChildren(excerpt);
        const actions = document.createElement('div');
        actions.className = 'lm-record-actions';
        actions.append(
          button('Ver prévia', 'preview', item),
          button('Vincular código', 'code', item),
          button('Mais dados', 'details', item),
          button('Excluir', 'delete', item, true),
        );
        row.cells[3].append(actions);
      },
      drawCallback() {
        const info = this.api().page.info();
        get('tbodyNew_wrapper')
          ?.querySelector('.dt-paging')
          ?.toggleAttribute('hidden', info.pages <= 1);
      },
    });
  });
  get('tbodyNew').addEventListener('click', (event) => {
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
      const row = table.row(target.closest('tr'));
      if (row.child.isShown()) {
        row.child.hide();
        target.textContent = 'Mais dados';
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
      row.child(details, 'lm-record-detail').show();
      target.textContent = 'Ocultar dados';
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
      }
    }
    await window.LMAdmin.run(
      socket,
      'add_template',
      { nome_template: name, texto_template: text, image_template: image || null },
      'modal-default',
      'registeratend',
      () => socket.emit('list_template'),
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
      () => socket.emit('list_template'),
    );
  });
  get('confirmaenc').addEventListener('click', () =>
    window.LMAdmin.run(
      socket,
      'del_template',
      { id: selected.id },
      'modal-default3',
      'confirmaenc',
      () => socket.emit('list_template'),
    ),
  );
})();
