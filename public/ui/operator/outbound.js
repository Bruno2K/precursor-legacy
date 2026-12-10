(function () {
  'use strict';
  function attach(socket) {
    const get = (id) => document.getElementById(id);
    const root = get('userInputModal');
    const button = get('callInputMobile');
    if (!root || !button) return;
    const baileys = window.LMRuntime?.messagingProvider === 'baileys';
    const sendsEnabled = window.LMRuntime?.providerSendsEnabled === true;
    const templateControl = get('userSelectTemplate');
    const messageControl = get('userInitialMessage');
    const title = root.querySelector('.modal-header-label');
    const notice = document.createElement('p');
    notice.className = 'op-outbound-status';
    notice.setAttribute('role', 'status');
    root.querySelector('.modal-body').append(notice);
    const messages = {
      400: 'Este telefone já está na fila ou em atendimento. Confira a carteira antes de iniciar.',
      69: 'O contato possui um retorno com outro atendente. Selecione outro contato.',
      70: 'Limite de atendimentos atingido. Encerre um atendimento antes de iniciar outro.',
      429: 'Limite de abordagens atingido. Aguarde antes de iniciar outro contato.',
    };
    function status(text, error = false) {
      notice.textContent = text;
      notice.dataset.error = String(error);
    }
    if (baileys) {
      if (title) title.textContent = 'Iniciar conversa pelo Baileys';
      templateControl.hidden = true;
      root.querySelector('label[for="userSelectTemplate"]')?.setAttribute('hidden', '');
      messageControl.hidden = false;
      root.querySelector('label[for="userInitialMessage"]')?.removeAttribute('hidden');
      button.textContent = 'Enviar mensagem e iniciar';
      get('callMailingButton')?.setAttribute('hidden', '');
      if (!sendsEnabled) {
        button.disabled = true;
        status(
          'Os envios estão desativados neste piloto. Para testar o receptivo, envie uma mensagem de outro telefone para a conta conectada.',
        );
      }
    }
    button.addEventListener('click', () => {
      if (root.dataset.pending === 'true') return;
      const mobile = get('userInputMobile').value.replace(/\D/g, '');
      const template = templateControl.value;
      const message = messageControl?.value.trim() || '';
      const issues = [];
      if (!/^\d{12,13}$/.test(mobile))
        issues.push(['userInputMobile', 'Informe o telefone completo, incluindo país e DDD.']);
      if (baileys && !message)
        issues.push(['userInitialMessage', 'Escreva a primeira mensagem do atendimento.']);
      if (!baileys && !template)
        issues.push(['userSelectTemplate', 'Selecione o modelo que será enviado ao contato.']);
      if (!window.LMForms.validate(root, issues)) return;
      if (!socket.connected) {
        status('Sem conexão. Aguarde a reconexão para iniciar.', true);
        return;
      }
      const controls = [...root.querySelectorAll('input,textarea,select,button')].map((node) => [
        node,
        node.disabled,
      ]);
      root.dataset.pending = 'true';
      controls.forEach(([node]) => {
        node.disabled = true;
      });
      const label = button.textContent;
      button.textContent = 'Iniciando…';
      status('Aguardando confirmação do servidor…');
      socket
        .timeout(30000)
        .emit(
          'bi-callinput',
          baileys
            ? { mobile, originalMobile: mobile, message }
            : { mobile, originalMobile: mobile, template },
          (error, result) => {
            root.dataset.pending = 'false';
            controls.forEach(([node, disabled]) => {
              node.disabled = disabled;
            });
            button.textContent = label;
            if (error || !result?.ok || result.status !== '200') {
              status(
                error
                  ? 'Resultado não confirmado. Confira a carteira antes de repetir.'
                  : result?.message ||
                      messages[result?.status] ||
                      'Não foi possível iniciar. Seu preenchimento foi mantido.',
                true,
              );
              button.focus();
              return;
            }
            get('userInputMobile').value = '';
            templateControl.value = '';
            if (messageControl) messageControl.value = '';
            status(
              baileys
                ? 'Conversa iniciada. A mensagem foi registrada para envio.'
                : 'Contato iniciado. O modelo foi registrado para envio.',
            );
            socket.emit('bi-atendein', {});
            window.jQuery(root).fadeOut('fast');
          },
        );
    });
  }
  window.LMOutbound = { attach };
})();
