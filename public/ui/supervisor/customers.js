(function () {
  'use strict';
  const get = (id) => document.getElementById(id);
  const form = get('crm-editor');
  if (!form) return;

  const fields = [
    ['mobile', 'Telefone principal', 'tel', 15, true],
    ['fullName', 'Nome completo', 'text', 100, true],
    ['birthDate', 'Data de nascimento', 'date', 10],
    ['email', 'E-mail', 'email', 254],
    ['additionalPhone', 'Telefone adicional', 'tel', 15],
    ['cpf', 'CPF (somente números)', 'text', 11],
    ['postalCode', 'CEP', 'text', 8],
    ['street', 'Logradouro', 'text', 160],
    ['addressNumber', 'Número', 'text', 20],
    ['addressComplement', 'Complemento', 'text', 120],
    ['neighborhood', 'Bairro', 'text', 100],
    ['city', 'Cidade', 'text', 100],
    ['state', 'UF', 'text', 2],
    ['source', 'Origem do cliente', 'text', 80],
    ['relationshipStatus', 'Status do relacionamento', 'select'],
    ['contactPreference', 'Preferência de contato', 'select'],
    ['notes', 'Observações internas', 'textarea', 2000],
  ];
  const choices = {
    relationshipStatus: [
      ['active', 'Ativo'],
      ['prospect', 'Prospecto'],
      ['inactive', 'Inativo'],
    ],
    contactPreference: [
      ['whatsapp', 'WhatsApp'],
      ['phone', 'Telefone'],
      ['email', 'E-mail'],
      ['none', 'Nenhum (informativo)'],
    ],
  };
  const controls = new Map();
  let currentMobile = '';
  const pageSize = 10;
  const previous = get('crm-previous');
  const next = get('crm-next');
  const list = get('crm-results');
  get('crm-limit').textContent = 'Até ' + pageSize + ' por página';
  let page = 0;
  let offset = 0;
  let search = '';
  let batch = { customers: [], hasMore: false };
  const batchStarts = [0];
  let listRequest = 0;
  let detailRequest = 0;

  const identity = new Set(['mobile', 'fullName', 'birthDate', 'email', 'additionalPhone', 'cpf']);
  const address = new Set([
    'postalCode',
    'street',
    'addressNumber',
    'addressComplement',
    'neighborhood',
    'city',
    'state',
  ]);
  for (const [key, label, type, max, required] of fields) {
    const wrapper = document.createElement('div');
    wrapper.className = 'crm-form-field';
    if (key === 'notes') wrapper.dataset.wide = 'true';
    const title = document.createElement('label');
    title.htmlFor = 'crm-' + key;
    title.textContent = label;
    const input = document.createElement(
      type === 'select' ? 'select' : type === 'textarea' ? 'textarea' : 'input',
    );
    input.id = title.htmlFor;
    input.name = key;
    if (!['select', 'textarea'].includes(type)) input.type = type;
    if (max) input.maxLength = max;
    input.required = Boolean(required);
    if (type === 'date') input.max = new Date().toISOString().slice(0, 10);
    if (key === 'mobile' || key === 'additionalPhone') input.pattern = '[0-9]{8,15}';
    if (key === 'cpf') input.pattern = '[0-9]{11}';
    if (key === 'postalCode') input.pattern = '[0-9]{8}';
    if (key === 'state') input.pattern = '[A-Za-z]{2}';
    if (choices[key]) {
      for (const [value, name] of choices[key]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = name;
        input.append(option);
      }
    }
    wrapper.append(title, input);
    get(
      identity.has(key) ? 'crm-identity' : address.has(key) ? 'crm-address' : 'crm-relationship',
    ).append(wrapper);
    controls.set(key, input);
  }
  const age = document.createElement('p');
  age.id = 'crm-age';
  age.className = 'crm-help';
  controls.get('birthDate').closest('.crm-form-field').append(age);
  function updateAge() {
    const value = controls.get('birthDate').value;
    if (!value) {
      age.textContent = 'Idade: não informada';
      return;
    }
    const [year, month, day] = value.split('-').map(Number);
    const now = new Date();
    const years =
      now.getFullYear() -
      year -
      (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day) ? 1 : 0);
    age.textContent = 'Idade: ' + years + ' anos';
  }
  controls.get('birthDate').addEventListener('change', updateAge);
  function status(id, message) {
    get(id).textContent = message;
  }
  async function request(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: options.body ? { 'Content-Type': 'application/json' } : {},
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw Error(
        data.message ||
          (response.status === 401 ? 'Entre novamente para continuar.' : 'Operação indisponível.'),
      );
    }
    return data;
  }
  const editor = get('crm-editor-panel');
  let opener;
  function reveal(from) {
    if (from) opener = from;
    editor.hidden = false;
    get('crm-directory').hidden = true;
    editor.parentElement.classList.add('crm-editing');
    get('crm-editor-title').focus();
  }
  function fresh(from) {
    if (form.dataset.pending === 'true') return;
    detailRequest++;
    currentMobile = '';
    form.reset();
    form.hidden = false;
    controls.get('mobile').disabled = false;
    get('crm-editor-title').textContent = 'Novo cliente';
    status('crm-form-status', '');
    updateAge();
    get('crm-results')
      .querySelectorAll('[aria-current]')
      .forEach((node) => node.removeAttribute('aria-current'));
    reveal(from);
  }
  function back() {
    if (form.dataset.pending === 'true') return;
    detailRequest++;
    editor.hidden = true;
    get('crm-directory').hidden = false;
    editor.parentElement.classList.remove('crm-editing');
    const restored =
      opener?.dataset.mobile &&
      [...get('crm-results').querySelectorAll('button')].find(
        (button) => button.dataset.mobile === opener.dataset.mobile,
      );
    (opener?.isConnected ? opener : restored || get('crm-search')).focus();
  }
  async function show(phone, from, notice = '') {
    if (from && form.dataset.pending === 'true') return;
    const ticket = ++detailRequest;
    if (from) {
      currentMobile = '';
      form.hidden = true;
      get('crm-editor-title').textContent = 'Cadastro do cliente';
      reveal(from);
    }
    status('crm-form-status', 'Carregando cadastro…');
    try {
      const data = await request('/api/customers/' + encodeURIComponent(phone));
      if (ticket !== detailRequest) return;
      currentMobile = data.mobile;
      for (const [key, input] of controls) input.value = data[key] ?? '';
      controls.get('mobile').disabled = true;
      get('crm-editor-title').textContent = data.fullName;
      get('crm-results')
        .querySelectorAll('button')
        .forEach((button) => {
          button.setAttribute('aria-current', String(button.dataset.mobile === currentMobile));
        });
      form.hidden = false;
      updateAge();
      status('crm-form-status', notice);
    } catch (error) {
      if (ticket === detailRequest) status('crm-form-status', error.message);
    }
  }
  function renderPage() {
    list.replaceChildren();
    const visible = batch.customers.slice(offset, offset + pageSize);
    for (const customer of visible) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.mobile = customer.mobile;
      button.setAttribute('aria-current', String(customer.mobile === currentMobile));
      const title = document.createElement('strong');
      title.textContent = customer.fullName;
      const detail = document.createElement('small');
      detail.textContent = '+' + customer.mobile + (customer.email ? ' · ' + customer.email : '');
      button.append(title, detail);
      button.addEventListener('click', () => show(customer.mobile, button));
      item.append(button);
      list.append(item);
    }
    list.scrollTop = 0;
    const first = batchStarts[page] + offset + 1;
    const total = batchStarts[page] + batch.customers.length;
    const end = first + visible.length - 1;
    status(
      'crm-range',
      visible.length
        ? first + '–' + end + (batch.hasMore ? ' cadastros' : ' de ' + total)
        : '0 resultados',
    );
    status(
      'crm-list-status',
      visible.length ? '' : 'Nenhum cadastro encontrado. Tente outro nome ou telefone.',
    );
    updateButtons();
  }

  function updateButtons() {
    const loading = list.getAttribute('aria-busy') === 'true';
    const atStart = page === 0 && offset === 0;
    const atEnd = !batch.hasMore && offset + pageSize >= batch.customers.length;
    if (
      (atStart && document.activeElement === previous) ||
      (atEnd && document.activeElement === next)
    ) {
      get('crm-page').focus();
    }
    previous.disabled = atStart;
    next.disabled = atEnd;
    for (const button of [previous, next]) {
      // Keep the activated control focused while fetching another batch.
      if (loading && !button.disabled) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    }
  }

  // The service owns batch boundaries. Only subdivide the current response.
  async function refresh(target = page, query = search, position = offset) {
    const ticket = ++listRequest;
    list.setAttribute('aria-busy', 'true');
    updateButtons();
    status('crm-list-status', 'Buscando cadastros…');
    try {
      const params = new URLSearchParams({ search: query });
      let data;
      while (true) {
        params.set('page', String(target));
        data = await request('/api/customers?' + params);
        if (ticket !== listRequest) return;
        if (data.customers.length || target === 0) break;
        // An edit can remove the last matching record from the current batch.
        target--;
        position = Infinity;
      }
      if (target > page) batchStarts[target] = batchStarts[page] + batch.customers.length;
      if (query !== search) batchStarts.length = 1;
      page = target;
      search = query;
      batch = data;
      const last = Math.floor(Math.max(0, data.customers.length - 1) / pageSize) * pageSize;
      offset = Math.min(position, last);
      renderPage();
    } catch (error) {
      if (ticket === listRequest) {
        if (!batch.customers.length) status('crm-range', '');
        const hint = batch.customers.length
          ? ' A lista anterior foi mantida.'
          : ' Tente buscar novamente.';
        status('crm-list-status', error.message + hint);
      }
    } finally {
      if (ticket === listRequest) {
        list.removeAttribute('aria-busy');
        updateButtons();
      }
    }
  }
  get('crm-search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    refresh(0, get('crm-search').value.trim(), 0);
  });
  previous.addEventListener('click', () => {
    if (previous.getAttribute('aria-disabled') === 'true') return;
    if (offset === 0) return refresh(page - 1, search, Infinity);
    offset -= pageSize;
    renderPage();
  });
  next.addEventListener('click', () => {
    if (next.getAttribute('aria-disabled') === 'true') return;
    if (offset + pageSize >= batch.customers.length) return refresh(page + 1, search, 0);
    offset += pageSize;
    renderPage();
  });
  get('crm-new').addEventListener('click', (event) => fresh(event.currentTarget));
  get('crm-back').addEventListener('click', back);
  form.addEventListener(
    'invalid',
    (event) => {
      const collapsed = event.target.closest('details:not([open])');
      if (collapsed) collapsed.open = true;
    },
    true,
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.reportValidity() || form.dataset.pending === 'true') return;
    const values = Object.fromEntries(
      [...controls].map(([key, input]) => [key, input.value.trim()]),
    );
    const original = currentMobile;
    const button = get('crm-save');
    form.dataset.pending = 'true';
    button.disabled = true;
    status('crm-form-status', 'Salvando…');
    try {
      const result = await request(
        original ? '/api/customers/' + encodeURIComponent(original) : '/api/customers',
        { method: original ? 'PUT' : 'POST', body: JSON.stringify(values) },
      );
      await refresh();
      await show(result.mobile, null, 'Cadastro salvo.');
    } catch (error) {
      status('crm-form-status', error.message);
    } finally {
      form.dataset.pending = 'false';
      button.disabled = false;
    }
  });
  refresh();
})();
