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

  $('#nvatend').on('click', function () {
    window.LMForms.clear(document.getElementById('modal-default'));
    $('#atdnome').val('');
    $('#atdsenha').val('');
    $('#atdsenhac').val('');
    $('#atduser').val('');
    $('[name=tcnew]').val(['3']);
    openDialog('modal-default', this);
  });

  $('#registeratend').on('click', function () {
    const perfil = $('input[name=tcnew]:checked').val();
    const nomeatend = $('#atdnome').val();
    const senhaatend = $('#atdsenha').val();
    const csenhaatend = $('#atdsenhac').val();
    const useratend = $('#atduser').val();

    const issues = [];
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
    socket
      .timeout(30000)
      .emit(
        'add_agent',
        { perfil, nome: nomeatend.trim(), usuario: useratend.trim(), senha: csenhaatend },
        function (error, result) {
          button.disabled = false;
          window.LMAdmin.status(dialog, '');
          if (error || !result?.ok) {
            window.LMForms.validate(document.getElementById('modal-default'), [
              [
                'atduser',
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
        perfil: $('input[name=tcedt]:checked').val(),
        userLock: $('#userLock_status').val(),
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

    document.getElementById('team-manager-option').hidden = perfil !== 'Gerente';
    $('[name=tcedt]').val([perfil === 'Gerente' ? '1' : perfil === 'Supervisor' ? '2' : '3']);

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
