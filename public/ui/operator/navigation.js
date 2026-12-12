(function () {
  'use strict';
  const topbar = document.querySelector('.op-topbar');
  window.LMHeader.mount(topbar, {
    role: 'operator',
    title: topbar?.querySelector('h1')?.textContent || 'Atendimento',
    heading: !document.querySelector('.work-desk, .decisions-page'),
  });
  const host = document.getElementById('sidebar');
  if (!host) return;
  const history = location.pathname.endsWith('consulta.html');
  const sidebar = window.LMSidebar.mount(host, 'operator');
  if (!history) {
    window.LMSidebar.preferences({
      host,
      extras: sidebar.extras,
      externalController: true,
      items: [
        { label: 'Respostas rápidas', id: 'buttonResponseEdit', icon: 'chat' },
        { label: 'Cor dos balões', id: 'buttonThemeEdit', icon: 'moon' },
        { label: 'Alterar avatar', className: 'engrenagem-icon', icon: 'team' },
      ],
    });
  }
  if (history) return;
  const dialog = document.createElement('div');
  dialog.id = 'avatarModal';
  dialog.className = 'modal';
  dialog.setAttribute('aria-labelledby', 'lm-avatar-title');
  dialog.innerHTML =
    '<section class="modal-content lm-avatar-content"><header class="modal-header"><h2 id="lm-avatar-title" class="modal-header-label">Seu avatar</h2><button class="close-icon" type="button" aria-label="Fechar avatar">×</button></header><div class="modal-body"><div class="lm-avatar-preview"><img id="lm-avatar-preview" alt="Prévia do avatar selecionado"><div><strong>Escolha seu avatar</strong><p>Selecione uma imagem e salve para atualizar seu perfil de atendimento.</p></div></div><div class="change-profile-modal" role="group" aria-label="Avatares disponíveis"></div><p class="lm-avatar-status" role="status"></p><div class="op-dialog-actions"><button type="button" class="modal-button close">Cancelar</button><button type="button" id="lm-avatar-save" class="modal-button">Salvar avatar</button></div></div></section>';
  document.body.append(dialog);
  const avatars = dialog.querySelector('.change-profile-modal');
  for (let i = 1; i <= 9; i++) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'user-pic-button';
    button.setAttribute('aria-label', 'Selecionar avatar ' + i);
    button.dataset.avatar = 'AVT-' + i;
    button.setAttribute('aria-pressed', 'false');
    const image = document.createElement('img');
    image.id = 'AVT-' + i;
    image.className = 'avatar-pic';
    image.src = '/atendente/assets/images/AVT-' + i + '.png';
    image.alt = '';
    button.append(image);
    avatars.append(button);
  }
})();
