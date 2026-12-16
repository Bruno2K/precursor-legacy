(function () {
  'use strict';
  if (sessionStorage.getItem('perfil') !== '1') return;
  const get = (name) => document.getElementById('profiles-' + name);
  document.getElementById('sup-team-tab-4').hidden = false;
  const root = '/api/access-profiles';
  const form = get('editor');
  const scopes = { own: 'Próprio', team: 'Equipe', operation: 'Operação' };
  let overview;
  let editor;
  let conflict;
  let busy = false;
  let opener;
  const widgets = new Map();

  function node(tag, label, attributes = {}) {
    const element = document.createElement(tag);
    if (label != null) element.textContent = label;
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  }

  async function request(path = '', method = 'GET', body) {
    const response = await fetch(root + path, {
      method,
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const value = await response.json();
    if (!response.ok) throw Object.assign(new Error(value.message), value);
    return value;
  }

  function role(roleId) {
    return overview.roles.find(({ id }) => id === Number(roleId));
  }

  function names(ids) {
    return ids.map(
      (id) => overview.teams.find((team) => team.id === id)?.name ?? 'Equipe indisponível',
    );
  }

  function grantText(grant, roleId) {
    const action = role(roleId).actions.find(({ id }) => id === grant.action);
    const scope = scopes[grant.scope];
    return (
      (action?.label ?? grant.action) +
      ' · ' +
      scope +
      (grant.teamIds ? ' · ' + names(grant.teamIds).join(', ') : '')
    );
  }

  function drawList() {
    const list = get('list');
    list.replaceChildren();
    const count = overview.models.filter(({ status }) => status === 'draft').length;
    get('list-status').textContent = count
      ? count + (count === 1 ? ' rascunho.' : ' rascunhos.')
      : 'Nenhum rascunho. Crie um perfil ou duplique a referência Recepção.';
    for (const model of overview.models) {
      const row = node('li', null, { 'data-profile-id': model.id });
      const reference = model.status === 'reference';
      const label = node('div');
      label.append(
        node('strong', model.name),
        node(
          'p',
          role(model.baseRole).name +
            ' · ' +
            (reference ? 'Referência vigente' : 'Rascunho · revisão ' + model.revision),
        ),
      );
      const actions = node('div', null, { class: 'teams-actions' });
      if (!reference) {
        const edit = node('button', 'Editar ' + model.name, {
          type: 'button',
          class: 'btn sup-secondary',
        });
        edit.onclick = () => open(model, edit);
        actions.append(edit);
      }
      const copy = node('button', 'Duplicar ' + model.name, {
        type: 'button',
        class: 'btn sup-secondary',
      });
      copy.onclick = () =>
        open(
          {
            id: crypto.randomUUID(),
            baseRole: model.baseRole,
            name: model.name.slice(0, 90) + ' — cópia',
            grants: model.grants,
          },
          copy,
          model,
        );
      actions.append(copy);
      row.append(label, actions);
      list.append(row);
    }
  }

  async function load() {
    if (overview || get('retry').disabled) return;
    get('retry').disabled = true;
    try {
      overview = await request();
      drawList();
      get('new').disabled = false;
      get('retry').hidden = true;
    } catch (error) {
      get('list-status').textContent = error.error
        ? error.message
        : 'Não foi possível carregar os perfis. Tente novamente.';
      get('retry').hidden = false;
    } finally {
      get('retry').disabled = false;
    }
  }

  function checkbox(id, label, checked) {
    const wrapper = node('label', null, { for: id });
    const input = node('input', null, { id, type: 'checkbox' });
    input.checked = checked;
    wrapper.append(input, ' ' + label);
    return { wrapper, input };
  }

  function drawActions(grants) {
    const modules = new Map();
    const byAction = new Map(grants.map((grant) => [grant.action, grant]));
    const area = get('actions');
    area.replaceChildren();
    widgets.clear();
    const catalog = role(get('role').value).actions;
    for (const action of catalog) {
      if (!modules.has(action.module)) {
        const module = node('fieldset', null, { class: 'profiles-module' });
        module.append(node('legend', action.module));
        modules.set(action.module, module);
        area.append(module);
      }
      const grant = byAction.get(action.id);
      const item = node('div', null, { class: 'profiles-permission' });
      const prefix = 'profiles-action-' + action.id.replaceAll('.', '-');
      const { wrapper, input } = checkbox(
        prefix,
        action.label + ' · ' + scopes[action.scope],
        !!grant,
      );
      item.append(wrapper);
      const teamChoices = new Map();
      if (action.scope === 'team') {
        const teamList = node('div', null, {
          class: 'profiles-teams',
          role: 'group',
          'aria-label': 'Equipes para ' + action.label.toLowerCase(),
        });
        const old = (grant?.teamIds ?? []).filter(
          (id) => !overview.teams.some((team) => team.id === id),
        );
        for (const team of [
          ...overview.teams,
          ...old.map((id) => ({ id, name: 'Equipe indisponível' })),
        ]) {
          const choice = checkbox(
            prefix + '-' + team.id,
            team.name,
            grant?.teamIds?.includes(team.id),
          );
          teamChoices.set(team.id, choice.input);
          teamList.append(choice.wrapper);
        }
        if (!teamChoices.size)
          teamList.append(node('span', 'Nenhuma equipe de conversa disponível.'));
        item.append(teamList);
      }
      if (action.requires) {
        const required = catalog.find(({ id }) => id === action.requires);
        item.append(node('p', 'Requer ' + required.label.toLowerCase() + ' no mesmo escopo.'));
      }
      const feedback = node('p', null, { id: prefix + '-issue' });
      input.setAttribute('aria-describedby', feedback.id);
      item.append(feedback);
      widgets.set(action.id, { action, input, teamChoices, feedback });
      modules.get(action.module).append(item);
    }
    showDependencies();
  }

  function choices() {
    return [...widgets.values()]
      .filter(({ input }) => input.checked)
      .map(({ action, teamChoices }) => ({
        action: action.id,
        scope: action.scope,
        ...(action.scope === 'team' && {
          teamIds: [...teamChoices].filter(([, input]) => input.checked).map(([id]) => id),
        }),
      }));
  }

  function showDependencies() {
    const chosen = new Map(choices().map((grant) => [grant.action, grant]));
    for (const { action, input, teamChoices, feedback } of widgets.values()) {
      for (const choice of teamChoices.values()) choice.disabled = !input.checked;
      const requirement = widgets.get(action.requires);
      const prerequisite = chosen.get(action.requires);
      const missing =
        chosen.get(action.id)?.teamIds?.filter((id) => !prerequisite?.teamIds?.includes(id)) ?? [];
      feedback.textContent =
        input.checked && requirement && (!prerequisite || missing.length)
          ? 'Falta ' +
            requirement.action.label.toLowerCase() +
            (missing.length ? ' em ' + names(missing).join(', ') : '') +
            '.'
          : '';
    }
  }

  function open(value, button, source) {
    if (busy) return;
    editor = { ...value, source };
    opener = button;
    get('heading').textContent = value.revision
      ? 'Editar rascunho'
      : source
        ? 'Duplicar perfil'
        : 'Criar perfil';
    get('name').value = value.name;
    get('role').replaceChildren(...overview.roles.map(({ id, name }) => new Option(name, id)));
    get('role').value = String(value.baseRole);
    get('role').disabled = !!(value.revision || source);
    get('impact').hidden = true;
    get('status').textContent = '';
    get('issues').textContent = '';
    hideConflict();
    drawActions(value.grants);
    form.hidden = false;
    get('name').focus();
  }

  function hideConflict() {
    conflict = null;
    get('conflict').hidden = true;
    get('save').disabled = false;
    get('preview').disabled = false;
  }

  function showConflict(current) {
    conflict = current;
    const detail = get('current');
    const grants = node('ul');
    for (const grant of current.grants)
      grants.append(node('li', grantText(grant, current.baseRole)));
    if (!current.grants.length) grants.append(node('li', 'Nenhuma ação selecionada.'));
    detail.replaceChildren(node('p', current.name + ' · revisão ' + current.revision), grants);
    get('conflict').hidden = false;
    get('conflict-title').focus();
  }

  function showImpact(result) {
    get('impact-summary').textContent =
      result.affected +
      ' de ' +
      result.accounts +
      ' contas afetadas · ' +
      result.gained +
      ' com ganhos · ' +
      result.lost +
      ' com perdas.';
    const list = get('impact-list');
    list.replaceChildren();
    for (const change of result.changes) {
      const scope = change.team ? 'Equipe: ' + change.team.name : scopes[change.scope];
      list.append(
        node(
          'li',
          change.module +
            ' · ' +
            change.label +
            ' · ' +
            scope +
            ' · +' +
            change.gained +
            ' / −' +
            change.lost +
            ' contas',
        ),
      );
    }
    if (!list.childElementCount)
      list.append(node('li', 'Nenhuma mudança para as contas simuladas.'));
    get('impact').hidden = false;
    get('impact-title').focus();
  }

  function applySaved(saved) {
    overview.models = [...overview.models.filter(({ id }) => id !== saved.id), saved];
    drawList();
    open(saved, get('list').querySelector('[data-profile-id="' + saved.id + '"] button'));
    document.dispatchEvent(new Event('lm:profile-drafts-saved'));
    get('status').textContent = 'Rascunho salvo · revisão ' + saved.revision + '.';
    get('status').focus();
  }

  async function submit(preview) {
    if (!editor || busy || conflict) return;
    const value = {
      id: editor.id,
      name: get('name').value,
      baseRole: Number(get('role').value),
      grants: choices(),
    };
    if (editor.revision) value.revision = editor.revision;
    if (!value.name.trim()) {
      get('issues').textContent = 'Informe o nome do perfil.';
      get('name').focus();
      return;
    }
    get('issues').textContent = '';
    get('status').textContent = preview ? 'Calculando a prévia…' : 'Salvando rascunho…';
    busy = true;
    get('fields').disabled = true;
    get('save').disabled = true;
    get('preview').disabled = true;
    let saved;
    try {
      const path = editor.revision ? '/' + editor.id : '';
      if (preview) showImpact(await request(path + '/preview', 'POST', value));
      else if (editor.source) {
        saved = await request('/' + editor.source.id + '/duplicate', 'POST', {
          id: editor.id,
          name: value.name,
          sourceRevision: editor.source.revision,
          grants: value.grants,
        });
      } else saved = await request(path, editor.revision ? 'PUT' : 'POST', value);
      get('status').textContent = '';
    } catch (error) {
      get('status').textContent = '';
      if (error.current) showConflict(error.current);
      else {
        get('issues').textContent = error.error
          ? error.message
          : 'Não foi possível confirmar a operação. Suas escolhas foram mantidas.';
        const problem =
          error.issue && widgets.get(error.issue.requires || error.issue.action)?.input;
        get('fields').disabled = false;
        (problem || get('issues')).focus();
      }
    } finally {
      busy = false;
      get('fields').disabled = false;
      get('save').disabled = !!conflict;
      get('preview').disabled = !!conflict;
      if (saved) applySaved(saved);
    }
  }

  document.addEventListener('lm:tabchange', (event) => {
    if (event.detail.panel === 'sup-team-4') load();
  });
  get('retry').onclick = load;
  get('new').onclick = () =>
    open({ id: crypto.randomUUID(), baseRole: 3, name: '', grants: [] }, get('new'));
  get('role').onchange = () => drawActions([]);
  form.addEventListener('input', () => {
    get('impact').hidden = true;
    get('issues').textContent = '';
    showDependencies();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit(false);
  });
  get('preview').onclick = () => submit(true);
  get('close').onclick = () => {
    if (busy) return;
    form.hidden = true;
    (opener?.isConnected ? opener : get('new')).focus();
  };
  get('use-current').onclick = () => {
    const current = conflict;
    if (editor.source && current.id !== editor.id)
      open({ ...editor, grants: current.grants, baseRole: current.baseRole }, opener, current);
    else open(current, opener);
  };
  get('keep-local').onclick = () => {
    if (editor.source && conflict.id !== editor.id) editor.source = conflict;
    else {
      editor.source = undefined;
      editor.revision = conflict.revision;
      get('role').disabled = true;
    }
    hideConflict();
    get('impact').hidden = true;
    get('status').textContent =
      'Suas escolhas foram mantidas. Confira a prévia e salve para criar uma nova revisão.';
    get('save').focus();
  };
})();
