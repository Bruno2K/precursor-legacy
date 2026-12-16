(function () {
  'use strict';
  function mount({
    state,
    socket,
    agent,
    elements,
    $,
    security: LMSecurity,
    commands,
    view,
    dates,
    renderers,
    cards,
  }) {
    const { id: agentFkid, name: agentFkname } = agent;
    const { inUsersDisplay, outUsersDisplay, chatScreen } = elements;
    const { logoutAgent, callWarningModal, callSuccessModal, selectTheme, removeFromList } =
      commands;
    const { arrangeUserChat, answerNewQueue, historyMessage } = view;
    const { getTime } = dates;
    const { messageLeft, messageImageLeft, messageAudioLeft, messageAttachLeft } = renderers;
    const { userListDiv, userChatDiv } = cards;
    function decodeRows(value) {
      return Array.isArray(value) ? value : JSON.parse(value || '[]');
    }
    const listeners = [];
    function on(event, handler) {
      socket.on(event, handler);
      listeners.push([event, handler]);
    }
    let refreshTimer;
    function refreshWorkspace() {
      if (!socket.connected) return;
      socket.emit('bi-questions', {});
      socket.emit('bi-atendein', {});
      socket.emit('sentinel_clients_queue', {});
    }
    function startWorkspacePolling() {
      if (!refreshTimer) refreshTimer = setInterval(refreshWorkspace, 60000);
    }
    startWorkspacePolling();
    function stopWorkspacePolling() {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
    window.addEventListener('pagehide', stopWorkspacePolling);
    window.addEventListener('pageshow', startWorkspacePolling);

    function synchronizeConnection() {
      socket.emit('bi-atendein', { fkid: agentFkid });
      socket.emit('bi-questions', { fkid: agentFkid });
      if (window.LMRuntime?.messagingProvider !== 'baileys')
        socket.emit('bi-templates', { fkid: agentFkid });
      socket.emit('sentinel_clients_queue', { fkid: agentFkid });
      selectTheme(sessionStorage.getItem('tema'), false);
      $('#user-profile-pic').prop(
        'src',
        '../atendente/assets/images/' + sessionStorage.getItem('avatar') + '.png',
      );
    }
    on('connect', synchronizeConnection);
    on('disconnect', () => window.LMStaffRequests?.suspend());
    if (socket.connected) synchronizeConnection();

    on('force_disconnect', function () {
      logoutAgent();
    });

    on('already_connected', function () {
      logoutAgent();
    });

    on('bi-templates', function (payload) {
      const templates = payload.templates;
      let options = `<option value="" selected hidden>Selecione um modelo</option>`;
      for (let rowIndex = 0; rowIndex < templates.length; rowIndex++) {
        const element = templates[rowIndex];
        options += `<option value="${LMSecurity.escapeText(element.codigo_template)}">${LMSecurity.escapeText(element.nome_template)}</option>`;
      }

      $('#userSelectTemplate').empty().append(options);
    });

    on('bi-usertimeout', function () {
      logoutAgent();
    });

    on('bi-answer_new_queue', async function (payload) {
      if (payload.limit) {
        const modalTitle = 'Atenção';
        const modalDesc = `Limite de atendimentos atingido. Por favor encerre seus atendimentos antes de iniciar um novo.`;
        callWarningModal(modalTitle, modalDesc);
      } else {
        await answerNewQueue(payload);

        socket.emit('bi-atendein', { fkid: agentFkid });
      }

      $('#filaButton').removeClass('filaLoader');
      $('#filaButton').children().show();
      $('#filaLoader').hide();
    });

    on('bi-atendein', async function (payload) {
      if (payload.full && Number(sessionStorage.getItem('perfil')) === 3) {
        const owned = new Set(decodeRows(payload.contacts).map(({ mobile }) => String(mobile)));
        document
          .querySelectorAll('.calls-list-group .user-list-item[id^="list"]')
          .forEach((card) => {
            const mobile = card.id.slice(4);
            if (!owned.has(mobile)) removeConversation(mobile);
          });
      }
      if (payload.contacts.length > 0) {
        const logs = decodeRows(payload.logs);
        const contacts = decodeRows(payload.contacts);

        await arrangeUserChat(contacts, logs);
        await historyMessage(contacts, logs, 'chatPannel');
      }

      const arrayEmoji = $('.emoji');
      for (let rowIndex = 0; rowIndex < arrayEmoji.length; rowIndex++) {
        let emoji = $(arrayEmoji[rowIndex]).attr('class').split(' ')[1];
        emoji = emoji.replace('emoji', '&#x');
        $(arrayEmoji[rowIndex]).html(emoji);
      }
      socket.emit('add user', { fkid: agentFkid, fkname: agentFkname, nivel: 'Atendente' });
    });

    function removeConversation(mobile) {
      window.LMStaffRequests?.revoke(mobile);
      removeFromList(mobile);
      if (String(state.selectedMobile) !== String(mobile)) return;
      window.LMComposer?.select('', '');
      state.selectedMobile = '';
      document.getElementById('userChatAvatar').classList.add('closedChat');
      document.getElementById('userMobileSpan').textContent = '';
      document.getElementById('closeChatButton').classList.add('closedChat');
      document.getElementById('chatDefault').classList.remove('closedChat');
    }
    on('bi-close_chat', (payload) => {
      removeConversation(payload.mobile);
      $('#interactionEndedModal').fadeIn('fast');
      $('#endFormcodigoDoador').val('');
    });

    on('sentinel_clients_queue', function (payload) {
      let queueCount = 0;

      for (let rowIndex = 0; rowIndex < payload.length; rowIndex++) {
        if (payload[rowIndex].tabela == 'filain') {
          queueCount = payload[rowIndex].total;
        }
      }

      $('#fila').text(queueCount);
    });

    on('bi-statusen', function (payload) {
      const protocol = document.getElementById('protocol' + state.selectedMobile).innerText;
      if (protocol != '-') {
        $('#endFormProtocolo').val(protocol);
        $('#endFormProtocolo').prop('disabled', true);
      } else {
        $('#endFormProtocolo').prop('disabled', false);
      }

      const formInfos = JSON.parse(payload);
      const statusEnc = formInfos.status;
      const clientcodigoDoador = formInfos.codigoDoador;
      $('#endOptions').empty().append("<option value='0'>Selecione</option>");
      for (let rowIndex = 0; rowIndex < statusEnc.length; rowIndex++) {
        const option = document.createElement('option');
        option.value = statusEnc[rowIndex].id;
        option.text = statusEnc[rowIndex].descricao;
        option.id = statusEnc[rowIndex].pedido;
        $('#endOptions').append(option);
      }
      if (clientcodigoDoador.length > 0) {
        $('#endFormcodigoDoador').val(clientcodigoDoador[0].codigoDoador);
      }
      $('#formModal').fadeIn('fast');
    });

    on('sentinel_clients_alive', (payload) => {
      const select = document.getElementById('atendentesOnline');
      const previous = select.value;
      const placeholder = document.createElement('option');
      placeholder.value = '0';
      placeholder.textContent = 'Selecione um atendente';
      select.replaceChildren(placeholder);
      decodeRows(payload)
        .filter((entry) => String(entry.fkid) !== String(agentFkid))
        .forEach((entry) => {
          const option = document.createElement('option');
          option.value = entry.fkid;
          option.textContent = entry.fkname;
          select.append(option);
        });
      if ([...select.options].some((option) => option.value === previous)) select.value = previous;
    });

    on('bi-transferagent', async function (payload) {
      if (payload.status == 0) {
        const modalTitle = 'Atenção';
        const modalDesc =
          'Transferência do Contato <strong>' +
          payload.mobile +
          '</strong> Não Realizada, Atendente <strong>' +
          payload.fkname +
          '</strong> Não se Encontra mais Online !';
        callWarningModal(modalTitle, modalDesc);
      } else {
        const modalTitle = 'Aviso';
        const modalDesc = 'Transferência do Contato ' + payload.mobile + ' Realizada com Sucesso !';
        callSuccessModal(modalTitle, modalDesc);

        removeConversation(payload.mobile);
      }
    });

    on('bi-transferok', async function (payload) {
      const userMobile = payload.mobile;
      const protocol = payload.protocolo;

      if (userMobile != null) {
        const userChatComponent = userListDiv(userMobile, '', '', protocol, '');
        if (payload.atendir == 'in') {
          inUsersDisplay.append(userChatComponent);
        } else if (payload.atendir == 'out') {
          outUsersDisplay.append(userChatComponent);
        }
        const userChatDisplayComponent = userChatDiv(userMobile);

        const userChatComponentDisplay = document.getElementById('chat' + userMobile);
        if (userChatComponentDisplay == null) {
          chatScreen.prepend(userChatDisplayComponent);
        }
      }

      socket.emit('bi-transferok', { mobile: payload.mobile });
    });

    on('receive_chat', async function (payload) {
      if (agentFkid == payload.fkto) {
        const audio = new Audio('assets/audio/notify.mp3');
        const userMobile = payload.contact_uid;
        const userName = payload.name;
        let messageType = payload.message_type;
        let messageText = payload.body_text;
        let messageCaption = payload.body_caption;
        let messageUrl = payload.body_url;
        const messageTime = await getTime();
        let messageComponent;

        let userLeftName = '';
        if (userName) {
          userLeftName = userName;
        } else if (userMobile) {
          userLeftName = userMobile;
        }

        if (messageText && messageText.indexOf('filemanager.gupshup.io') > 0) {
          messageText = JSON.parse(messageText.replace(/\\/g, ''));
          switch (messageText.mime_type) {
            case 'application/pdf':
              messageType = 'pdf';
              messageUrl = messageText.file;
              break;
            case 'text/plain':
              messageType = 'txt';
              messageUrl = messageText.file;
              break;
            default:
              break;
          }
        }

        if (!messageCaption) {
          messageCaption = '';
        } else if (messageCaption && messageCaption == 'arquivo') {
          messageCaption = '';
        }

        if (messageType === 'chat') {
          messageComponent = messageLeft(messageText, messageTime, userLeftName);
        } else if (messageType === 'image') {
          messageComponent = messageImageLeft(
            messageUrl,
            messageCaption,
            messageTime,
            userLeftName,
          );
        } else if (messageType == 'audio' || messageType == 'ptt') {
          messageComponent = messageAudioLeft(
            messageUrl,
            messageCaption,
            messageTime,
            userLeftName,
          );
        } else {
          messageComponent = messageAttachLeft(
            messageUrl,
            messageCaption,
            messageTime,
            userLeftName,
          );
        }

        const panel = document.getElementById('chat' + userMobile);
        const reading = panel && panel.clientHeight && !panel.classList.contains('closedChat');
        const following =
          reading && panel.scrollHeight - panel.scrollTop - panel.clientHeight <= 48;
        $('#chat' + userMobile).append(messageComponent);
        if (following) panel.scrollTop = panel.scrollHeight;
        else if (reading) panel.dispatchEvent(new CustomEvent('lm-new-message', { bubbles: true }));

        let notifica = $('#notifyUser' + userMobile).text();
        notifica = Number(notifica) + 1;
        $('#notifyUser' + userMobile).text(notifica);
        $('#notifyUser' + userMobile).fadeIn(1);

        $('#lastMessage' + userMobile).text(messageText);
        $('#lastMessageTime' + userMobile).text(messageTime);

        setTimeout(() => {
          audio.play()?.catch(() => {});
        }, 500);

        const parentDiv = $(`#list${userMobile}`).parent()[0]?.id;
        if (parentDiv) $(`#list${userMobile}`).prependTo(`#${parentDiv}`);
      }
    });

    on('receive_queue', async function () {
      const audio = new Audio('assets/audio/notify.mp3');
      setTimeout(() => {
        audio.play()?.catch(() => {});
      }, 500);
    });

    on('bi-lasthistory', async function (payload) {
      if (payload.contacts.length != 0) {
        $('#historyButton').removeClass('filaLoader');
        $('#historyButton').children().show();
        $('#historyLoader').hide();
        const logs = decodeRows(payload.logs);
        const contacts = decodeRows(payload.contacts);
        await historyMessage(contacts, logs, 'chatHistory');
        $('#historicoModal').fadeIn('fast');
      } else {
        $('#historyButton').removeClass('filaLoader');
        $('#historyButton').children().show();
        $('#historyLoader').hide();

        const modalTitle = 'Aviso';
        const modalDesc = 'Não Há Nenhum Histórico Desse Contato!';
        callWarningModal(modalTitle, modalDesc);
      }
    });

    on('get_cliInfo', async function (payload) {
      window.LMContactEditor?.hydrate(payload);
      $('#signupModal').fadeIn('fast');
    });

    on('bi-mailativo', function (payload) {
      if (payload != '' && payload != null) {
        $('#callMailingButton').removeClass('filaLoader');
        $('#callMailingButton').children().show();
        $('#mailingLoader').hide();
        const data = JSON.parse(payload);
        const dataSet = [];
        for (let rowIndex = 0; data.length > rowIndex; rowIndex++) {
          const callBtn =
            '<button type="button" class="call-mailing-button" data-call-mobile="' +
            LMSecurity.escapeText(data[rowIndex].mobile) +
            '">Chamar</button>';
          const row = [
            data[rowIndex].nome,
            data[rowIndex].banco,
            data[rowIndex].codigoDoador,
            data[rowIndex].mobile,
            callBtn,
          ];
          dataSet.push(row);
        }
        $('#table_id').dataTable({
          destroy: true,
          autoWidth: true,
          pageLength: 10,
          lengthChange: false,
          data: dataSet,
          columnDefs: [{ targets: [0, 1, 2, 3], render: window.DataTable.render.text() }],
          ordering: false,
          columns: [
            { title: 'Nome' },
            { title: 'Banco' },
            { title: 'Código do cliente' },
            { title: 'Numero' },
            { title: 'Chamar' },
          ],
          language: {
            sEmptyTable: 'Nenhum registro encontrado',
            sInfo: 'Mostrando de _START_ até _END_ de _TOTAL_ registros',
            sInfoEmpty: 'Mostrando 0 até 0 de 0 registros',
            sInfoFiltered: '(Filtrados de MAX registros)',
            sInfoPostFix: '',
            sInfoThousands: '.',
            sLengthMenu: '',
            sLoadingRecords: 'Carregando...',
            sProcessing: 'Processando...',
            sZeroRecords: 'Nenhum registro encontrado',
            sSearch: 'Pesquisar',
            oPaginate: {
              sNext: 'Próximo',
              sPrevious: 'Anterior',
              sFirst: 'Primeiro',
              sLast: 'Último',
            },
            oAria: {
              sSortAscending: ': Ordenar colunas de forma ascendente',
              sSortDescending: ': Ordenar colunas de forma descendente',
            },
          },
        });
        $('#mailingModal').fadeIn('fast');
      } else {
        const modalTitle = 'Aviso';
        const modalDesc = 'Nenhum contato encontrado para efetuar Chamada!';
        callSuccessModal(modalTitle, modalDesc);
      }
    });

    on('bi-atendemail', function (payload) {
      if (payload.status == '200') {
        socket.emit('bi-atendein', { fkid: agentFkid });
      } else if (payload.status == '429') {
        const modalTitle = 'Aviso';
        const modalDesc =
          'Você já tem 5 chamadas em atendimento. Encerre uma das interações ativas para poder chamar um novo contato!';
        callWarningModal(modalTitle, modalDesc);
      } else if (payload.status == '400') {
        const modalTitle = 'Aviso';
        const modalDesc = 'Este numero já se encontra em atendimento!';
        callWarningModal(modalTitle, modalDesc);
      } else if (payload.status == '69') {
        const modalTitle = 'Aviso';
        const modalDesc =
          'Esse cliente já está em negociação com outro analista. Selecione outro contato.';
        callWarningModal(modalTitle, modalDesc);
      } else if (payload.status == '70') {
        const modalTitle = 'Atenção';
        const modalDesc = `Limite de atendimentos atingido. Por favor encerre seus atendimentos antes de iniciar um novo.`;
        callWarningModal(modalTitle, modalDesc);
      } else {
        const modalTitle = 'Aviso';
        const modalDesc =
          'Você atingiu o limite de contatos ativos por hora, aguarde ' +
          payload.status +
          ' minuto(s) para poder realizar um novo contato ativo.';
        callWarningModal(modalTitle, modalDesc);
      }
    });

    on('bi-transferAdd', async function (payload) {
      const contacts = payload.contacts;
      const logs = payload.logs;

      if (contacts[0].fkto == agentFkid) {
        await arrangeUserChat(contacts, logs);
        await historyMessage(contacts, logs, 'chatPannel');
      }
    });

    on('bi-transferRemove', async function (payload) {
      const mobile = payload.mobile;
      const session = document.getElementById('chat' + mobile)?.dataset.sessionId;
      if (payload.sessionid && session && payload.sessionid !== session) return;
      removeConversation(mobile);
    });

    on('receive_user_lock', function (payload) {
      if (payload[0].userLock == 1) {
        const filaIn = $('#fila').text();

        if (filaIn > 0) {
          $('#filaButton').addClass('filaLoader');
          $('#filaButton').children().hide();
          $('#filaLoader').show();

          socket.emit('bi-answer_new_queue', {
            fkid: agentFkid,
            fkname: agentFkname,
          });
        } else {
          const modalTitle = 'Aviso';
          const modalDesc = 'Não Há Contatos na Fila!';
          callWarningModal(modalTitle, modalDesc);
        }
      } else {
        const modalTitle = 'Aviso';
        const modalDesc =
          'O acesso deste usuário está bloqueado. Consulte um supervisor para mais informações.';
        callWarningModal(modalTitle, modalDesc);
      }
    });

    return () => {
      stopWorkspacePolling();
      window.removeEventListener('pagehide', stopWorkspacePolling);
      window.removeEventListener('pageshow', startWorkspacePolling);
      listeners.splice(0).forEach(([event, handler]) => socket.off(event, handler));
    };
  }
  window.LMAttendanceEvents = Object.freeze({ mount });
})();
