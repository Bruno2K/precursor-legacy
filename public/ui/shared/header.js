/* One authenticated header; role controls only identity and navigation destination. */
(function () {
  'use strict';
  function mount(
    host,
    { role = 'operator', title = 'Atendimento', account, heading = true, loginPath } = {},
  ) {
    if (!host || host.dataset.headerMounted) return;
    host.dataset.headerMounted = 'true';
    host.classList.add('op-topbar', 'lm-topbar');
    const operator = role === 'operator';
    host.innerHTML =
      '<button type="button" class="op-icon op-mobile-nav" data-nav-toggle aria-label="Abrir navegação" aria-expanded="false"><i data-icon="menu"></i></button><a class="op-header-brand" aria-label="Retorna"><img src="/brand/retorna-on-light.svg" alt="" width="132" height="26"></a><h1></h1>' +
      '<div id="op-account-host"><button type="button" class="op-account lm-account-trigger" aria-label="Abrir menu da conta" aria-expanded="false" aria-controls="lm-account-panel"><span class="lm-account-avatar"><img alt=""><span data-account-dot data-state="syncing" aria-hidden="true"></span></span><span class="lm-account-identity"><small></small><strong></strong></span><svg class="lm-account-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button><section id="lm-account-panel" class="lm-account-panel" aria-label="Sua conta" hidden><h2 class="lm-account-panel-title">Conta</h2><div class="lm-account-section"><p>Conexão da sessão</p><div data-account-connection></div></div><div class="lm-account-section"><p>Aparência e preferências</p><button type="button" data-account-theme role="switch" aria-checked="false">Tema escuro</button><button type="button" data-account-options hidden>Preferências deste espaço</button></div><button type="button" id="buttonLogout" class="op-icon" aria-label="Sair da conta"><i data-icon="log-out" aria-hidden="true"></i><span>Sair da conta</span></button></section></div>';

    const titleNode = host.querySelector('h1');
    if (heading) titleNode.textContent = title;
    else {
      const context = document.createElement('span');
      context.className = 'lm-header-context';
      context.textContent = title;
      titleNode.replaceWith(context);
    }
    const name = host.querySelector('strong');
    name.id = operator ? 'user-name' : 'lboperador';
    name.textContent =
      account?.nome || sessionStorage.getItem('fkname') || (operator ? 'Atendente' : 'Supervisor');
    const profile = Number(account?.perfil || sessionStorage.getItem('perfil'));
    host.querySelector('.op-header-brand').href =
      role === 'professional'
        ? '/profissional/meu-dia'
        : operator
          ? '/atendente/chat.html'
          : profile === 1
            ? '/supervisor/report1.html'
            : '/supervisor/dashboard.html';
    host.querySelector('small').textContent =
      role === 'professional'
        ? 'Profissional'
        : profile === 1
          ? 'Gestor'
          : profile === 2 || !operator
            ? 'Supervisor'
            : 'Atendente';
    const avatar = account?.avatar || sessionStorage.getItem('avatar');
    const image = host.querySelector('.op-account img');
    image.id = operator ? 'user-profile-pic' : 'lm-account-avatar';
    image.src =
      '/atendente/assets/images/' + (/^AVT-[1-9]$/.test(avatar) ? avatar : 'AVT-1') + '.png';
    if (role === 'professional') {
      host.querySelector('[data-account-connection]').closest('.lm-account-section').remove();
      host.querySelector('[data-account-dot]').hidden = true;
    }
    const trigger = host.querySelector('.lm-account-trigger'),
      panel = host.querySelector('#lm-account-panel');
    const theme = panel.querySelector('[data-account-theme]');
    const preferences = panel.querySelector('[data-account-options]');
    function syncAppearance() {
      theme.setAttribute('aria-checked', String(window.LMTheme?.get() === 'dark'));
      preferences.hidden = !document.querySelector('[data-settings-toggle]');
    }
    theme.addEventListener('click', () => {
      if (!window.LMTheme) return;
      window.LMTheme.set(window.LMTheme.get() === 'dark' ? 'light' : 'dark');
      syncAppearance();
    });
    preferences.addEventListener('click', () => {
      const settings = document.querySelector('[data-settings-toggle]');
      if (!settings) return;
      setOpen(false, true);
      window.LMSidebar?.close();
      settings.click();
    });
    function setOpen(open, restore = false) {
      if (open) syncAppearance();
      panel.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
      if (restore) trigger.focus();
    }
    trigger.addEventListener('click', () => setOpen(panel.hidden));
    document.addEventListener('click', (event) => {
      if (!host.querySelector('#op-account-host').contains(event.target)) setOpen(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !panel.hidden) {
        event.preventDefault();
        setOpen(false, true);
      }
    });
    host.querySelector('#op-account-host').addEventListener('focusout', (event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    });
    window.LMHeader.openAccount = () => setOpen(true);
    if (!operator || loginPath)
      host
        .querySelector('#buttonLogout')
        .addEventListener('click', () => window.LMLogout?.(loginPath));
  }
  window.LMHeader = { mount };
})();
