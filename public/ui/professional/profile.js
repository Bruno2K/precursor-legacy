(function () {
  'use strict';
  const manager = location.pathname === '/supervisor/perfil-profissional';
  const byId = (id) => document.getElementById(id);
  const status = byId('profile-status'),
    profile = byId('agenda-configuration'),
    directory = byId('profile-directory');
  const weekdays = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
  const params = new URLSearchParams(location.search);
  const teamApi = '/api/team/professionals';
  let people = [],
    selected = params.get('profissional') || '',
    current,
    saving = false,
    turn = 0,
    mode = 'services';
  const settingsPath = () =>
    manager
      ? teamApi + '/' + encodeURIComponent(selected) + '/profile'
      : '/api/professional/profile';
  const revision = () => current.professional.revision;
  function element(tag, label, properties = {}) {
    const node = document.createElement(tag);
    if (label) node.textContent = label;
    return Object.assign(node, properties);
  }
  function field(label, control) {
    const node = element('label', label);
    node.append(control);
    return node;
  }
  function button(label, handler) {
    const control = element('button', label, { type: handler ? 'button' : 'submit' });
    if (handler) control.addEventListener('click', handler);
    return control;
  }
  function options(select, items, selected, empty) {
    select.replaceChildren(
      ...items.map(({ id, displayName }) => element('option', displayName, { value: id })),
    );
    if (!items.length) select.append(element('option', empty, { value: '' }));
    if (items.some((item) => item.id === selected)) select.value = selected;
  }
  function form(fields, label, save) {
    const node = element('form', '', { className: 'profile-editor' });
    node.append(...fields, button(label));
    node.addEventListener('submit', (event) => {
      event.preventDefault();
      write(save);
    });
    return node;
  }
  async function write(save) {
    if (saving) return;
    saving = true;
    const controls = [
      ...document.querySelectorAll('main input,main select,main textarea,main button'),
    ].filter((c) => !c.disabled);
    controls.forEach((c) => {
      c.disabled = true;
    });
    status.textContent = '';
    try {
      await save();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      saving = false;
      controls.forEach((c) => {
        c.disabled = false;
      });
    }
  }
  async function api(path, payload, method = 'POST') {
    const response = await fetch(path, {
      cache: 'no-store',
      ...(payload === undefined
        ? {}
        : {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }),
    });
    if (response.status === 401) {
      location.assign(manager ? '/supervisor/' : '/profissional/');
      throw Error('Entre novamente.');
    }
    const body = await response.json();
    if (!response.ok) throw Error(body.message || 'Não foi possível carregar a configuração.');
    return body;
  }
  function hoursLabel(value) {
    return [Math.floor(value / 60), value % 60]
      .map((part) => String(part).padStart(2, '0'))
      .join(':');
  }

  function minute(value) {
    if (value === '24:00') return 1440;
    const match = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(value);
    if (!match)
      throw Error('Informe horas no formato HH:mm. Use 24:00 somente para encerrar o dia.');
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function renderHours(pane, periods) {
    const rows = element('div');
    function row(period) {
      const rowItem = element('div', '', {
        className: 'lm-agenda-fields',
        role: 'group',
        ariaLabel: 'Faixa semanal',
      });
      const weekday = element('select', '', { name: 'weekday' });
      weekday.append(
        ...weekdays.map((label, index) => element('option', label, { value: index + 1 })),
      );
      weekday.value = period.weekday;
      const from = element('input', '', {
        required: true,
        name: 'from',
        value: hoursLabel(period.startMinute),
        maxLength: 5,
        size: 6,
      });
      const to = element('input', '', {
        required: true,
        name: 'to',
        value: hoursLabel(period.endMinute),
        maxLength: 5,
        size: 6,
      });
      rowItem.append(
        field('Dia', weekday),
        field('Início (HH:mm)', from),
        field('Fim (HH:mm)', to),
        button('Retirar faixa', () => rowItem.remove()),
      );
      rows.append(rowItem);
    }
    for (const period of periods) row(period);
    const add = button('Adicionar faixa', () =>
      row({ weekday: 1, startMinute: 540, endMinute: 1020 }),
    );
    const editor = form([rows, add], 'Salvar expediente', async () => {
      const hours = Array.from(rows.children, (item) => ({
        weekday: Number(item.querySelector('[name="weekday"]').value),
        startMinute: minute(item.querySelector('[name="from"]').value),
        endMinute: minute(item.querySelector('[name="to"]').value),
      }));
      const result = await api(settingsPath() + '/hours', { revision: revision(), hours }, 'PUT');
      await loadProfile(
        'Expediente atualizado.' +
          (result.conflicts.length || result.bookingConflicts.length
            ? ' Foram mantidos ' +
              result.bookingConflicts.length +
              ' agendamento(s) e ' +
              result.conflicts.length +
              ' bloqueio(s) afetados.'
            : ''),
      );
    });
    pane.append(editor);
  }

  function serviceForm(pane, selected) {
    const name = element('input', '', {
      required: true,
      maxLength: 100,
      value: selected?.displayName ?? '',
    });
    const duration = element('input', '', {
      type: 'number',
      required: true,
      min: 1,
      max: 1440,
      value: selected?.durationMinutes ?? '',
    });
    const type = element('select');
    options(
      type,
      [
        { id: 'both', displayName: 'Primeira consulta e retorno' },
        { id: 'first_appointment', displayName: 'Primeira consulta' },
        { id: 'follow_up', displayName: 'Retorno' },
      ],
      selected?.consultationType,
      '',
    );
    const instruction = element('textarea', '', {
      maxLength: 1000,
      value: selected?.adminInstruction ?? '',
      rows: 2,
    });
    const reply = element('textarea', '', {
      maxLength: 1000,
      value: selected?.quickReply ?? '',
      rows: 2,
    });
    const returnDays = element('input', '', {
      type: 'number',
      min: 1,
      max: 365,
      value: selected?.returnDays ?? '',
    });
    pane.append(
      form(
        [
          field('Serviço', name),
          field('Tipo de consulta', type),
          field('Duração em minutos', duration),
          field('Instrução administrativa', instruction),
          field('Resposta rápida do serviço', reply),
          field('Prazo de retorno em dias corridos', returnDays),
        ],
        selected ? 'Salvar serviço' : 'Cadastrar serviço',
        async () => {
          const result = await api(
            settingsPath() + '/services' + (selected ? '/' + selected.id : ''),
            {
              displayName: name.value,
              durationMinutes: Number(duration.value),
              consultationType: type.value,
              adminInstruction: instruction.value,
              quickReply: reply.value,
              returnDays: returnDays.value === '' ? null : Number(returnDays.value),
              revision: revision(),
            },
            selected ? 'PUT' : 'POST',
          );
          await loadProfile('Serviço salvo.', result.id);
        },
      ),
    );
  }

  function renderProfile(selectedService) {
    const entry = people.find((row) => row.id === selected);
    const heading = element('h2', current.professional.displayName, { tabIndex: -1 });
    const nav = element('div', '', {
      className: 'profile-switch',
      role: 'group',
      ariaLabel: 'Configurações individuais',
    });
    const editor = element('div');
    const tabs = [
      [
        'services',
        'Serviços e tipos de consulta',
        () => {
          const list = [{ id: '', displayName: 'Cadastrar serviço' }, ...current.services];
          const choice = element('select');
          options(choice, list, selectedService ?? current.services[0]?.id, '');
          const service = element('div');
          const draw = () => {
            service.replaceChildren();
            serviceForm(
              service,
              current.services.find((item) => item.id === choice.value),
            );
          };
          choice.addEventListener('change', draw);
          draw();
          editor.append(field('Escolher serviço para configurar', choice), service);
        },
      ],
      [
        'hours',
        'Expediente semanal',
        () => {
          if (!current.timeZone) {
            editor.append(
              element(
                'p',
                'O expediente fica disponível após a gestão definir o fuso em Regras da clínica.',
              ),
            );
            return;
          }
          editor.append(element('p', 'Fuso da clínica: ' + current.timeZone));
          renderHours(editor, current.hours);
        },
      ],
    ];
    function show(key) {
      mode = key;
      for (const control of nav.querySelectorAll('button'))
        control.setAttribute('aria-pressed', String(control.dataset.mode === key));
      editor.replaceChildren();
      tabs.find(([name]) => name === key)[2]();
    }
    for (const [key, label] of tabs) {
      const control = button(label, () => show(key));
      control.dataset.mode = key;
      nav.append(control);
    }
    profile.replaceChildren(heading);
    if (entry && !entry.user_id) {
      const name = element('input', '', {
        required: true,
        maxLength: 100,
        value: entry.display_name,
      });
      profile.append(
        form([field('Nome do cadastro agendável', name)], 'Salvar nome', async () => {
          await api(
            teamApi + '/' + encodeURIComponent(selected),
            { displayName: name.value.trim(), revision: revision() },
            'PUT',
          );
          await loadDirectory(selected);
          await loadProfile('Nome atualizado.');
        }),
      );
    } else if (entry)
      profile.append(
        element('p', 'Para alterar o nome, edite a conta vinculada em Equipe e acessos.'),
      );
    profile.append(nav, editor);
    show(mode);
  }
  async function loadProfile(notice = '', serviceId) {
    const request = ++turn;
    if (manager && !selected) {
      profile.hidden = true;
      status.textContent = 'Selecione ou cadastre um profissional.';
      return;
    }
    profile.hidden = true;
    status.textContent = 'Carregando perfil…';
    try {
      const result = await api(settingsPath());
      if (request !== turn) return;
      current = result;
      renderProfile(serviceId);
      profile.hidden = false;
      status.textContent = notice;
      if (notice) profile.querySelector('h2').focus();
    } catch (error) {
      if (request === turn) status.textContent = error.message;
    }
  }
  async function loadDirectory(preferred) {
    people = await api(teamApi);
    const choice = element('select');
    const noLogin = params.get('conta') && !people.some((p) => p.user_id === params.get('conta'));
    const linked = people.find((p) => p.user_id === params.get('conta'));
    selected = preferred ?? (linked?.id || selected);
    options(
      choice,
      [
        { id: '', displayName: 'Selecione um profissional' },
        ...people.map((p) => ({
          id: p.id,
          displayName: p.display_name + (p.user_id ? '' : ' · sem acesso'),
        })),
      ],
      selected,
      '',
    );
    selected = choice.value;
    choice.addEventListener('change', () => {
      selected = choice.value;
      mode = 'services';
      loadProfile();
    });
    const name = element('input', '', { maxLength: 100, required: true });
    const add = element('details');
    add.append(
      element('summary', 'Cadastrar profissional sem conta'),
      form([field('Nome do novo profissional', name)], 'Cadastrar profissional', async () => {
        const saved = await api(teamApi, { displayName: name.value.trim() });
        await loadDirectory(saved.id);
        await loadProfile('Profissional cadastrado.');
      }),
    );
    directory.replaceChildren(field('Profissional', choice), add);
    if (noLogin)
      directory.prepend(
        element(
          'p',
          'Esta conta ainda não tem um cadastro agendável vinculado. Faça o vínculo em Equipe e acessos.',
        ),
      );
    directory.hidden = false;
  }
  async function initialize() {
    const account = await api('/auth/me');
    if (account.id !== sessionStorage.getItem('fkid')) {
      sessionStorage.setItem('fkid', account.id);
      sessionStorage.setItem('perfil', account.perfil);
      sessionStorage.setItem('fkname', account.nome);
      location.reload();
      return;
    }
    const role = manager ? 'supervisor' : 'professional';
    window.LMHeader.mount(byId('account-header'), {
      role,
      account,
      title: manager ? 'Pessoas' : 'Área profissional',
      heading: false,
      loginPath: manager ? '/supervisor/' : '/profissional/',
    });
    window.LMSidebar.mount(byId('sidebar'), role, { manager });
    window.LMTheme.sync();
    if (manager) {
      byId('team-return').hidden = false;
      await loadDirectory();
    } else byId('profile-title').textContent = 'Meu perfil';
    await loadProfile();
  }
  initialize().catch((error) => {
    status.textContent = error.message;
  });
})();
