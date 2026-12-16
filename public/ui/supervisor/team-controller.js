(function () {
  'use strict';
  const $ = window.jQuery,
    socket = window.LMTransport.getSocket();
  let currentAgentName, currentAgentId, selectedAccountId, selectedBlockId, blockedAccountId;
  const operatorName = sessionStorage.getItem('fkname');
  const actionStatus = document.getElementById('team-action-status');

  document.querySelectorAll('.team-dialog').forEach((dialog) => {
    let opener;
    dialog.addEventListener('show.bs.modal', () => {
      opener = document.activeElement;
      actionStatus.textContent = '';
    });
    dialog.addEventListener('hidden.bs.modal', () => window.LMTeam.restoreFocus(opener));
  });

  function openDialog(id, opener) {
    opener?.focus();
    $(document.getElementById(id)).modal();
  }

  function announce(id, message) {
    const dialog = document.getElementById(id);
    const showMessage = () => {
      actionStatus.textContent = message;
    };
    if (dialog.classList.contains('show') || dialog.getAttribute('aria-modal') === 'true')
      dialog.addEventListener('hidden.bs.modal', showMessage, { once: true });
    else showMessage();
  }

  $('#lboperador').text(operatorName);

  if (sessionStorage.getItem('fkname') == null) {
    window.location = 'index.html';
  }

  window.LMTeam.attach(socket, {
    edit: openEditDialog,
    deactivate: openDeleteDialog,
    password: openPasswordDialog,
    unlock: openUnlockDialog,
  });

  socket.on('connect', function () {
    socket.emit('bi-listagents', {});
    socket.emit('bi-listblock', {});

    socket.emit('bi-training');

    socket.emit('add user', {
      fkid: sessionStorage.getItem('fkid'),
      fkname: sessionStorage.getItem('fkname'),
      nivel: 'Supervisor',
    });
  });

  socket.on('disconnect', function () {});

  socket.on('already_connected', function () {
    window.LMFeedback.notice('Connectado em outro dispositivo');
    logoutAgent();
  });

  // Agent Logout
  function logoutAgent() {
    return LMLogout();
  }

  const byId = (id) => document.getElementById(id);
  const roleNames = {
    1: 'Gerencia a operação, a equipe e os acessos.',
    2: 'Supervisiona a operação.',
    3: 'Atende conversas e opera a agenda da clínica.',
    4: 'Consulta apenas a própria agenda e seus atendimentos.',
  };
  if (sessionStorage.getItem('perfil') === '2')
    actionStatus.textContent =
      'A criação de contas e a alteração de perfis exigem acesso de gestor.';
  let originalRole,
    originalProfessionalId,
    requestVersion = 0;
  async function displayRole(stem, role) {
    const ticket = ++requestVersion;
    const editing = stem === 'edit',
      professional = role === '4';
    const dialog = byId(editing ? 'modal-default2' : 'modal-default');
    dialog.querySelector('.team-dialog-fields').hidden = !role;
    byId(editing ? 'cedtatend' : 'registeratend').disabled = !role;
    const scope = byId(stem + '-scope');
    scope.textContent =
      (editing && role !== originalRole ? 'O perfil será alterado ao salvar. ' : '') +
      (roleNames[role] || 'Escolha o perfil para continuar.');
    byId(stem + '-professional').hidden = !professional;
    if (stem === 'new' && !role)
      dialog.addEventListener(
        'shown.bs.modal',
        () => dialog.querySelector('[name=tcnew]').focus(),
        { once: true },
      );
    const select = byId(stem + '-professionalId'),
      category = byId(stem + '-category'),
      specialty = byId(stem + '-specialty');
    select.replaceChildren(new Option('Selecione o cadastro', ''));
    select.onchange = null;
    if (!editing) {
      byId('new-link-mode').value = '';
      byId('new-existing-field').hidden = true;
    }
    category.value = '';
    specialty.value = '';
    if (editing) {
      byId('revoke-link').hidden = true;
      byId('userLock_status').closest('.sup-field').hidden = role !== '3';
      if (role !== originalRole) byId('userLock_status').value = '0';
    }
    if (!professional || !editing) return;
    await loadProfessionals(stem, ticket);
  }
  async function loadProfessionals(stem, ticket) {
    const editing = stem === 'edit';
    const select = byId(stem + '-professionalId');
    const category = byId(stem + '-category');
    const specialty = byId(stem + '-specialty');
    const scope = byId(stem + '-scope');
    select.replaceChildren(new Option('Selecione o cadastro', ''));
    select.onchange = null;
    scope.textContent = roleNames[4];
    try {
      const response = await fetch('/api/team/professionals', { cache: 'no-store' });
      if (!response.ok) throw Error();
      const rows = await response.json();
      if (ticket !== requestVersion) return;
      for (const row of rows) {
        if (row.user_id && !(editing && row.user_id === selectedAccountId)) continue;
        select.add(new Option(row.display_name, row.id, false, Boolean(row.user_id)));
      }
      const linked = editing && rows.find((row) => row.user_id === selectedAccountId);
      if (editing) originalProfessionalId = linked?.id || null;
      if (linked) {
        const button = byId('revoke-link');
        button.hidden = false;
        button.onclick = async () => {
          if (!window.confirm('Revogar o acesso desta conta à agenda e encerrar suas sessões?'))
            return;
          button.disabled = true;
          try {
            const r = await fetch(
              '/api/team/professionals/' +
                encodeURIComponent(linked.id) +
                '/accounts/' +
                encodeURIComponent(linked.user_id),
              { method: 'DELETE' },
            );
            if (!r.ok) throw Error();
            announce(
              'modal-default2',
              'Vínculo revogado. A agenda e as reservas foram preservadas.',
            );
            $('#modal-default2').modal('hide');
          } catch {
            scope.textContent =
              'Não foi possível confirmar a revogação. Confira o vínculo antes de repetir.';
          } finally {
            button.disabled = false;
          }
        };
      }
      select.onchange = () => {
        if (editing)
          byId('edit-professional-profile').href =
            '/supervisor/perfil-profissional' +
            (select.value ? '?profissional=' + encodeURIComponent(select.value) : '');
        const row = rows.find((r) => r.id === select.value);
        category.value = row?.category || '';
        specialty.value = row?.specialty || '';
      };
      select.onchange();
      if (select.options.length === 1)
        scope.textContent = editing
          ? 'Nenhum cadastro disponível. Crie um cadastro em Perfis profissionais.'
          : 'Nenhum cadastro disponível. Você pode criar um neste formulário.';
    } catch {
      if (ticket === requestVersion)
        scope.textContent =
          'Não foi possível carregar os cadastros. Reabra o formulário para tentar novamente.';
    }
  }
  for (const [name, stem] of [
    ['tcnew', 'new'],
    ['tcedt', 'edit'],
  ])
    document
      .querySelectorAll('[name=' + name + ']')
      .forEach((radio) => radio.addEventListener('change', () => displayRole(stem, radio.value)));
  byId('new-link-mode').addEventListener('change', (event) => {
    const mode = event.target.value;
    const ticket = ++requestVersion;
    byId('new-existing-field').hidden = mode !== 'existing';
    byId('new-category').value = '';
    byId('new-specialty').value = '';
    byId('new-scope').textContent = roleNames[4];
    if (mode === 'existing') loadProfessionals('new', ticket);
  });
  function professionalPayload(stem, role, issues) {
    if (role !== '4') return {};
    const payload = {};
    const mode = stem === 'new' ? byId('new-link-mode').value : 'existing';
    if (!mode) issues.push(['new-link-mode', 'Escolha como cadastrar.']);
    if (mode === 'create') payload.createProfessional = true;
    const fields =
      mode === 'existing' ? ['professionalId', 'category', 'specialty'] : ['category', 'specialty'];
    for (const field of fields) {
      const id = stem + '-' + field;
      payload[field] = byId(id).value;
      if (field !== 'specialty' && !payload[field]) issues.push([id, 'Selecione uma opção.']);
    }
    return payload;
  }
  $('#nvatend').on('click', function () {
    window.LMForms.clear(document.getElementById('modal-default'));
    $('#atdnome').val('');
    $('#atdsenha').val('');
    $('#atdsenhac').val('');
    $('#atduser').val('');
    $('[name=tcnew]').prop('checked', false);
    displayRole('new', '');
    openDialog('modal-default', this);
  });

  $('#registeratend').on('click', function () {
    const perfil = $('input[name=tcnew]:checked').val();
    const nomeatend = $('#atdnome').val();
    const senhaatend = $('#atdsenha').val();
    const csenhaatend = $('#atdsenhac').val();
    const useratend = $('#atduser').val();

    const issues = [];
    if (!perfil) return;
    const professional = professionalPayload('new', perfil, issues);
    if (!nomeatend.trim() || nomeatend.trim().length > 100)
      issues.push(['atdnome', 'Informe o nome com até 100 caracteres.']);
    if (!useratend.trim() || useratend.trim().length > 30)
      issues.push(['atduser', 'Informe o login com até 30 caracteres.']);
    if (senhaatend.length < 10) issues.push(['atdsenha', 'Use pelo menos 10 caracteres.']);
    else if (new TextEncoder().encode(senhaatend).length > 256)
      issues.push(['atdsenha', 'A senha está muito longa. Reduza a quantidade de caracteres.']);
    if (!csenhaatend || senhaatend !== csenhaatend)
      issues.push(['atdsenhac', 'A confirmação deve ser igual à senha.']);
    if (!window.LMForms.validate(document.getElementById('modal-default'), issues)) return;
    const button = document.getElementById('registeratend');
    const dialog = document.getElementById('modal-default');
    if (button.disabled) return;
    button.disabled = true;
    window.LMAdmin.status(dialog, 'Aguardando confirmação do cadastro…');
    socket.timeout(30000).emit(
      'add_agent',
      {
        ...professional,
        perfil,
        nome: nomeatend.trim(),
        usuario: useratend.trim(),
        senha: csenhaatend,
      },
      function (error, result) {
        button.disabled = false;
        window.LMAdmin.status(dialog, '');
        if (error || !result?.ok) {
          window.LMForms.validate(document.getElementById('modal-default'), [
            [
              professional.createProfessional && result?.message?.includes('cadastro agendável')
                ? 'new-link-mode'
                : 'atduser',
              error
                ? 'Resultado não confirmado. Confira a lista antes de tentar novamente.'
                : result.message || 'Não foi possível cadastrar este login.',
            ],
          ]);
          return;
        }
        announce('modal-default', 'Pessoa adicionada.');
        $('#modal-default').modal('hide');
        socket.emit('bi-listagents', {});
      },
    );
  });

  $('#registerpass').on('click', function () {
    const password = $('#edtsenha').val(),
      confirmation = $('#edtsenhac').val(),
      issues = [];
    if (password.length < 10 || new TextEncoder().encode(password).length > 256)
      issues.push(['edtsenha', 'Use pelo menos 10 caracteres e até 256 bytes.']);
    if (!confirmation || password !== confirmation)
      issues.push(['edtsenhac', 'A confirmação deve ser igual à senha.']);
    if (!window.LMForms.validate(document.getElementById('modal-default1'), issues)) return;
    window.LMAdmin.run(
      socket,
      'upd_agent',
      { id: selectedAccountId, pwd: true, senha: confirmation },
      'modal-default1',
      'registerpass',
      () => {
        announce('modal-default1', 'Senha alterada.');
        $('#edtsenha,#edtsenhac').val('');
        socket.emit('upd_agent_tracking', {
          operador: currentAgentName,
          operadorId: currentAgentId,
          acao: 'updateAgentPass',
        });
      },
    );
  });

  $('#cedtatend').on('click', function () {
    const nome = $('#edtnome').val().trim(),
      usuario = $('#edtuser').val().trim(),
      issues = [];
    const role = $('input[name=tcedt]:checked').val();
    const professional = professionalPayload('edit', role, issues);
    if (!nome || nome.length > 100)
      issues.push(['edtnome', 'Informe o nome com até 100 caracteres.']);
    if (!usuario || usuario.length > 30)
      issues.push(['edtuser', 'Informe o login com até 30 caracteres.']);
    if (!window.LMForms.validate(document.getElementById('modal-default2'), issues)) return;
    window.LMAdmin.run(
      socket,
      'upd_agent',
      {
        id: selectedAccountId,
        pwd: false,
        nome,
        usuario,
        perfil: role,
        expectedRole: originalRole,
        ...(originalRole === '4' && originalProfessionalId !== undefined
          ? { expectedProfessionalId: originalProfessionalId }
          : {}),
        ...professional,
        ...(role === '3' ? { userLock: $('#userLock_status').val() } : {}),
      },
      'modal-default2',
      'cedtatend',
      () => {
        announce('modal-default2', 'Alterações salvas.');
        socket.emit('upd_agent_tracking', {
          operador: currentAgentName,
          operadorId: currentAgentId,
          acao: 'updateAgentInfo',
        });
        socket.emit('bi-listagents', {});
      },
    );
  });

  $('#nvtreinamento').on('click', function () {
    openDialog('modalDflt2', this);
  });

  const revokeDialog = document.getElementById('modal-default3');
  const revokeButton = document.getElementById('confirmaenc');
  revokeDialog.addEventListener('show.bs.modal', () => {
    revokeButton.disabled = true;
  });
  revokeDialog.addEventListener('shown.bs.modal', () => {
    revokeButton.disabled = false;
  });

  $('#confirmaenc').on('click', function () {
    window.LMAdmin.run(
      socket,
      'del_agent',
      { id: selectedAccountId },
      'modal-default3',
      'confirmaenc',
      () => {
        announce('modal-default3', 'Usuário excluído.');
        socket.emit('upd_agent_tracking', {
          operador: currentAgentName,
          operadorId: currentAgentId,
          acao: 'deleteAgent',
        });
        socket.emit('bi-listagents', {});
      },
    );
  });

  $('#btnunblock').on('click', function () {
    const motivo = $('#unb-motivo').val().trim();
    if (
      !window.LMForms.validate(
        document.getElementById('modal-unblock'),
        !motivo || motivo.length > 1000
          ? [['unb-motivo', 'Informe o motivo com até 1000 caracteres.']]
          : [],
      )
    )
      return;
    window.LMAdmin.run(
      socket,
      'unblock_agent',
      { id: selectedBlockId, fkid_atendente: blockedAccountId, motivo },
      'modal-unblock',
      'btnunblock',
      () => {
        announce('modal-unblock', 'Atendente desbloqueado.');
        $('#unb-motivo').val('');
        socket.emit('bi-listblock', {});
        socket.emit('bi-listagents', {});
      },
    );
  });

  function openEditDialog(box, opener) {
    const perfil = $('#pf' + box).text();
    const nome = $('#nm' + box).text();
    const user = $('#us' + box).text();

    currentAgentName = $('#us' + box).text();
    currentAgentId = $('#id' + box).text();

    selectedAccountId = $('#id' + box).text();

    $('#edtnome').val(nome);
    $('#edtuser').val(user);

    const userLock_status = $('#userLock_' + box).text();

    originalProfessionalId = undefined;
    originalRole = {
      Gestor: '1',
      Gerente: '1',
      Supervisor: '2',
      Atendente: '3',
      Profissional: '4',
    }[perfil];
    document.querySelector('[name=tcedt][value="2"]').closest('label').hidden =
      originalRole !== '2';
    $('[name=tcedt]').val([originalRole]);
    displayRole('edit', originalRole);

    if (userLock_status == 'Bloqueado') {
      document.getElementById('userLock_status').value = 0;
    } else {
      document.getElementById('userLock_status').value = 1;
    }

    openDialog('modal-default2', opener);
  }

  function openDeleteDialog(box, opener) {
    const nome = $('#nm' + box).text();
    const user = $('#us' + box).text();

    currentAgentName = $('#us' + box).text();
    currentAgentId = $('#id' + box).text();

    selectedAccountId = $('#id' + box).text();

    $('#sup-delete-agent-context').text('Excluir ' + nome + ' (' + user + ')?');
    openDialog('modal-default3', opener);
  }

  function openPasswordDialog(box, opener) {
    currentAgentName = $('#us' + box).text();
    currentAgentId = $('#id' + box).text();

    selectedAccountId = $('#id' + box).text();
    const nome = $('#nm' + box).text();
    $('#snome').text(nome + ' · Login: ' + currentAgentName);
    $('#edtsenha').val('');
    $('#edtsenhac').val('');
    openDialog('modal-default1', opener);
  }

  function openUnlockDialog(box, opener) {
    selectedBlockId = $('#selectedBlockId' + box).text();
    blockedAccountId = $('#blockedAccountId' + box).text();
    const nome = $('#unm' + box).text();
    $('#unb-name').val(nome);
    openDialog('modal-unblock', opener);
  }
  window.LMTeamController = {
    openEditDialog,
    openDeleteDialog,
    openPasswordDialog,
    openUnlockDialog,
  };
})();
