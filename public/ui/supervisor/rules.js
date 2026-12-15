(function () {
  'use strict';
  if (window.LMRuntime?.messagingProvider === 'baileys')
    document.querySelector('[data-rules-legacy]').hidden = true;
  const form = document.getElementById('clinic-zone-form');
  if (!form) return;
  const status = document.getElementById('clinic-zone-status');
  const input = document.getElementById('clinic-zone-value');
  const button = form.querySelector('button');
  const path = '/api/agenda/time-zone';
  async function load() {
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw Error('Não foi possível consultar o fuso da clínica.');
    const data = await response.json();
    input.value = data.timeZone || '';
    form.hidden = !data.canChange;
    status.textContent = data.canChange ? '' : 'Fuso em uso: ' + data.timeZone + '.';
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    try {
      const response = await fetch(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeZone: input.value.trim() }),
      });
      if (!response.ok)
        throw Error((await response.json()).message || 'Não foi possível salvar o fuso.');
      await load();
      if (!form.hidden) status.textContent = 'Fuso da clínica salvo.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  load().catch((error) => {
    status.textContent = error.message;
  });
})();
