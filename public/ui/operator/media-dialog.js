(function () {
  'use strict';
  const dialog = document.getElementById('mediaModal');
  if (!dialog) return;
  function prepare() {
    const name = document.getElementById('userMobileSpan')?.textContent.trim();
    document.getElementById('lm-media-recipient').textContent =
      name && name !== 'Selecione uma conversa' ? 'Conversa com ' + name : 'Conversa selecionada';
    document.getElementById('lm-media-flow').textContent = window.LMRuntime?.localTestMode
      ? 'Ambiente de teste: os envios externos estão desativados.'
      : 'Após escolher um arquivo, o envio começa automaticamente.';
  }
  window.LMMediaDialog = { prepare };
})();
