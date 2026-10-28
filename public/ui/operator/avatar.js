(function () {
  'use strict';
  const dialog = document.getElementById('avatarModal');
  if (!dialog) return;
  const choices = [...dialog.querySelectorAll('[data-avatar]')],
    status = dialog.querySelector('[role="status"]'),
    save = document.getElementById('lm-avatar-save');
  let socket,
    candidate = 'AVT-1';
  const valid = (value) => /^AVT-[1-9]$/.test(value);
  const image = (value) => '/atendente/assets/images/' + value + '.png';
  function choose(value) {
    candidate = valid(value) ? value : 'AVT-1';
    document.getElementById('lm-avatar-preview').src = image(candidate);
    choices.forEach((b) => {
      const selected = b.dataset.avatar === candidate;
      b.setAttribute('aria-pressed', String(selected));
      if (selected) b.setAttribute('data-dialog-initial-focus', '');
      else b.removeAttribute('data-dialog-initial-focus');
    });
  }
  function busy(value) {
    dialog.dataset.pending = String(value);
    dialog.setAttribute('aria-busy', String(value));
    dialog.querySelectorAll('button').forEach((b) => (b.disabled = value));
  }
  document.querySelector('.engrenagem-icon').addEventListener('click', () => {
    choose(sessionStorage.getItem('avatar'));
    status.textContent = '';
    window.jQuery(dialog).fadeIn('fast');
  });
  choices.forEach((b, index) => {
    b.addEventListener('click', () => choose(b.dataset.avatar));
    b.addEventListener('keydown', (e) => {
      const delta = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3 }[e.key];
      if (!delta) return;
      e.preventDefault();
      const next = choices[(index + delta + choices.length) % choices.length];
      next.focus();
      next.click();
    });
  });
  save.addEventListener('click', () => {
    if (dialog.dataset.pending === 'true') return;
    if (!socket?.connected) {
      status.textContent = 'Sem conexão. Aguarde para salvar seu avatar.';
      return;
    }
    const selection = candidate;
    busy(true);
    status.textContent = 'Salvando avatar…';
    socket
      .timeout(30000)
      .emit(
        'upd_avatar',
        { avatar: selection, fkid: sessionStorage.getItem('fkid') },
        (error, result) => {
          busy(false);
          if (error || !result?.ok) {
            status.textContent = error
              ? 'Resultado não confirmado. Reabra o acesso para conferir antes de repetir.'
              : result?.message || 'Não foi possível salvar. Tente novamente.';
            save.focus();
            return;
          }
          sessionStorage.setItem('avatar', selection);
          document.getElementById('user-profile-pic').src = image(selection);
          status.textContent = 'Avatar atualizado.';
          window.jQuery(dialog).fadeOut('fast');
        },
      );
  });
  window.LMAvatar = {
    attach(value) {
      socket = value;
      socket.lmInlineErrors.add('upd_avatar');
    },
  };
})();
