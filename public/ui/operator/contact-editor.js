(function () {
  'use strict';
  window.LMContactEditor = {
    attach(socket, selectedPhone) {
      const get = (id) => document.getElementById(id),
        root = get('signupModal'),
        button = get('singupButton');
      if (!root || !button) return;
      const notice = document.createElement('p');
      notice.className = 'op-outbound-status';
      notice.setAttribute('role', 'status');
      root.querySelector('.modal-body').append(notice);
      button.addEventListener('click', () => {
        if (root.dataset.pending === 'true') return;
        const name = get('userNome').value.trim(),
          codigoDoador = get('usercodigoDoador').value.trim(),
          mobile = selectedPhone();
        const issues = [];
        if (!name || name.length > 100)
          issues.push(['userNome', 'Informe o nome com até 100 caracteres.']);
        if (!codigoDoador || codigoDoador.length > 50)
          issues.push(['usercodigoDoador', 'Informe o código do doador com até 50 caracteres.']);
        if (!window.LMForms.validate(root, issues)) return;
        if (!socket.connected || !mobile) {
          notice.textContent = 'Selecione uma conversa e aguarde a conexão antes de salvar.';
          return;
        }
        const controls = [...root.querySelectorAll('input,button')].map((node) => [
          node,
          node.disabled,
        ]);
        root.dataset.pending = 'true';
        controls.forEach(([node]) => {
          node.disabled = true;
        });
        notice.textContent = 'Aguardando confirmação do servidor…';
        socket
          .timeout(30000)
          .emit('upd_cliInfo', { mobile, name, codigoDoador }, (error, result) => {
            root.dataset.pending = 'false';
            controls.forEach(([node, disabled]) => {
              node.disabled = disabled;
            });
            notice.dataset.error = String(Boolean(error || !result?.ok));
            if (error || !result?.ok) {
              notice.textContent = error
                ? 'Resultado não confirmado. Confira os dados do contato antes de repetir.'
                : result?.message || 'Não foi possível salvar. Seu preenchimento foi mantido.';
              button.focus();
              return;
            }
            const label = get('userInfoName' + mobile);
            if (label) label.textContent = name;
            notice.textContent = 'Dados confirmados.';
            socket.emit('bi-atendein', {});
            window.jQuery(root).fadeOut('fast');
          });
      });
    },
  };
})();
