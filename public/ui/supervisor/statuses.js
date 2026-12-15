(function () {
  'use strict';
  const get = (id) => document.getElementById(id),
    $ = window.jQuery,
    socket = window.LMTransport.getSocket();
  const body = get('tbodyz'),
    search = get('buscarlista'),
    feedback = get('status-list-feedback').querySelector('[role="status"]'),
    retry = get('status-list-retry'),
    table = get('status-table'),
    listEvent = 'bi-liststa';
  let items = [],
    loaded = false,
    listState = 'loading',
    listTimer,
    selected,
    rowOpener;
  get('lboperador').textContent = sessionStorage.getItem('fkname') || 'Supervisor';
  socket.lmInlineErrors ||= new Set();
  socket.lmInlineErrors.add(listEvent);

  function showListStatus() {
    retry.hidden = listState !== 'error';
    if (listState === 'error') {
      feedback.textContent = loaded
        ? 'Não foi possível atualizar os motivos. A lista anterior continua disponível.'
        : 'Não foi possível carregar os motivos.';
    } else if (listState === 'loading') {
      feedback.textContent = loaded ? 'Atualizando motivos…' : 'Carregando motivos…';
    } else if (items.length === 0) {
      feedback.textContent = 'Nenhum motivo cadastrado. Use Adicionar motivo para começar.';
    } else {
      feedback.textContent = table.hidden ? 'Nenhum motivo corresponde à busca.' : '';
    }
  }

  function listFailed() {
    clearTimeout(listTimer);
    listState = 'error';
    showListStatus();
  }

  function requestList() {
    if (!socket.connected) {
      listFailed();
      return;
    }
    if (document.activeElement === retry) search.focus();
    clearTimeout(listTimer);
    listState = 'loading';
    showListStatus();
    listTimer = setTimeout(listFailed, 30000);
    socket.emit(listEvent, {});
  }

  socket.on('connect', requestList);
  socket.on('disconnect', listFailed);
  socket.on('connect_error', listFailed);
  socket.on('operation_error', ({ event } = {}) => {
    if (event === listEvent) listFailed();
  });
  retry.addEventListener('click', requestList);
  socket.on(listEvent, (payload) => {
    let rows;
    try {
      rows = typeof payload === 'string' ? JSON.parse(payload) : payload;
    } catch {
      listFailed();
      return;
    }
    if (!Array.isArray(rows) || rows.some((item) => typeof item?.descricao !== 'string')) {
      listFailed();
      return;
    }
    clearTimeout(listTimer);
    if (document.activeElement === retry) search.focus();
    items = rows;
    loaded = true;
    listState = 'ready';
    render();
  });

  function restoreRowFocus({ id, action }) {
    const button = [...body.querySelectorAll('button[data-action]')].find(
      (node) => node.dataset.id === id && node.dataset.action === action,
    );
    (button && !table.hidden && !button.closest('[hidden]') ? button : search).focus();
  }

  function render() {
    const active = body.contains(document.activeElement) ? document.activeElement.dataset : null;
    body.replaceChildren();
    const term = search.value.trim().toLocaleLowerCase('pt-BR');
    const visible = items.filter((item) =>
      item.descricao.toLocaleLowerCase('pt-BR').includes(term),
    );
    table.hidden = visible.length === 0;
    showListStatus();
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
    if (active) restoreRowFocus(active);
  }
  search.addEventListener('input', render);

  for (const modal of [get('modal-default2'), get('modal-default3')]) {
    modal.addEventListener('hidden.bs.modal', () => {
      if (rowOpener) restoreRowFocus(rowOpener);
      rowOpener = null;
    });
  }
  get('btnnovo').addEventListener('click', () => {
    get('idescnew').value = '';
    get('switcher-basic').checked = true;
    $('#modal-default').modal('show');
  });
  body.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    selected = items.find((item) => String(item.id) === button.dataset.id);
    if (!selected) return;
    rowOpener = button.dataset;
    if (button.dataset.action === 'edit') {
      const description = get('idescedt');
      description.value = selected.descricao;
      description.setSelectionRange(0, 0);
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
        requestList,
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
      requestList,
    ),
  );
})();
