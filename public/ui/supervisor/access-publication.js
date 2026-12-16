(function () {
  'use strict';
  if (sessionStorage.getItem('perfil') !== '1') return;
  const get = (id) => document.getElementById('access-change-' + id);
  const root = '/api/access-profiles';
  const panel = get('panel');
  const form = get('form');
  const status = get('status');
  const key = 'lm:access-confirmation:' + sessionStorage.getItem('fkid');
  let state;
  let drafts;
  let prepared;
  let attempt;
  let busy = false;

  async function request(path, input) {
    const response = await fetch(root + path, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
      ...(input && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.message), { status: response.status });
    return data;
  }

  function say(message) {
    status.textContent = message;
    status.focus();
  }

  function invalidate() {
    prepared = undefined;
    get('confirm').disabled = true;
    get('review').hidden = true;
  }

  function remember(id) {
    attempt = id;
    get('query').hidden = !id;
    get('preview').disabled = busy || !!id;
    try {
      if (id) sessionStorage.setItem(key, id);
      else sessionStorage.removeItem(key);
    } catch {
      // Keep the identifier in the current tab when storage is unavailable.
    }
  }

  function list() {
    if (!state) return;
    const kind = get('kind').value;
    const user = state.accounts.find(({ id }) => id === get('user').value);
    get('target').hidden = kind === 'publish';
    get('model-field').hidden = !['publish', 'assign', 'rollback'].includes(kind);
    get('delegation').hidden = kind !== 'delegate';
    get('restore-field').hidden = kind !== 'assign';
    get('label-field').hidden = kind !== 'label';
    get('account').textContent = user
      ? 'Modelo: ' +
        (state.publications.find((item) => item.profileId === user.profileId)?.name ??
          'Política vigente') +
        ' · Equipes: ' +
        (state.teams
          .filter(({ id }) => user.teams.includes(id))
          .map(({ name }) => name)
          .join(', ') || 'Nenhuma') +
        (user.label ? ' · Rótulo: ' + user.label : '')
      : '';
    const revisions =
      kind === 'publish'
        ? drafts.models
            .filter(
              ({ status, id, revision }) =>
                status === 'draft' &&
                !state.publications.some(
                  (item) => item.profileId === id && item.revision >= revision,
                ),
            )
            .map(({ id, name, revision }) => ({ profileId: id, name, revision }))
        : state.publications.filter((item) =>
            kind === 'rollback'
              ? item.profileId === user?.profileId && item.revision < user.revision
              : item.baseRole === user?.role &&
                !state.publications.some(
                  (other) => other.profileId === item.profileId && other.revision > item.revision,
                ),
          );
    const selected = get('model').value;
    get('model').replaceChildren(
      new Option('Selecione uma revisão', ''),
      ...revisions.map(
        ({ profileId, name, revision }) =>
          new Option(name + ' · revisão ' + revision, profileId + ':' + revision),
      ),
    );
    if ([...get('model').options].some(({ value }) => value === selected))
      get('model').value = selected;
    get('teams').replaceChildren();
    for (const team of state.teams.filter(
      ({ id }) => user?.canSupervise && user.teams.includes(id),
    )) {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = team.id;
      input.checked = user.delegations.includes(team.id);
      const label = document.createElement('label');
      label.append(input, ' ' + team.name);
      get('teams').append(label);
    }
    get('label').value = user?.label ?? '';
  }

  async function load() {
    try {
      const previousUser = get('user').value;
      [state, drafts] = await Promise.all([request('/changes'), request('')]);
      get('user').replaceChildren(
        new Option('Selecione uma conta', ''),
        ...state.accounts.map(({ id, name }) => new Option(name, id)),
      );
      if ([...get('user').options].some(({ value }) => value === previousUser))
        get('user').value = previousUser;
      list();
    } catch (error) {
      say(error.status ? error.message : 'Não foi possível carregar as revisões.');
    }
  }

  function command() {
    const kind = get('kind').value;
    const [profileId, revision] = get('model').value.split(':');
    return {
      kind,
      reason: get('reason').value,
      ...(kind !== 'publish' && { userId: get('user').value }),
      ...(['publish', 'assign', 'rollback'].includes(kind) && {
        profileId,
        revision: Number(revision),
      }),
      ...(kind === 'delegate' && {
        teamIds: [...get('teams').querySelectorAll('input:checked')].map(({ value }) => value),
      }),
      ...(kind === 'assign' && { restore: get('restore').checked }),
      ...(kind === 'label' && { label: get('label').value }),
    };
  }

  function showPreview(result) {
    const actions = drafts.roles.flatMap(({ actions }) => actions);
    get('delta').replaceChildren();
    for (const change of result.changes) {
      const account = state.accounts.find(({ id }) => id === change.id);
      for (const [label, entries] of [
        ['Ganho', change.gain],
        ['Perda', change.loss],
      ]) {
        for (const entry of entries) {
          const action = actions.find(({ id }) => id === entry.action);
          const scope = entry.teamId
            ? state.teams.find(({ id }) => id === entry.teamId)?.name
            : action?.scope === 'team'
              ? 'Fila de entrada'
              : action?.scope === 'own'
                ? 'Próprio'
                : 'Operação';
          const item = document.createElement('li');
          item.textContent = [account?.name, label, action?.label ?? entry.action, scope]
            .filter(Boolean)
            .join(' · ');
          get('delta').append(item);
        }
      }
    }
    get('totals').textContent =
      result.affected + ' contas com mudança de acesso · política vigente ' + result.revision + '.';
    get('review').hidden = false;
    get('title').focus();
  }

  function running(value) {
    busy = value;
    get('fields').disabled = value;
    get('confirm').disabled = value || !prepared || !!attempt;
    get('query').disabled = value;
    get('preview').disabled = value || !!attempt;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || attempt) return;
    invalidate();
    const input = command();
    running(true);
    try {
      const result = await request('/changes/preview', input);
      prepared = { ...input, token: result.token, policyRevision: result.revision };
      status.textContent = '';
      showPreview(result);
    } catch (error) {
      say(
        error.status
          ? error.message
          : 'Não foi possível calcular a prévia. Suas escolhas foram mantidas.',
      );
    } finally {
      running(false);
    }
  });
  get('confirm').onclick = async () => {
    if (busy || !prepared || attempt) return;
    const input = { ...prepared, operationId: crypto.randomUUID() };
    remember(input.operationId);
    running(true);
    try {
      const result = await request('/changes/confirm', input);
      remember(null);
      invalidate();
      await load();
      say('Mudança confirmada · revisão de acesso ' + result.revision + '.');
    } catch (error) {
      invalidate();
      if (error.status && error.status < 500) {
        remember(null);
        say(error.message);
      } else say('O resultado não foi confirmado. Consulte a confirmação antes de repetir.');
    } finally {
      running(false);
    }
  };
  get('query').onclick = async () => {
    if (busy || !attempt) return;
    running(true);
    try {
      const result = await request('/changes/' + attempt);
      remember(null);
      await load();
      say('Mudança confirmada · revisão de acesso ' + result.revision + '.');
    } catch (error) {
      if (error.status === 404) {
        remember(null);
        say('Confirmação ainda indisponível. Gere nova prévia antes de repetir.');
      } else say('Não foi possível consultar a confirmação.');
    } finally {
      running(false);
    }
  };
  for (const id of ['kind', 'user'])
    get(id).onchange = () => {
      invalidate();
      list();
    };
  form.addEventListener('input', invalidate);
  panel.addEventListener('toggle', () => {
    if (panel.open) load();
  });
  document.addEventListener('lm:profile-drafts-saved', () => {
    if (panel.open) {
      invalidate();
      load();
    }
  });
  try {
    remember(sessionStorage.getItem(key));
  } catch {
    remember(null);
  }
})();
