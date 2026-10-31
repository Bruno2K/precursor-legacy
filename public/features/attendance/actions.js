(function () {
  'use strict';
  function mount({
    state,
    socket,
    agent,
    $,
    security: LMSecurity,
    commands,
    dates,
    composer,
    mediaDialog,
    renderers,
  }) {
    const agentFkid = agent.id;
    const { logoutAgent, uploadFile, callWarningModal, callMobile } = commands;
    const { messageRight } = renderers;
    const { getTime } = dates;
    const bindings = [];
    const pendingRequests = new Set();
    let disposed = false;
    bind('#table_id', 'click', (event) => {
      const button = event.target.closest('[data-call-mobile]');
      if (button) callMobile(button.dataset.callMobile);
    });
    function bind(selector, event, handler) {
      const target = $(selector);
      target.on(event, handler);
      bindings.push(() => target.off(event, handler));
    }
    bind('#insertImage', 'click', function () {
      $('#imageInput').trigger('click');
    });
    bind('#insertVideo', 'click', function () {
      $('#videoInput').trigger('click');
    });
    bind('#insertAudio', 'click', function () {
      $('#audioInput').trigger('click');
    });
    bind('#insertDoc', 'click', function () {
      $('#docInput').trigger('click');
    });

    bind('#buttonLogout', 'click', function () {
      logoutAgent();
    });

    bind('#filaButton', 'click', function () {
      socket.emit('check_user_lock', {
        userId: agentFkid,
      });
    });

    let pendingTextCommand = null;
    let textSendBusy = false;

    bind('#sendMessageButton', 'click', async function () {
      if (socket.connected === false || document.body.dataset.connectionReady === 'false') return;

      const msgtext = $('#messageInputBox').val();
      if (state.selectedMobile) {
        if (msgtext.trim() !== '' && msgtext.length <= 4096) {
          if (textSendBusy) return;
          textSendBusy = true;
          composer?.save();
          composer?.sending(true);
          const snapshotMobile = state.selectedMobile;
          const snapshotProtocol =
            document.getElementById('protocol' + snapshotMobile)?.textContent.trim() || '';
          if (
            !pendingTextCommand ||
            pendingTextCommand.mobile !== snapshotMobile ||
            pendingTextCommand.text !== msgtext
          )
            pendingTextCommand = { mobile: snapshotMobile, text: msgtext, id: LMSecurity.id() };
          const commandId = pendingTextCommand.id;
          const accepted = await new Promise((resolve) => {
            let settled = false;
            function finish(result) {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              pendingRequests.delete(cancel);
              resolve(result);
            }
            const cancel = () => finish({ ok: false });
            pendingRequests.add(cancel);
            const timer = setTimeout(cancel, 15000);
            socket.emit(
              'send_chat',
              {
                mobile: snapshotMobile,
                type: 'chat',
                message: msgtext,
                clientMessageId: commandId,
              },
              finish,
            );
          });
          if (disposed) return;
          textSendBusy = false;
          composer?.sending(false);
          if (!accepted || !accepted.ok) {
            composer?.notice(
              'Mensagem não confirmada. O texto foi preservado. Confira a conversa antes de tentar novamente.',
            );
            return;
          }
          pendingTextCommand = null;
          composer?.confirmed(snapshotMobile, snapshotProtocol, msgtext);
          composer?.notice('Mensagem registrada. A entrega ao contato pode ainda estar pendente.');

          const messageTime = await getTime();
          const messageComponent = messageRight(msgtext, messageTime);
          $('#chat' + snapshotMobile).append(messageComponent);

          $('#lastMessage' + snapshotMobile).text(msgtext);
          $('#lastMessageTime' + snapshotMobile).text(messageTime);

          document.getElementById(`chat${snapshotMobile}`)?.scrollBy(0, 9999999999999999);

          const parentid = $(`#list${snapshotMobile}`).parent()[0]?.id;
          if (parentid == 'userRecList' || parentid == 'userAtvList') {
            $(`#list${snapshotMobile}`).appendTo('#userAtendeList');
          }

          const parentDiv = $(`#list${snapshotMobile}`).parent()[0]?.id;
          if (parentDiv) $(`#list${snapshotMobile}`).prependTo(`#${parentDiv}`);
        } else {
          const modalTitle = 'Aviso';
          const modalDesc = 'Escreva uma mensagem com até 4096 caracteres.';
          callWarningModal(modalTitle, modalDesc);
        }
      } else {
        const modalTitle = 'Aviso';
        const modalDesc = 'Nenhum Atendimento Iniciado!';
        callWarningModal(modalTitle, modalDesc);
      }
    });

    bind('#attachMediaButton', 'click', function () {
      if (state.selectedMobile) {
        mediaDialog?.prepare();
        $('#mediaModal').fadeIn('fast');
      } else {
        const modalTitle = 'Aviso';
        const modalDesc = 'Nenhum Atendimento Selecionado!';
        callWarningModal(modalTitle, modalDesc);
      }
    });

    bind('#closeChatButton', 'click', function () {
      if (state.selectedMobile) {
        socket.emit('bi-statusen', { mobile: state.selectedMobile });
        $('#endFormcodigoDoador').val('');

        $('#endFormProtocolo').val('');
      } else {
        const modalTitle = 'Aviso';
        const modalDesc = 'Nenhum Contato Selecionado!';
        callWarningModal(modalTitle, modalDesc);
      }
    });

    bind('#confirmEnd', 'click', function () {
      if (state.selectedMobile) {
        const statusSel = $('#endOptions option:selected').val();
        const codigoDoador = $('#endFormcodigoDoador').val();
        if (statusSel == '0' || codigoDoador == '') {
          const modalTitle = 'Aviso';
          const modalDesc = 'Preencha todos os campos abaixo para Encerrar o Atendimento!';
          callWarningModal(modalTitle, modalDesc);
        } else {
          socket.emit('bi-close_chat', {
            mobile: state.selectedMobile,
            status: $('#endOptions').val(),
            codigoDoador: $('#endFormcodigoDoador')
              .val()
              .replace(/[^\d]+/g, ''),
            protocolo: $('#endFormProtocolo').val(),
          });
        }
      } else {
        const modalTitle = 'Aviso';
        const modalDesc = 'Nenhum Contato Selecionado!';
        callWarningModal(modalTitle, modalDesc);
      }
    });

    bind('#buttonTransfer', 'click', function () {
      if (state.selectedMobile) {
        if ($('#atendentesOnline').children('option').length < 2) {
          const modalTitle = 'Aviso';
          const modalDesc = 'Nenhum Atendente Online!';
          callWarningModal(modalTitle, modalDesc);
        } else {
          $('#transferModal').fadeIn('fast');
        }
      } else {
        const modalTitle = 'Aviso';
        const modalDesc = 'Nenhum Contato Selecionado!';
        callWarningModal(modalTitle, modalDesc);
      }
    });

    bind('#confirmTransferAgents', 'click', function () {
      const optionSelected = $('#atendentesOnline option:selected').val();
      const optionSelectedText = $('#atendentesOnline option:selected').text();

      if (optionSelected == '0') {
        const modalTitle = 'Aviso';
        const modalDesc = 'Atendente Inválido!';
        callWarningModal(modalTitle, modalDesc);
      } else {
        socket.emit('bi-transferagent', {
          mobile: state.selectedMobile,
          fkid: optionSelected,
          fkname: optionSelectedText,
          message: '<strong>Atendimento Transferido para: ' + optionSelectedText + '</strong>',
        });
      }
    });

    bind('#buttonSignUp', 'click', function () {
      if (state.selectedMobile) {
        socket.emit('get_cliInfo', {
          mobile: state.selectedMobile,
        });
      } else {
        const modalTitle = 'Aviso';
        const modalDesc = 'Nenhum Contato Selecionado!';
        callWarningModal(modalTitle, modalDesc);
      }
    });

    bind('#buttonConsult', 'click', function () {
      window.location.href = '/atendente/consulta.html';
    });

    bind('#historyButton', 'click', function () {
      if (state.selectedMobile) {
        $('#historyButton').addClass('filaLoader');
        $('#historyButton').children().hide();
        $('#historyLoader').show();

        $('#chatHistory').empty();

        socket.emit('bi-lasthistory', {
          mobile: state.selectedMobile,
        });
      } else {
        const modalTitle = 'Aviso';
        const modalDesc = 'Nenhum Contato Selecionado!';
        callWarningModal(modalTitle, modalDesc);
      }
    });

    bind('#inputClient', 'click', function () {
      if (window.LMRuntime?.messagingProvider !== 'baileys')
        socket.emit('bi-templates', { fkid: agentFkid });

      $('#userInputModal').fadeIn('fast');
    });

    bind('#callMailingButton', 'click', function () {
      if (window.LMRuntime?.messagingProvider === 'baileys') return;
      $('#callMailingButton').addClass('filaLoader');
      $('#callMailingButton').children().hide();
      $('#mailingLoader').show();
      socket.emit('bi-mailativo');
    });

    bind('#imageInput', 'change', function () {
      void uploadFile($('#imageInput')[0].files[0], 'image').catch((error) =>
        callWarningModal('Falha no envio', error.message),
      );
    });

    bind('#videoInput', 'change', function () {
      void uploadFile($('#videoInput')[0].files[0], 'video').catch((error) =>
        callWarningModal('Falha no envio', error.message),
      );
    });

    bind('#audioInput', 'change', function () {
      void uploadFile($('#audioInput')[0].files[0], 'audio').catch((error) =>
        callWarningModal('Falha no envio', error.message),
      );
    });

    bind('#docInput', 'change', function () {
      void uploadFile($('#docInput')[0].files[0], 'document').catch((error) =>
        callWarningModal('Falha no envio', error.message),
      );
    });

    bind('#userInputMobile', 'keyup', () => {
      const inputMobile = $('#userInputMobile').val();
      const regx = new RegExp('[^0-9]', 'g');
      const mobileParam = inputMobile.replace(regx, '');
      if (mobileParam.length > 12) {
        $('#userInputMobile').unmask();
        $('#userInputMobile').mask('+99 99 99999-9999');
      } else {
        $('#userInputMobile').unmask();
        $('#userInputMobile').mask('+99 99 9999-99999');
      }
      document.getElementById('userInputMobile').setSelectionRange(1000, 1000);
    });

    return () => {
      disposed = true;
      pendingRequests.forEach((cancel) => cancel());
      bindings.splice(0).forEach((dispose) => dispose());
      composer?.sending(false);
    };
  }
  window.LMAttendanceActions = Object.freeze({ mount });
})();
