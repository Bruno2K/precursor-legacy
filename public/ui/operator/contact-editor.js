(function () {
  'use strict';
  const field = (key) => document.querySelector('[data-customer-field="' + key + '"]');
  const keys = [
    'fullName',
    'birthDate',
    'email',
    'additionalPhone',
    'cpf',
    'postalCode',
    'street',
    'addressNumber',
    'addressComplement',
    'neighborhood',
    'city',
    'state',
    'source',
    'notes',
    'relationshipStatus',
    'contactPreference',
  ];
  const defaults = { relationshipStatus: 'active', contactPreference: 'whatsapp' };
  function hydrate(payload = {}) {
    const record = payload.customer || {};
    keys.forEach((key) => {
      const control = field(key);
      if (control)
        control.value = record[key] ?? (key === 'fullName' ? payload.nome : defaults[key]) ?? '';
    });
    document.getElementById('usercodigoDoador').value = payload.codigoDoador || '';
    const modal = document.getElementById('signupModal');
    modal.querySelector('.op-outbound-status')?.replaceChildren();
    window.LMForms?.clear(modal);
  }
  function attach(socket, selectedPhone) {
    const root = document.getElementById('signupModal');
    const button = document.getElementById('singupButton');
    if (!root || !button) return;
    const notice = document.createElement('p');
    notice.className = 'op-outbound-status';
    notice.setAttribute('role', 'status');
    root.querySelector('.modal-body').append(notice);
    button.addEventListener('click', () => {
      if (root.dataset.pending === 'true') return;
      const mobile = selectedPhone();
      const data = Object.fromEntries(keys.map((key) => [key, field(key)?.value.trim() || '']));
      const codigoDoador = document.getElementById('usercodigoDoador').value.trim();
      const issues = [];
      if (!data.fullName || data.fullName.length > 100)
        issues.push(['customer-fullName', 'Informe o nome com até 100 caracteres.']);
      if (!codigoDoador || codigoDoador.length > 50)
        issues.push(['usercodigoDoador', 'Informe o código do cliente com até 50 caracteres.']);
      if (data.email && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(data.email))
        issues.push(['customer-email', 'E-mail inválido.']);
      if (data.additionalPhone && !/^\\d{8,15}$/.test(data.additionalPhone))
        issues.push(['customer-additionalPhone', 'Use de 8 a 15 dígitos no telefone adicional.']);
      if (data.cpf && !/^\\d{11}$/.test(data.cpf))
        issues.push(['customer-cpf', 'CPF deve conter 11 dígitos.']);
      if (data.postalCode && !/^\\d{8}$/.test(data.postalCode))
        issues.push(['customer-postalCode', 'CEP deve conter 8 dígitos.']);
      if (data.state && !/^[a-zA-Z]{2}$/.test(data.state))
        issues.push(['customer-state', 'Informe uma UF com duas letras.']);
      if (!window.LMForms.validate(root, issues)) return;
      if (!socket.connected || !mobile) {
        notice.textContent = 'Selecione uma conversa e aguarde a conexão antes de salvar.';
        return;
      }
      const controls = [...root.querySelectorAll('input,button,select,textarea')].map((node) => [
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
        .emit('upd_cliInfo', { mobile, codigoDoador, ...data }, (error, result) => {
          root.dataset.pending = 'false';
          controls.forEach(([node, disabled]) => {
            node.disabled = disabled;
          });
          notice.dataset.error = String(Boolean(error || !result?.ok));
          if (error || !result?.ok) {
            notice.textContent = error
              ? 'Resultado não confirmado. Confira os dados do cliente antes de repetir.'
              : result?.message || 'Não foi possível salvar. Seu preenchimento foi mantido.';
            button.focus();
            return;
          }
          const label = document.getElementById('userInfoName' + mobile);
          if (label) label.textContent = data.fullName;
          notice.textContent = 'Dados confirmados.';
          socket.emit('bi-atendein', {});
          window.jQuery(root).fadeOut('fast');
        });
    });
  }
  window.LMContactEditor = { attach, hydrate };
})();
