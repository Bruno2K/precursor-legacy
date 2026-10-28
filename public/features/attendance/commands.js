(function () {
  'use strict';
  function create({
    state,
    socket,
    agent,
    $,
    security: LMSecurity,
    renderers,
    dates,
    mediaUpload,
    localMode = false,
    uploadUrl,
    fileUrl,
    composer,
    logout,
    palette,
  }) {
    const { id: agentFkid, name: agentFkname } = agent;
    const { getTime } = dates;
    const { messageImageRight, messageAudioRight, messageAttachRight } = renderers;

    let mediaUploader;
    function uploadMedia(file, type) {
      if (!mediaUploader)
        mediaUploader = mediaUpload.create({
          socket,
          getRecipient: () => state.selectedMobile,
          uploadUrl,
          fileUrl,
          createId: () => LMSecurity.id(),
          localMode,
          onConfirmed: async (result) => {
            const time = await getTime();
            let component;
            if (result.type === 'image') component = messageImageRight(result.url, '', time);
            else if (result.type === 'audio') component = messageAudioRight(result.url, '', time);
            else component = messageAttachRight(result.url, '', time);
            $('#chat' + result.mobile).append(component);
            document.getElementById('chat' + result.mobile)?.scrollBy(0, 999999999);
            $('#mediaModal').css('display', 'none');
          },
        });
      return mediaUploader.upload(file, type);
    }
    function uploadFile(file, type) {
      return uploadMedia(file, type).then((result) => result.hashfile);
    }

    function logoutAgent() {
      return logout();
    }

    function callMobile(mobile) {
      $('#mailingModal').fadeOut('fast');
      socket.emit('bi-atendemail', {
        fkid: agentFkid,
        fkname: agentFkname,
        mobile: mobile,
      });
    }

    function openChat(id) {
      if (!state.canSwitchConversation) return;
      const mobile = String(id).replace(/^list/, '');
      const panel = document.getElementById('chat' + mobile);
      const card = document.getElementById('list' + mobile);
      if (!panel || !card) return;
      state.selectedMobile = mobile;
      composer?.select(
        mobile,
        document.getElementById('protocol' + mobile)?.textContent.trim() || '',
      );
      document.querySelectorAll('#chatPanel > [id^="chat"]').forEach((entry) => {
        entry.classList.toggle('closedChat', entry !== panel);
      });
      document
        .querySelectorAll('.user-list-item')
        .forEach((entry) => entry.classList.toggle('activeChat', entry === card));
      document.getElementById('userChatAvatar')?.classList.remove('closedChat');
      document.getElementById('closeChatButton')?.classList.remove('closedChat');
      const name = document.getElementById('userMobileSpan');
      if (name)
        name.textContent = document.getElementById('userInfoName' + mobile)?.textContent || mobile;
      const unread = document.getElementById('notifyUser' + mobile);
      if (unread) unread.textContent = '';
      panel.scrollBy(0, panel.scrollHeight);
    }

    function callWarningModal(title, desc) {
      const descriptions = {
        'Não Há Nenhum Histórico Desse Contato!':
          'Não encontramos mensagens anteriores para este contato.',
        'Nenhum Atendimento Selecionado!': 'Selecione uma conversa para continuar.',
        'Nenhum Atendimento Iniciado!': 'Selecione uma conversa para continuar.',
        'Nenhum Atendente Online!':
          'Não há outro atendente disponível para receber a transferência.',
        'Campo de Texto Vazio!': 'Escreva uma mensagem antes de enviar.',
      };
      desc = descriptions[desc] || desc;
      if (title === 'Aviso') title = 'Antes de continuar';
      $('#warningModalTitle').text(title);
      $('#warningModalDesc').text(desc);
      $('#warningModal').fadeIn('fast');
    }

    function callWarningModalWrong(title, desc) {
      $('#warningModalWrongNumberTitle').text(title);
      $('#warningModalWrongNumberDesc').text(desc);
      $('#warningModalWrongNumber').fadeIn('fast');
    }

    function callSuccessModal(title, desc) {
      $('#succesModalTitle').text(title);
      $('#succesModalDesc').text(desc);
      $('#succesModal').fadeIn('fast');
    }

    function selectTheme(theme) {
      palette?.apply(theme);
    }

    function uploadAudioFile(file) {
      return uploadMedia(file, 'audio');
    }

    function removeFromList(mobile) {
      $('#chat' + mobile).remove();
      $('#list' + mobile).remove();
    }

    return Object.freeze({
      uploadFile,
      uploadAudioFile,
      logoutAgent,
      callMobile,
      openChat,
      callWarningModal,
      callWarningModalWrong,
      callSuccessModal,
      selectTheme,
      removeFromList,
    });
  }
  window.LMAttendanceCommands = Object.freeze({ create });
})();
