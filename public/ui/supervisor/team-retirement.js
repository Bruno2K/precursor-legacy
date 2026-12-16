(function () {
  'use strict';
  if (sessionStorage.getItem('perfil') !== '1') return;
  const get = (id) => document.getElementById('team-retirement-' + id);
  const modal = get('dialog');
  const form = get('form');
  const items = get('items');
  const status = get('status');
  const submit = get('submit');
  const close = get('close');
  let opened;
  let current;
  let callback;
  let saving = false;

  function append(parent, tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }

  async function request(id, payload) {
    const response = await fetch(
      '/api/teams/' + encodeURIComponent(id) + '/retirement',
      payload && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
    const result = await response.json();
    if (!response.ok) throw Object.assign(Error(result.message), { impact: result.impact });
    return result;
  }

  const labels = {
    active: 'Atendimentos ativos',
    ready: 'Pendências na fila',
    waiting: 'Aguardando cobertura',
    published: 'Referências publicadas',
    historical: 'Referências históricas',
    contingency: 'Contingência da operação',
  };

  function draw(impact) {
    current = impact;
    get('title').textContent = 'Desativar equipe ' + impact.team.name;
    get('counts').replaceChildren();
    for (const [key, label] of Object.entries(labels))
      append(get('counts'), 'li', label + ' · ' + impact.counts[key]);
    get('members').textContent = impact.members.length
      ? 'Integrantes atuais: ' + impact.members.map(({ name }) => name).join(', ')
      : 'A equipe não tem integrantes.';
    items.replaceChildren();
    for (const item of impact.items) {
      const group = append(items, 'fieldset', '');
      group.dataset.key = item.key;
      const label =
        item.kind === 'mapping'
          ? 'Versão ' + item.version + ' · ' + item.name
          : item.kind === 'contingency'
            ? labels.contingency
            : [item.name, item.protocol].filter(Boolean).join(' · ');
      append(group, 'legend', label || labels[item.state]);
      append(group, 'p', labels[item.state] + (item.owner ? ' · Titular: ' + item.owner : ''));
      const destinationLabel = append(group, 'label', 'Equipe sucessora');
      const destination = append(destinationLabel, 'select', '');
      destination.name = 'successor';
      destination.className = 'form-control';
      destination.required = true;
      destination.append(
        new Option('Selecione uma equipe', ''),
        ...impact.successors.map(({ id, name }) => new Option(name, id)),
      );
      if (item.state === 'active') {
        const modeLabel = append(group, 'label', 'Tratamento do atendimento');
        const mode = append(modeLabel, 'select', '');
        mode.name = 'mode';
        mode.className = 'form-control';
        mode.required = true;
        mode.append(
          new Option('Selecione um tratamento', ''),
          new Option('Manter titular autorizado', 'keep'),
          new Option('Encaminhar para recuperação do gestor', 'recover'),
        );
      }
    }
    submit.disabled =
      !!impact.team.retiredAt || (!!impact.items.length && !impact.successors.length);
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving || !current) return;
    saving = true;
    submit.disabled = close.disabled = true;
    const plan = [...items.querySelectorAll('fieldset')].map((group) => ({
      key: group.dataset.key,
      teamId: group.querySelector('[name=successor]').value,
      mode: group.querySelector('[name=mode]')?.value || 'move',
    }));
    status.textContent = 'Confirmando desativação…';
    try {
      await request(current.team.id, { revision: current.revision, plan });
      modal.close();
      await callback();
    } catch (error) {
      if (error.impact) draw(error.impact);
      else submit.disabled = false;
      status.textContent = error.message || 'Não foi possível concluir a desativação.';
      status.focus();
    } finally {
      close.disabled = false;
      saving = false;
    }
  });

  close.addEventListener('click', () => modal.close());
  modal.addEventListener('cancel', (event) => {
    if (saving) event.preventDefault();
  });
  modal.addEventListener('close', () => {
    if (opened?.isConnected) opened.focus();
  });
  window.LMTeamRetirement = Object.freeze({
    async open(id, button, onDone) {
      opened = button;
      callback = onDone;
      current = null;
      get('counts').replaceChildren();
      get('members').textContent = '';
      items.replaceChildren();
      get('title').textContent = 'Desativar equipe';
      status.textContent = 'Conferindo impacto…';
      submit.disabled = true;
      modal.showModal();
      try {
        const next = await request(id);
        if (modal.open && opened === button) {
          draw(next);
          status.textContent = '';
        }
      } catch (error) {
        if (modal.open && opened === button)
          status.textContent = error.message || 'Não foi possível conferir o impacto.';
      }
    },
  });
})();
