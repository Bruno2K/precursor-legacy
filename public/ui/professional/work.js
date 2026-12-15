(function () {
  'use strict';
  const el = (id) => document.getElementById(id);
  const make = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  const link = (label, url) => {
    const a = make('a', label);
    a.href = url;
    return a;
  };
  const view = location.pathname.split('/').pop(),
    details = view === 'compromisso',
    history = view === 'atendimentos';
  const title = details ? 'Detalhe do atendimento' : history ? 'Meus atendimentos' : 'Meu dia';
  document.title = title + ' · Retorna';
  document.querySelector('h1').textContent = title;
  let accountId;
  function mountAccount(account) {
    if (accountId === account.id) return;
    const changed =
      accountId ||
      (sessionStorage.getItem('fkid') && sessionStorage.getItem('fkid') !== account.id);
    sessionStorage.setItem('fkid', account.id);
    sessionStorage.setItem('perfil', '4');
    sessionStorage.setItem('fkname', account.nome);
    if (changed) {
      location.reload();
      return;
    }
    accountId = account.id;
    window.LMHeader.mount(el('account-header'), {
      role: 'professional',
      account,
      heading: false,
      title: 'Área profissional',
      loginPath: '/profissional/',
    });
    window.LMSidebar.mount(el('sidebar'), 'professional', { manager: false });
    window.LMTheme.sync();
  }
  const params = new URLSearchParams(location.search);
  let page = 0,
    version = 0;
  const filter = history ? make('select', '') : make('input', '');
  if (!details) {
    filter.id = 'selection';
    const label = make('label', history ? 'Período' : 'Data da agenda');
    label.htmlFor = filter.id;
    if (history) {
      for (const [value, text] of [
        ['upcoming', 'Próximos'],
        ['past', 'Anteriores'],
      ]) {
        const option = make('option', text);
        option.value = value;
        filter.append(option);
      }
    } else {
      filter.type = 'date';
    }
    filter.onchange = () => {
      page = 0;
      load();
    };
    el('filters').append(label, filter);
  } else el('filters').append(link('Meus atendimentos', '/profissional/atendimentos'));
  const states = {
    scheduled: 'Agendado',
    cancelled: 'Cancelado',
    completed: 'Realizado',
    no_show: 'Não compareceu',
  };
  async function load() {
    const current = ++version;
    el('records').replaceChildren();
    el('paging').replaceChildren();
    el('status').textContent = 'Carregando atendimentos…';
    const q = new URLSearchParams({ page });
    if (history) q.set('period', filter.value);
    else if (!details && filter.value) q.set('date', filter.value);
    try {
      const id = params.get('id');
      if (details && !id) throw Error('Atendimento indisponível.');
      const response = await fetch(
        '/api/professional/bookings' + (details ? '/' + encodeURIComponent(id) : '') + '?' + q,
        { cache: 'no-store' },
      );
      if (current !== version) return;
      if (response.status === 401) {
        location.replace('/profissional/');
        return;
      }
      if (!response.ok)
        throw Error(
          response.status === 404
            ? 'Atendimento indisponível.'
            : 'Não foi possível carregar a agenda.',
        );
      const data = await response.json();
      if (current !== version) return;
      mountAccount(data.account);
      if (!history && !details) filter.value = data.date;
      const fmt = new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: data.timeZone,
      });
      const hour = new Intl.DateTimeFormat('pt-BR', {
        timeStyle: 'short',
        timeZone: data.timeZone,
      });
      const isDay = !history && !details;
      for (const row of data.rows) {
        const card = make('article', '');
        const start = Number(row.start_ms);
        if (isDay) {
          const time = make('time', hour.format(start));
          time.dateTime = new Date(start).toISOString();
          time.className = 'booking-start';
          card.append(time);
        }
        card.append(
          make('strong', row.patient),
          make('p', row.service),
          make('p', isDay ? states[row.status] : fmt.format(start) + ' · ' + states[row.status]),
        );
        if (details) card.append(make('p', 'Término previsto · ' + fmt.format(Number(row.end_ms))));
        else
          card.append(
            link(
              'Ver atendimento de ' + row.patient,
              '/profissional/compromisso?id=' + encodeURIComponent(row.id),
            ),
          );
        el('records').append(card);
      }
      el('status').textContent = data.rows.length
        ? 'Horários em ' + data.timeZone
        : 'Nenhum atendimento neste período.';
      for (const [enabled, label, step] of [
        [page > 0, 'Anterior', -1],
        [data.hasMore, 'Próxima', 1],
      ])
        if (enabled) {
          const b = make('button', label);
          b.onclick = () => {
            page += step;
            load();
          };
          el('paging').append(b);
        }
    } catch (error) {
      if (current !== version) return;
      el('status').textContent = error.message;
      const b = make('button', 'Tentar novamente');
      b.onclick = load;
      el('paging').append(b);
    }
  }
  window.addEventListener('pagehide', () => {
    version++;
    el('records').replaceChildren();
    el('status').textContent = '';
    el('paging').replaceChildren();
  });
  window.addEventListener('pageshow', async () => {
    try {
      const response = await fetch('/auth/me', { cache: 'no-store' });
      if (response.ok) {
        const actor = await response.json();
        if (Number(actor.perfil) === 4) mountAccount(actor);
      }
    } catch {
      /* The agenda request also checks the session. */
    }
    load();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) load();
  });
})();
