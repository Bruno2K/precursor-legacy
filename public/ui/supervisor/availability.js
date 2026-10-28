/* Absence and opening-hours editor; replaces the legacy training toggle. */
(function () {
  'use strict';
  const get = (id) => document.getElementById(id),
    root = get('modalDflt2'),
    form = get('availability-form');
  let revision,
    loading = false;
  const days = [
    'Domingo',
    'Segunda-feira',
    'Terça-feira',
    'Quarta-feira',
    'Quinta-feira',
    'Sexta-feira',
    'Sábado',
  ];
  for (let day = 0; day < 7; day++) {
    const row = document.createElement('div');
    row.className = 'sup-week-row';
    row.innerHTML =
      '<label><input type="checkbox" data-week-enabled="' +
      day +
      '"><span>' +
      days[day] +
      '</span></label><input type="time" data-week-start="' +
      day +
      '" aria-label="Início: ' +
      days[day] +
      '"><span>até</span><input type="time" data-week-end="' +
      day +
      '" aria-label="Fim: ' +
      days[day] +
      '">';
    get('availability-week').append(row);
  }
  function holiday(value = {}) {
    const row = document.createElement('div');
    row.className = 'sup-holiday-row';
    const date = document.createElement('input');
    date.type = 'date';
    date.setAttribute('aria-label', 'Data do feriado');
    date.value = value.date || '';
    const name = document.createElement('input');
    name.placeholder = 'Nome do feriado';
    name.setAttribute('aria-label', 'Nome do feriado');
    name.maxLength = 100;
    name.value = value.name || '';
    const message = document.createElement('textarea');
    message.placeholder = 'Mensagem específica (opcional)';
    message.setAttribute('aria-label', 'Mensagem específica do feriado');
    message.maxLength = 2000;
    message.value = value.message || '';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-default';
    remove.textContent = 'Remover';
    remove.setAttribute('aria-label', 'Remover este feriado');
    remove.addEventListener('click', () => row.remove());
    row.append(date, name, message, remove);
    get('availability-holiday-list').append(row);
  }
  get('availability-add-holiday').addEventListener('click', () => {
    if (get('availability-holiday-list').children.length >= 60) return;
    holiday();
    get('availability-holiday-list').lastElementChild.querySelector('input').focus();
  });
  window.LMTabs?.mount(form);
  function show(settings) {
    get('switcher-basic2').checked = settings.manual.enabled;
    get('absence-message').value = settings.manual.message;
    get('schedule-enabled').checked = settings.schedule.enabled;
    const select = get('availability-timezone');
    if (![...select.options].some((o) => o.value === settings.timezone))
      select.add(new Option(settings.timezone, settings.timezone));
    select.value = settings.timezone;
    for (const day of settings.schedule.week) {
      form.querySelector('[data-week-enabled="' + day.day + '"]').checked = day.enabled;
      form.querySelector('[data-week-start="' + day.day + '"]').value = day.start;
      form.querySelector('[data-week-end="' + day.day + '"]').value = day.end;
    }
    get('outside-message').value = settings.outsideMessage;
    get('weekend-message').value = settings.weekendMessage;
    get('holiday-message').value = settings.holidayMessage;
    get('holiday-enabled').checked = settings.holidaysEnabled;
    get('availability-holiday-list').replaceChildren();
    settings.holidays.forEach(holiday);
  }
  function collect() {
    return {
      timezone: get('availability-timezone').value,
      manual: { enabled: get('switcher-basic2').checked, message: get('absence-message').value },
      schedule: {
        enabled: get('schedule-enabled').checked,
        week: days.map((_, day) => ({
          day,
          enabled: form.querySelector('[data-week-enabled="' + day + '"]').checked,
          start: form.querySelector('[data-week-start="' + day + '"]').value,
          end: form.querySelector('[data-week-end="' + day + '"]').value,
        })),
      },
      outsideMessage: get('outside-message').value,
      weekendMessage: get('weekend-message').value,
      holidayMessage: get('holiday-message').value,
      holidaysEnabled: get('holiday-enabled').checked,
      holidays: [...get('availability-holiday-list').children].map((row) => ({
        date: row.querySelector('input[type="date"]').value,
        name: row.querySelector('input:not([type="date"])').value,
        message: row.querySelector('textarea').value,
      })),
    };
  }
  function busy(value) {
    loading = value;
    root.dataset.pending = String(value);
    root.setAttribute('aria-busy', String(value));
    root.querySelectorAll('button,input,textarea,select').forEach((n) => (n.disabled = value));
    get('btnsaveedt').disabled = value || revision === undefined;
  }
  root.addEventListener('show.bs.modal', async () => {
    revision = undefined;
    busy(true);
    get('training-current').textContent = 'Carregando configuração…';
    try {
      const response = await fetch('/api/operation-availability', {
        credentials: 'same-origin',
        signal: AbortSignal.timeout?.(15000),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.message || 'Não foi possível carregar.');
      revision = result.revision;
      show(result.settings);
      get('training-current').textContent = result.configured
        ? 'Configuração atual carregada. Alterações só valem depois de salvar.'
        : 'As novas regras passam a valer após salvar e substituem o antigo modo de treinamento.';
    } catch (e) {
      get('training-current').textContent = e.message;
    } finally {
      busy(false);
      if (root.classList.contains('show') && !root.contains(document.activeElement))
        (revision === undefined
          ? root.querySelector('[data-bs-dismiss]')
          : get('switcher-basic2')
        ).focus();
    }
  });
  get('btnsaveedt').addEventListener('click', async () => {
    if (loading || revision === undefined) return;
    const settings = collect();
    busy(true);
    get('training-current').textContent = 'Salvando configuração…';
    try {
      const response = await fetch('/api/operation-availability', {
        method: 'PUT',
        signal: AbortSignal.timeout?.(15000),
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision, settings }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.message || 'Não foi possível salvar.');
      revision = result.revision;
      busy(false);
      window.jQuery(root).modal('hide');
    } catch (e) {
      get('training-current').textContent = e.message;
      busy(false);
    }
  });
})();
