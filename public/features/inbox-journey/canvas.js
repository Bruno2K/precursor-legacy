(function () {
  'use strict';

  const WIDTH = 230;
  const HEADER = 92;
  const OPTION = 30;
  const COLUMN = 360;
  const GAP = 30;
  const MARGIN = 36;
  const SVG = 'http://www.w3.org/2000/svg';

  function arrange(graph) {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    const depths = new Map();
    const connected = byId.has(graph.start) ? [graph.start] : [];
    if (connected.length) depths.set(graph.start, 0);
    for (const id of connected) {
      for (const { to } of byId.get(id).options || []) {
        if (!byId.has(to) || depths.has(to)) continue;
        depths.set(to, depths.get(id) + 1);
        connected.push(to);
      }
    }

    const columns = [];
    for (const id of connected) (columns[depths.get(id)] ??= []).push(byId.get(id));
    const height = (node) => HEADER + OPTION * (node.options?.length || 0);
    const columnHeight = (nodes) => nodes.reduce((total, node) => total + height(node) + GAP, 0);
    const mainHeight = Math.max(HEADER + GAP, ...columns.map(columnHeight));
    const positions = new Map();
    columns.forEach((nodes, column) => {
      let y = MARGIN + (mainHeight - columnHeight(nodes)) / 2;
      for (const node of nodes) {
        positions.set(node.id, { x: MARGIN + column * COLUMN, y });
        y += height(node) + GAP;
      }
    });

    const detached = graph.nodes.filter(({ id }) => !depths.has(id));
    let y = connected.length ? MARGIN + mainHeight + 50 : MARGIN + 35;
    const detachedTop = y - 35;
    const detachedColumns = Math.max(2, Math.min(4, columns.length));
    for (let index = 0; index < detached.length; index += detachedColumns) {
      const row = detached.slice(index, index + detachedColumns);
      row.forEach((node, column) => positions.set(node.id, { x: MARGIN + column * COLUMN, y }));
      y += Math.max(...row.map(height)) + GAP;
    }
    return { positions, detachedTop, hasDetached: detached.length > 0 };
  }

  function svgElement(tag, attributes) {
    const element = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  }

  window.createJourneyCanvas = function (viewport, onSelect, element, button) {
    const world = viewport.querySelector('.flow-canvas-world');
    const cards = viewport.querySelector('.flow-canvas-cards');
    const wires = viewport.querySelector('.flow-canvas-wires');
    const zoomLabel = document.getElementById('flow-zoom-level');
    const nodes = new Map();
    const pointers = new Map();
    let positions = new Map();
    let selectedId;
    let bounds = { left: 0, top: 0, right: WIDTH, bottom: HEADER };
    let translation = { x: 0, y: 0 };
    let scale = 1;
    let initialized = false;

    function applyView() {
      world.style.transform = `translate(${translation.x}px, ${translation.y}px) scale(${scale})`;
      viewport.style.backgroundPosition = `${translation.x}px ${translation.y}px`;
      viewport.style.backgroundSize = `${24 * scale}px ${24 * scale}px`;
      zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    }

    function zoom(multiplier, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
      const next = Math.max(0.02, Math.min(2, scale * multiplier));
      const ratio = next / scale;
      translation = { x: x - (x - translation.x) * ratio, y: y - (y - translation.y) * ratio };
      scale = next;
      applyView();
    }

    function fit() {
      if (!viewport.clientWidth) return;
      const width = bounds.right - bounds.left;
      const height = bounds.bottom - bounds.top;
      scale = Math.min(
        1,
        (viewport.clientWidth - 40) / width,
        (viewport.clientHeight - 40) / height,
      );
      translation = {
        x: (viewport.clientWidth - width * scale) / 2 - bounds.left * scale,
        y: (viewport.clientHeight - height * scale) / 2 - bounds.top * scale,
      };
      applyView();
    }

    function reveal(id) {
      const position = positions.get(id);
      if (!position || !viewport.clientWidth) return;
      const x = translation.x + position.x * scale;
      const y = translation.y + position.y * scale;
      if (
        x >= 8 &&
        y >= 8 &&
        x + WIDTH * scale <= viewport.clientWidth - 8 &&
        y + 50 * scale <= viewport.clientHeight
      )
        return;
      translation = {
        x: (viewport.clientWidth - WIDTH * scale) / 2 - position.x * scale,
        y: 32 - position.y * scale,
      };
      applyView();
    }

    function select(id) {
      selectedId = id;
      for (const [nodeId, card] of nodes) card.setAttribute('aria-expanded', String(nodeId === id));
      for (const wire of wires.querySelectorAll('path[data-source]')) {
        const active =
          id !== undefined && (wire.dataset.source === id || wire.dataset.target === id);
        wire.classList.toggle('is-highlighted', active);
      }
    }

    function render(graph, teams) {
      const layout = arrange(graph);
      positions = layout.positions;
      const focusedId = document.activeElement?.dataset.nodeId;
      const byId = new Map(graph.nodes.map((node) => [node.id, node]));
      const teamNames = new Map(teams.map(({ id, name }) => [id, name]));
      const fragment = document.createDocumentFragment();
      const connections = document.createDocumentFragment();
      const arrow = svgElement('marker', {
        id: 'flow-arrow',
        markerWidth: 8,
        markerHeight: 8,
        refX: 7,
        refY: 4,
        orient: 'auto',
      });
      arrow.append(svgElement('path', { d: 'M0 0 L8 4 L0 8 Z', class: 'flow-arrow-tip' }));
      const definitions = svgElement('defs', {});
      definitions.append(arrow);
      connections.append(definitions);
      nodes.clear();
      bounds = { left: MARGIN, top: MARGIN, right: MARGIN + WIDTH, bottom: MARGIN + HEADER };

      if (layout.hasDetached) {
        const heading = element('p', 'Etapas fora do fluxo inicial');
        heading.className = 'flow-detached-heading';
        heading.style.left = `${MARGIN}px`;
        heading.style.top = `${layout.detachedTop}px`;
        fragment.append(heading);
        bounds.top = Math.min(bounds.top, layout.detachedTop);
      }
      if (!graph.nodes.length) {
        const empty = element('p', 'Adicione uma pergunta para começar.');
        empty.className = 'flow-detached-heading';
        empty.style.left = `${MARGIN}px`;
        empty.style.top = `${MARGIN}px`;
        fragment.append(empty);
      }

      for (const [id, { x, y }] of positions) {
        const node = byId.get(id);
        const options = node.options || [];
        const card = button('', () => onSelect(id));
        card.className = 'flow-card';
        card.dataset.nodeId = id;
        card.dataset.kind = id === graph.start ? 'start' : node.type;
        card.setAttribute('aria-controls', 'flow-inspector');
        card.style.left = `${x}px`;
        card.style.top = `${y}px`;
        card.style.width = `${WIDTH}px`;
        const isRoute = node.type === 'route';
        const type =
          id === graph.start ? 'Pergunta inicial' : isRoute ? 'Encaminhamento' : 'Pergunta';
        const target = node.teamId
          ? teamNames.get(node.teamId) || 'Equipe indisponível'
          : node.sector;
        const description = isRoute
          ? target || (graph.triage ? 'Contingência humana' : 'Recepção geral')
          : node.text || 'Mensagem ainda não definida';
        const header = element('span');
        header.className = 'flow-card-header';
        header.style.height = `${HEADER - 2}px`;
        const title = element('strong', node.name || 'Etapa sem nome');
        title.title = title.textContent;
        const preview = element('span', description);
        preview.title = description;
        header.append(element('small', type), title, preview);
        card.append(header);
        bounds.right = Math.max(bounds.right, x + WIDTH);
        bounds.bottom = Math.max(bounds.bottom, y + HEADER + options.length * OPTION);

        options.forEach(({ label, to }, index) => {
          const destination = positions.get(to);
          const caption = `${index + 1}. ${label || 'Opção sem nome'}`;
          const output = element('span', caption);
          output.className = 'flow-card-option';
          output.style.height = `${OPTION}px`;
          const destinationName = destination
            ? byId.get(to).name || 'Etapa sem nome'
            : 'Sem destino';
          output.title = `${caption} → ${destinationName}`;
          const accessibleDestination = element('span', ` → ${destinationName}`);
          accessibleDestination.className = 'flow-accessible-destination';
          output.append(accessibleDestination);
          output.classList.toggle('has-no-target', !destination);
          if (!destination) {
            const warning = element('small', 'Sem destino');
            warning.setAttribute('aria-hidden', 'true');
            output.append(warning);
          }
          card.append(output);
          if (!destination) return;

          const fromX = x + WIDTH;
          const fromY = y + HEADER + (index + 0.5) * OPTION;
          const toX = destination.x - 3;
          const toY = destination.y + 39;
          const bend = Math.max(26, (toX - fromX) / 2);
          const lane = Math.min(y, destination.y) - 24 - index * 7;
          const path =
            toX > fromX
              ? `M${fromX} ${fromY} C${fromX + bend} ${fromY}, ${toX - bend} ${toY}, ${toX} ${toY}`
              : `M${fromX} ${fromY} C${fromX + 30} ${fromY}, ${fromX + 30} ${lane}, ${fromX} ${lane} H${toX} C${toX - 30} ${lane}, ${toX - 30} ${toY}, ${toX} ${toY}`;
          if (toX <= fromX) {
            bounds.left = Math.min(bounds.left, toX - 30);
            bounds.right = Math.max(bounds.right, fromX + 30);
            bounds.top = Math.min(bounds.top, lane);
          }
          connections.append(
            svgElement('path', {
              d: path,
              class: 'flow-wire',
              'data-source': id,
              'data-target': to,
              'marker-end': 'url(#flow-arrow)',
            }),
          );
        });
        nodes.set(id, card);
        fragment.append(card);
      }
      cards.replaceChildren(fragment);
      wires.replaceChildren(connections);
      select(selectedId);
      if (focusedId) nodes.get(focusedId)?.focus();
    }

    function prepare() {
      if (initialized || !viewport.clientWidth) return;
      initialized = true;
      fit();
      if (scale < 0.72) {
        scale = Math.min(0.85, (viewport.clientWidth - 40) / WIDTH);
        translation = { x: 20 - bounds.left * scale, y: 20 - bounds.top * scale };
        applyView();
        reveal(positions.keys().next().value);
      }
    }

    function gesture() {
      const [first, second] = pointers.values();
      if (!second) return { ...first, distance: 0 };
      return {
        x: (first.x + second.x) / 2,
        y: (first.y + second.y) / 2,
        distance: Math.hypot(first.x - second.x, first.y - second.y),
      };
    }

    viewport.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button') || pointers.size >= 2) return;
      viewport.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      viewport.classList.add('is-panning');
    });
    viewport.addEventListener('pointermove', (event) => {
      if (!pointers.has(event.pointerId)) return;
      const before = gesture();
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const after = gesture();
      translation.x += after.x - before.x;
      translation.y += after.y - before.y;
      if (before.distance && after.distance) {
        const rect = viewport.getBoundingClientRect();
        zoom(after.distance / before.distance, after.x - rect.left, after.y - rect.top);
      } else applyView();
    });
    viewport.addEventListener('lostpointercapture', ({ pointerId }) => {
      pointers.delete(pointerId);
      viewport.classList.toggle('is-panning', pointers.size > 0);
    });
    viewport.addEventListener(
      'wheel',
      (event) => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        const rect = viewport.getBoundingClientRect();
        zoom(
          event.deltaY < 0 ? 1.12 : 1 / 1.12,
          event.clientX - rect.left,
          event.clientY - rect.top,
        );
      },
      { passive: false },
    );
    viewport.addEventListener('focusin', (event) => {
      if (event.target.dataset.nodeId !== undefined) reveal(event.target.dataset.nodeId);
    });
    viewport.addEventListener('keydown', (event) => {
      if (event.target !== viewport) return;
      const offsets = {
        ArrowLeft: [70, 0],
        ArrowRight: [-70, 0],
        ArrowUp: [0, 70],
        ArrowDown: [0, -70],
      };
      const offset = offsets[event.key];
      if (!offset) return;
      event.preventDefault();
      translation.x += offset[0];
      translation.y += offset[1];
      applyView();
    });
    document.getElementById('flow-zoom-in').addEventListener('click', () => zoom(1.25));
    document.getElementById('flow-zoom-out').addEventListener('click', () => zoom(0.8));
    document.getElementById('flow-fit').addEventListener('click', fit);

    return { render, prepare, select, reveal, focus: (id) => nodes.get(id)?.focus() };
  };
})();
