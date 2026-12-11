(function () {
  'use strict';
  const socket = window.LMTransport.getSocket(),
    $ = window.jQuery;
  const get = (id) => document.getElementById(id);
  const statuses = [
    'Aguardando abordagem',
    'Abordagem iniciada',
    'Falha na abordagem',
    'Cancelado',
  ];
  const date = (value) => (value ? new Date(value).toLocaleDateString('pt-BR') : '—');
  let table, selected;
  const selectedModel = document.createElement('p');
  selectedModel.id = 'sup-import-selected-model';
  selectedModel.setAttribute('role', 'status');
  get('template_dropdown').after(selectedModel);
  function describeModel() {
    const select = get('template_dropdown');
    selectedModel.textContent = select.value
      ? select.selectedOptions[0].textContent
      : 'Nenhum modelo selecionado.';
    select.title = selectedModel.textContent;
  }
  get('template_dropdown').addEventListener('change', describeModel);
  describeModel();
  socket.on('connect', () => {
    socket.emit('add user', {});
    socket.emit('list_template_with_code', {});
    socket.emit('bi-getmailing', {});
  });
  socket.on('list_template_with_code', (rows) => {
    const select = get('template_dropdown'),
      previous = select.value;
    select.replaceChildren(new Option('Selecione um modelo de mensagem', ''));
    for (const row of rows || []) select.add(new Option(row.nome_template, row.codigo_template));
    select.value = [...select.options].some((o) => o.value === previous) ? previous : '';
    describeModel();
  });
  socket.on('bi-getmailing', (payload) => {
    if (payload == null) return;
    const rows = typeof payload === 'string' ? JSON.parse(payload) : payload;
    if (!Array.isArray(rows)) return;
    get('sup-mailing-empty').hidden = true;
    get('sup-mailing-empty').textContent =
      'Nenhum contato importado. Prepare uma importação para começar.';
    if (table) {
      table.clear().rows.add(rows).draw(false);
      return;
    }
    const info = (row, values, type) =>
      type === 'display' ? window.LMRecords.info(values).outerHTML : values.join(' ');
    table = $('#mailtable').DataTable({
      data: rows,
      pageLength: 10,
      lengthChange: false,
      ordering: false,
      layout: {
        topStart: null,
        topEnd: { search: { placeholder: 'Contato, lista, modelo ou código' } },
        bottomStart: 'info',
        bottomEnd: 'paging',
      },
      language: {
        search: 'Buscar contatos importados:',
        info: '_START_–_END_ de _TOTAL_ contatos',
        infoEmpty: 'Nenhum contato',
        infoFiltered: ' (de _MAX_)',
        emptyTable: 'Nenhum contato importado. Prepare uma importação acima para começar.',
        zeroRecords: 'Nenhum contato corresponde à busca.',
        paginate: { next: 'Próxima', previous: 'Anterior', first: 'Primeira', last: 'Última' },
      },
      columns: [
        { data: null, render: (row, type) => info(row, [row.nome, row.mobile], type) },
        {
          data: null,
          render: (row, type) => info(row, [row.filename, date(row.dtcadastro)], type),
        },
        {
          data: null,
          render: (row, type) =>
            info(
              row,
              [row.codigo_template, statuses[Number(row.status)] || 'Situação não informada'],
              type,
            ),
        },
        { data: null, render: (row, type) => info(row, [row.codigoDoador, row.banco], type) },
        { data: null, searchable: false, render: () => '' },
      ],
      drawCallback() {
        get('mailtable_wrapper')
          ?.querySelector('.dt-paging')
          ?.toggleAttribute('hidden', this.api().page.info().pages <= 1);
      },
      createdRow(row, item) {
        [...row.cells].forEach((cell, index) => {
          cell.dataset.label = [
            'Contato',
            'Lista e cadastro',
            'Modelo e situação',
            'Código e banco',
            'Dados e ações',
          ][index];
        });
        const actions = document.createElement('div');
        actions.className = 'lm-record-actions';
        for (const [text, action] of [
          ['Mais dados', 'details'],
          ...(Number(item.status) === 0 ? [['Cancelar contato', 'cancel']] : []),
        ]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'btn sup-secondary';
          button.textContent = text;
          button.dataset.action = action;
          button.setAttribute('aria-label', text + ': ' + (item.nome || item.mobile));
          if (action === 'details') button.setAttribute('aria-expanded', 'false');
          actions.append(button);
        }
        row.cells[4].append(actions);
      },
    });
  });
  get('mailtable').addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button || !table) return;
    const row = table.row(button.closest('tr')),
      item = row.data();
    if (!item) return;
    if (button.dataset.action === 'details') {
      const open = row.child.isShown();
      if (open) row.child.hide();
      else
        row
          .child(
            window.LMRecords.details([
              ['Lista', item.filename],
              ['Cadastro', date(item.dtcadastro)],
              ['Modelo', item.codigo_template],
              ['Telefone', item.mobile],
              ['Nome', item.nome],
              ['Código do cliente', item.codigoDoador],
              ['Banco', item.banco],
              ['Data da abordagem', date(item.dtdisp)],
              ['Situação', statuses[Number(item.status)] || 'Não informada'],
            ]),
          )
          .show();
      button.setAttribute('aria-expanded', String(!open));
      button.textContent = open ? 'Mais dados' : 'Ocultar dados';
    } else {
      selected = item.id;
      get('mail-cancel-context').textContent =
        'Cancelar a abordagem de ' +
        (item.nome || 'contato sem nome') +
        ' (' +
        item.mobile +
        '), da lista ' +
        item.filename +
        '? O registro será mantido como cancelado.';
      $('#modal-default3').modal('show');
    }
  });
  get('confirmaenc').addEventListener('click', () =>
    window.LMAdmin.run(
      socket,
      'del_mailing',
      { id: selected },
      'modal-default3',
      'confirmaenc',
      () => socket.emit('bi-getmailing', {}),
    ),
  );
  window.addEventListener('pagehide', () => socket.disconnect());
})();
