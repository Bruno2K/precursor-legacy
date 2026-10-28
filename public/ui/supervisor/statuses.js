(function () {
  'use strict';
  const get = (id) => document.getElementById(id),
    $ = window.jQuery,
    socket = window.LMTransport.getSocket();
  let items = [],
    selected;
  get('lboperador').textContent = sessionStorage.getItem('fkname') || 'Supervisor';
  socket.on('connect', () => socket.emit('bi-liststa', {}));
  socket.on('bi-liststa', (payload) => {
    items = typeof payload === 'string' ? JSON.parse(payload) : payload;
    render();
  });
  function render() {
    const body = get('tbodyz');
    body.replaceChildren();
    const search = get('buscarlista').value.trim().toLocaleLowerCase('pt-BR');
    const visible = items.filter((item) =>
      item.descricao.toLocaleLowerCase('pt-BR').includes(search),
    );
    if (!visible.length) {
      const row = body.insertRow(),
        cell = row.insertCell();
      cell.colSpan = 3;
      cell.textContent = search
        ? 'Nenhum motivo corresponde à busca.'
        : 'Nenhum motivo cadastrado. Use Adicionar motivo para começar.';
      return;
    }
    visible.forEach((item) => {
      const row = body.insertRow();
      [item.descricao, Number(item.pedido) === 1 ? 'Sim' : 'Não'].forEach((value, index) => {
        const cell = row.insertCell();
        cell.textContent = value;
        cell.dataset.label = ['Motivo', 'Contato efetivo'][index];
      });
      const cell = row.insertCell();
      cell.dataset.label = 'Ações';
      const actions = document.createElement('div');
      actions.className = 'lm-record-actions';
      [
        ['Editar', 'edit'],
        ['Desativar', 'delete'],
      ].forEach(([label, action]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn ' + (action === 'delete' ? 'btn-danger' : 'btn-default');
        button.textContent = label;
        button.dataset.id = item.id;
        button.dataset.action = action;
        button.setAttribute('aria-label', label + ': ' + item.descricao);
        actions.append(button);
      });
      cell.append(actions);
    });
  }
  get('buscarlista').addEventListener('input', render);
  get('btnnovo').addEventListener('click', () => {
    get('idescnew').value = '';
    get('switcher-basic').checked = true;
    $('#modal-default').modal('show');
  });
  get('tbodyz').addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    selected = items.find((item) => String(item.id) === button.dataset.id);
    if (!selected) return;
    if (button.dataset.action === 'edit') {
      get('idescedt').value = selected.descricao;
      get('switcher-basic2').checked = Number(selected.pedido) === 1;
      $('#modal-default2').modal('show');
    } else {
      get('status-delete-context').textContent =
        'Desativar o motivo “' +
        selected.descricao +
        '”? Ele deixará de aparecer em novos encerramentos. Os atendimentos já registrados serão preservados.';
      $('#modal-default3').modal('show');
    }
  });
  [
    ['btnsavenew', 'modal-default', 'idescnew', 'switcher-basic', 'add_sta'],
    ['btnsaveedt', 'modal-default2', 'idescedt', 'switcher-basic2', 'upd_sta'],
  ].forEach(([button, modal, input, check, event]) => {
    get(button).addEventListener('click', () => {
      const description = get(input).value.trim().toLocaleUpperCase('pt-BR');
      if (
        !window.LMForms.validate(
          get(modal),
          !description || description.length > 100
            ? [[input, 'Informe a descrição com até 100 caracteres.']]
            : [],
        )
      )
        return;
      window.LMAdmin.run(
        socket,
        event,
        {
          ...(event === 'upd_sta' ? { id: selected.id } : {}),
          descricao: description,
          pedido: get(check).checked ? 1 : 0,
        },
        modal,
        button,
        () => socket.emit('bi-liststa', {}),
      );
    });
  });
  get('confirmaenc').addEventListener('click', () =>
    window.LMAdmin.run(
      socket,
      'del_sta',
      { id: selected.id },
      'modal-default3',
      'confirmaenc',
      () => socket.emit('bi-liststa', {}),
    ),
  );
})();
