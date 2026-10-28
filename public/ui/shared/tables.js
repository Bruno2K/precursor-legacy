/* Shared viewport-aware pagination for native tables and DataTables. */
(function () {
  'use strict';
  const managers = new Map();
  let frame;
  function capacity(table, { rowHeight = 56, reserve = 74, ignoreHeight = 0 } = {}) {
    const top = table.getBoundingClientRect().top - ignoreHeight,
      head = table.tHead?.getBoundingClientRect().height || 38;
    return Math.max(
      1,
      Math.min(100, Math.floor((innerHeight - top - head - reserve) / rowHeight) || 1),
    );
  }
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => managers.forEach((m) => m.refresh()));
  }
  function plain(table) {
    if (managers.has(table) || !table.tBodies.length) return;
    let page = 0,
      size = 5,
      choice = 'auto';
    const body = table.tBodies[0],
      nav = document.createElement('nav');
    nav.className = 'lm-table-pager';
    nav.setAttribute(
      'aria-label',
      'Paginação: ' + (table.getAttribute('aria-label') || 'registros'),
    );
    const label = document.createElement('span');
    label.setAttribute('role', 'status');
    const prev = document.createElement('button'),
      next = document.createElement('button');
    prev.type = next.type = 'button';
    prev.textContent = 'Anterior';
    next.textContent = 'Próxima';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Linhas por página');
    for (const [value, text] of [
      ['auto', 'Ajustar à tela'],
      ['5', '5 linhas'],
      ['10', '10 linhas'],
      ['20', '20 linhas'],
      ['50', '50 linhas'],
    ])
      select.add(new Option(text, value));
    nav.append(label, select, prev, next);
    const wrapper = table.closest('.sup-table-scroll,.table-responsive,.lm-table-scroll') || table;
    wrapper.after(nav);
    function refresh() {
      if (!table.getClientRects().length) return;
      const rows = [...body.rows].filter(
        (r) => !r.matches('.lm-record-detail,[data-sup-empty]') && !r.querySelector('td[colspan]'),
      );
      const measured = rows.find((r) => !r.hidden)?.getBoundingClientRect().height;
      size =
        choice === 'auto'
          ? capacity(table, { rowHeight: Math.max(48, measured || 56) })
          : Number(choice);
      const pages = Math.max(1, Math.ceil(rows.length / size));
      page = Math.min(page, pages - 1);
      rows.forEach((r, i) => (r.hidden = i < page * size || i >= (page + 1) * size));
      label.textContent = rows.length
        ? `${page * size + 1}–${Math.min((page + 1) * size, rows.length)} de ${rows.length} · página ${page + 1} de ${pages}`
        : 'Nenhum registro';
      prev.disabled = page === 0;
      next.disabled = page >= pages - 1;
      nav.hidden = false;
    }
    prev.addEventListener('click', () => {
      page--;
      refresh();
    });
    next.addEventListener('click', () => {
      page++;
      refresh();
    });
    select.addEventListener('change', () => {
      choice = select.value;
      page = 0;
      refresh();
    });
    new MutationObserver(schedule).observe(body, { childList: true });
    managers.set(table, {
      refresh,
      reset() {
        page = 0;
        refresh();
      },
    });
    refresh();
  }
  function datatable(table, api) {
    if (managers.has(table)) return;
    let drawing = false,
      measuredHeight = 48;
    const manager = {
      refresh() {
        if (drawing || !table.getClientRects().length) return;
        const rows = [...table.tBodies[0].rows].filter(
          (r) => !r.matches('.lm-record-detail') && !r.querySelector('td[colspan]'),
        );
        const height = (measuredHeight = Math.max(
          measuredHeight,
          ...rows.map((r) => r.getBoundingClientRect().height),
        ));
        const size = capacity(table, { rowHeight: height });
        const info = api.page.info();
        if (info.pages && info.page >= info.pages) {
          drawing = true;
          api.page('last').draw('page');
          drawing = false;
        }
        if (info.length !== size) {
          drawing = true;
          api.page.len(size);
          api.page(Math.floor(info.start / size)).draw('page');
          drawing = false;
        }
        const pager = api.table().container().querySelector('.dt-paging');
        if (pager) pager.hidden = false;
      },
    };
    managers.set(table, manager);
    window.jQuery(table).on('draw.dt', () => {
      if (!drawing) schedule();
    });
    manager.refresh();
  }
  function init() {
    if (!document.body.classList.contains('lm-supervisor')) return;
    const $ = window.jQuery;
    if ($?.fn?.dataTable) {
      $(document).on('init.dt', (_, settings) =>
        datatable(settings.nTable, new $.fn.dataTable.Api(settings)),
      );
      for (const table of $.fn.dataTable.tables()) datatable(table, $(table).DataTable());
    }
    for (const table of document.querySelectorAll('.px-content table')) {
      if (
        table.closest('.sup-results') ||
        table.classList.contains('dataTable') ||
        (table.id === 'tbodyNew' &&
          ['template', 'atendein'].includes(document.body.dataset.supervisorPage)) ||
        table.id === 'mailtable'
      )
        continue;
      plain(table);
    }
    window.addEventListener('resize', schedule);
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-sup-tab]')) schedule();
    });
    document
      .querySelectorAll('#buscarlista')
      .forEach((input) =>
        input.addEventListener('input', () => managers.forEach((m) => m.reset?.())),
      );
  }
  window.LMTables = { capacity, refresh: schedule };
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
