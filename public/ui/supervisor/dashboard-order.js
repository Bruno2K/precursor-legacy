/* One ordering model for every widget on the overview page. */
(function () {
  'use strict';
  function mount() {
    const widgets = [...document.querySelectorAll('[data-dashboard-widget]')];
    if (!widgets.length) return;
    const defaultOrder = widgets.map((widget) => widget.dataset.dashboardWidget),
      userId = sessionStorage.getItem('fkid'),
      storageKey = userId ? 'lm:dashboard:order:' + userId : null;
    const layout = document.createElement('div');
    layout.className = 'lm-dashboard-layout';
    layout.setAttribute('aria-label', 'Componentes da visão geral');
    document.querySelector('.sup-kpis').before(layout);
    function normalize(value) {
      return Array.isArray(value)
        ? [
            ...new Set(value.filter((key) => defaultOrder.includes(key))),
            ...defaultOrder.filter((key) => !value.includes(key)),
          ]
        : defaultOrder;
    }
    const rowsKey = userId ? 'lm:dashboard:rows:' + userId : null;
    const span = (key) =>
      key === 'team' ? 12 : ['queue', 'active', 'closed', 'time'].includes(key) ? 3 : 6;
    function pack(order, complete = true) {
      const result = [];
      let row = [],
        used = 0;
      for (const key of complete ? normalize(order) : order) {
        if (used + span(key) > 12) {
          result.push(row);
          row = [];
          used = 0;
        }
        row.push(key);
        used += span(key);
      }
      if (row.length) result.push(row);
      return result;
    }
    let rows = pack(defaultOrder);
    try {
      const savedRows = JSON.parse(rowsKey ? localStorage.getItem(rowsKey) : 'null');
      const flattened =
        Array.isArray(savedRows) && savedRows.every(Array.isArray) ? savedRows.flat() : [];
      if (
        flattened.length === defaultOrder.length &&
        new Set(flattened).size === defaultOrder.length &&
        flattened.every((key) => defaultOrder.includes(key))
      )
        rows = savedRows.filter((row) => row.length);
      else rows = pack(JSON.parse(storageKey ? localStorage.getItem(storageKey) : 'null'));
    } catch {
      /* use the default when stored preferences are invalid */
    }
    function render() {
      let rowNumber = 1,
        position = 0;
      for (const row of rows) {
        let used = 0,
          visible = false;
        for (const key of row) {
          const widget = widgets.find((item) => item.dataset.dashboardWidget === key);
          const current = layout.children[position++];
          if (current !== widget) layout.insertBefore(widget, current || null);
          if (widget.hidden) continue;
          const width =
            window.innerWidth < 352
              ? 12
              : window.innerWidth <= 850
                ? Math.min(12, span(key) * 2)
                : span(key);
          if (used + width > 12) {
            rowNumber++;
            used = 0;
          }
          widget.style.gridColumn = `${used + 1} / span ${width}`;
          widget.style.gridRow = String(rowNumber);
          used += width;
          visible = true;
        }
        if (visible) rowNumber++;
      }
    }
    function move(key, target, before, newRow) {
      if (key === target) return;
      rows = rows.map((row) => row.filter((item) => item !== key)).filter((row) => row.length);
      const index = rows.findIndex((row) => row.includes(target));
      if (index < 0) return;
      if (newRow) rows.splice(index + (before ? 0 : 1), 0, [key]);
      else {
        const row = rows[index];
        row.splice(row.indexOf(target) + (before ? 0 : 1), 0, key);
      }
      rows = rows.flatMap((row) => pack(row, false));
      render();
    }
    render();
    window.addEventListener('resize', render);
    new MutationObserver(render).observe(layout, {
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden'],
    });
    for (const selector of ['.sup-kpis', '.sup-dashboard-grid'])
      document.querySelector(selector).hidden = true;
    function persist() {
      try {
        if (storageKey) localStorage.setItem(storageKey, JSON.stringify(rows.flat()));
        if (rowsKey) localStorage.setItem(rowsKey, JSON.stringify(rows));
      } catch {
        /* current page remains usable */
      }
      window.LMTables?.refresh?.();
    }
    const marker = document.createElement('div');
    marker.className = 'lm-widget-insertion';
    marker.hidden = true;
    marker.setAttribute('aria-hidden', 'true');
    document.body.append(marker);
    for (const widget of widgets) {
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'lm-widget-move';
      const title = (
        widget.querySelector('h2')?.textContent ||
        widget.querySelector('span')?.textContent ||
        'componente'
      ).trim();
      handle.setAttribute('aria-label', 'Mover ' + title);
      handle.title =
        'Arraste para reposicionar. Solte nas laterais para agrupar; acima ou abaixo para criar uma linha. Setas verticais criam linhas; Home e End movem ao início e ao fim.';
      handle.innerHTML =
        '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="7" cy="5" r="1.3"/><circle cx="13" cy="5" r="1.3"/><circle cx="7" cy="10" r="1.3"/><circle cx="13" cy="10" r="1.3"/><circle cx="7" cy="15" r="1.3"/><circle cx="13" cy="15" r="1.3"/></svg>';
      widget.append(handle);
      let pointerId, dropTarget, dropBefore, dropNewRow;
      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        pointerId = event.pointerId;
        handle.setPointerCapture?.(pointerId);
        widget.classList.add('lm-widget-moving');
        handle.focus();
      });
      handle.addEventListener('pointermove', (event) => {
        if (pointerId !== event.pointerId) return;
        // Resolve the nearest insertion edge, including the empty gaps between cards.
        const candidates = [...layout.children].filter((item) => item !== widget && !item.hidden);
        let nearest;
        for (const target of candidates) {
          const rect = target.getBoundingClientRect();
          if (!rect.width || !rect.height) continue;
          const right = rect.left + rect.width,
            bottom = rect.top + rect.height;
          const x = Math.max(rect.left, Math.min(event.clientX, right));
          const y = Math.max(rect.top, Math.min(event.clientY, bottom));
          for (const edge of [
            { before: true, x: rect.left, y, vertical: true, rect },
            { before: false, x: right, y, vertical: true, rect },
            { before: true, x, y: rect.top, vertical: false, rect },
            { before: false, x, y: bottom, vertical: false, rect },
          ]) {
            const distance = Math.hypot(event.clientX - edge.x, event.clientY - edge.y);
            if (!nearest || distance < nearest.distance) nearest = { ...edge, target, distance };
          }
        }
        dropTarget?.classList.remove('lm-widget-drop-target');
        dropTarget = null;
        marker.hidden = true;
        const bounds = layout.getBoundingClientRect();
        if (
          !nearest ||
          event.clientX < bounds.left - 24 ||
          event.clientX > bounds.left + bounds.width + 24 ||
          event.clientY < bounds.top - 24 ||
          event.clientY > bounds.top + bounds.height + 24
        )
          return;
        dropTarget = nearest.target;
        dropBefore = nearest.before;
        dropNewRow = !nearest.vertical;
        dropTarget.classList.add('lm-widget-drop-target');
        const { rect, vertical } = nearest;
        // Horizontal insertion means a new row, so preview the whole row boundary.
        const rowPeers = candidates
          .filter((item) => {
            const other = item.getBoundingClientRect();
            return Math.abs(other.top - rect.top) < 2;
          })
          .map((item) => item.getBoundingClientRect());
        const rowTop = Math.min(rect.top, ...rowPeers.map((item) => item.top));
        const rowBottom = Math.max(
          rect.top + rect.height,
          ...rowPeers.map((item) => item.top + item.height),
        );
        marker.dataset.insertion = vertical ? 'beside' : 'row';
        marker.hidden = false;
        marker.style.cssText = vertical
          ? `left:${nearest.x - 2}px;top:${rect.top}px;width:4px;height:${rect.height}px`
          : `left:${bounds.left}px;top:${(dropBefore ? rowTop : rowBottom) - 2}px;width:${bounds.width}px;height:4px`;
      });
      const stop = (event) => {
        if (pointerId !== event.pointerId) return;
        if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
        pointerId = undefined;
        if (event.type === 'pointerup' && dropTarget)
          move(
            widget.dataset.dashboardWidget,
            dropTarget.dataset.dashboardWidget,
            dropBefore,
            dropNewRow,
          );
        dropTarget?.classList.remove('lm-widget-drop-target');
        dropTarget = null;
        marker.hidden = true;
        widget.classList.remove('lm-widget-moving');
        persist();
        handle.focus();
      };
      handle.addEventListener('pointerup', stop);
      handle.addEventListener('pointercancel', stop);
      handle.addEventListener('keydown', (event) => {
        const key = widget.dataset.dashboardWidget;
        const order = rows
          .flat()
          .filter((item) => !widgets.find((w) => w.dataset.dashboardWidget === item).hidden);
        const index = order.indexOf(key),
          previous = order[index - 1],
          next = order[index + 1];
        if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          if (previous) move(key, previous, true, event.key === 'ArrowUp');
        } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          if (next) move(key, next, false, event.key === 'ArrowDown');
        } else if (event.key === 'Home') move(key, order[0], true, true);
        else if (event.key === 'End') move(key, order[order.length - 1], false, true);
        else return;
        event.preventDefault();
        persist();
        handle.focus();
      });
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.id = 'dashboard-reset-order';
    reset.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 2 8M4 4v6h6"/></svg><span>Restaurar posicionamentos</span>';
    document.querySelector('.op-preference-content')?.append(reset);
    reset.addEventListener('click', () => {
      rows = pack(defaultOrder);
      render();
      persist();
    });
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
