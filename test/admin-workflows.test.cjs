'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
async function page(name) {
  const dom = new JSDOM(read('public/supervisor/' + name + '.html'), {
    url: 'http://localhost/supervisor/' + name + '.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const win = dom.window,
    handlers = {},
    commands = [];
  const socket = {
    connected: true,
    on(event, handler) {
      handlers[event] = handler;
    },
    emit(event, payload, callback) {
      commands.push({ event, payload, callback });
    },
    timeout() {
      return this;
    },
  };
  win.io = { connect: () => socket };
  require('./helpers/browser.cjs').installTransport(win);
  win.sessionStorage.setItem('fkname', 'Gestor de teste');
  win.eval(read('node_modules/jquery/dist/jquery.js'));
  win.jQuery.fn.modal = function (method) {
    return this.each(function () {
      const action = method === 'hide' ? 'hide' : 'show';
      const event = new win.Event(action + '.bs.modal', { cancelable: true });
      if (!this.dispatchEvent(event)) return;
      this.dataset.open = String(action === 'show');
      this.dispatchEvent(new win.Event((action === 'show' ? 'shown' : 'hidden') + '.bs.modal'));
    });
  };
  if (['template', 'mailing'].includes(name))
    win.eval(read('node_modules/datatables.net/js/dataTables.js'));
  win.eval(read('public/ui/shared/header.js'));
  win.LMHeader.mount(win.document.querySelector('[data-lm-header]'), { role: 'supervisor' });
  win.eval(read('public/security-client.js'));
  win.eval(read('public/ui/shared/form-validation.js'));
  win.eval(read('public/ui/shared/records.js'));
  win.eval(read('public/ui/supervisor/admin-forms.js'));
  if (name === 'agentes') {
    win.socket = socket;
    win.eval(read('public/ui/supervisor/team.js'));
    win.eval(read('public/ui/supervisor/availability.js'));
  } else
    win.eval(
      read(
        'public/ui/supervisor/' +
          (name === 'template' ? 'models' : name === 'mailing' ? 'mailing' : 'statuses') +
          '.js',
      ),
    );
  await new Promise((resolve) =>
    win.document.addEventListener('DOMContentLoaded', resolve, { once: true }),
  );
  return { dom, win, doc: win.document, socket, handlers, commands };
}
const model = {
  id: 'model-1',
  nome_template: '<img src=x onerror=alert(1)>',
  texto_template: 'Mensagem completa',
  codigo_template: 'cod-1',
  image_template: null,
};
test('modelo inválido mantém o formulário e identifica nome e mensagem sem emitir comando', async () => {
  const { dom, doc, commands } = await page('template');
  doc.getElementById('atendenv').click();
  doc.getElementById('registeratend').click();
  assert.equal(commands.filter((item) => item.event === 'add_template').length, 0);
  assert.equal(doc.getElementById('nome_template').getAttribute('aria-invalid'), 'true');
  assert.equal(doc.getElementById('texto_template').getAttribute('aria-invalid'), 'true');
  assert.equal(doc.activeElement.id, 'nome_template');
  dom.window.close();
});
test('salvar modelo aguarda confirmação, bloqueia duplicação e preserva os campos em falha', async () => {
  const { dom, doc, commands } = await page('template');
  doc.getElementById('atendenv').click();
  doc.getElementById('nome_template').value = 'Teste';
  doc.getElementById('texto_template').value = 'Mensagem';
  const button = doc.getElementById('registeratend'),
    modal = doc.getElementById('modal-default');
  button.click();
  button.click();
  const sent = commands.filter((item) => item.event === 'add_template');
  assert.equal(sent.length, 1);
  assert.equal(button.disabled, true);
  assert.equal(modal.dataset.open, 'true');
  const hide = new dom.window.Event('hide.bs.modal', { cancelable: true });
  modal.dispatchEvent(hide);
  assert.equal(hide.defaultPrevented, true);
  sent[0].callback(null, { ok: false, message: 'Falha controlada' });
  assert.equal(modal.dataset.open, 'true');
  assert.equal(doc.getElementById('texto_template').value, 'Mensagem');
  assert.equal(button.disabled, false);
  assert.match(modal.textContent, /Falha controlada/);
  button.click();
  commands
    .filter((item) => item.event === 'add_template')
    .at(-1)
    .callback(null, { ok: true });
  assert.equal(modal.dataset.open, 'false');
  dom.window.close();
});
test('modelos preservam texto seguro, detalhes e contexto ao vincular código', async () => {
  const { dom, doc, handlers, commands } = await page('template');
  handlers.list_template([model]);
  assert.equal(doc.querySelector('#model-library img'), null);
  assert.equal(doc.getElementById('model-pages').hidden, true);
  doc.querySelector('[data-action=details]').click();
  assert.match(doc.querySelector('.lm-record-fields').textContent, /Mensagem completa/);
  doc.querySelector('[data-action=code]').click();
  assert.equal(doc.getElementById('dialog-title-2').textContent, 'Vincular código do modelo');
  assert.equal(doc.getElementById('nome_template_uni').value, model.nome_template);
  assert.equal(doc.getElementById('nome_template_uni').readOnly, true);
  doc.getElementById('codigo_template_uni').value = 'novo-codigo';
  doc.getElementById('registeratend-uni').click();
  const command = commands.find((item) => item.event === 'upd_template');
  assert.equal(command.payload.id, model.id);
  assert.equal(command.payload.codigo_template, 'novo-codigo');
  assert.equal(doc.getElementById('modal-default-unique').dataset.open, 'true');
  command.callback(null, { ok: true });
  assert.equal(doc.getElementById('modal-default-unique').dataset.open, 'false');
  dom.window.close();
});
test('motivo usa o checkbox real, valida comprimento e identifica o item ao desativar', async () => {
  const { dom, doc, commands, handlers } = await page('cadsta');
  doc.getElementById('btnnovo').click();
  doc.getElementById('idescnew').value = '  Sem interesse  ';
  doc.getElementById('switcher-basic').checked = false;
  doc.getElementById('btnsavenew').click();
  const command = commands.find((item) => item.event === 'add_sta');
  assert.equal(command.payload.pedido, 0);
  assert.equal(command.payload.descricao, 'SEM INTERESSE');
  command.callback(null, { ok: true });
  handlers['bi-liststa'](JSON.stringify([{ id: 17, descricao: 'SEM INTERESSE', pedido: 0 }]));
  doc.querySelector('[data-action=edit]').click();
  assert.equal(doc.getElementById('switcher-basic2').checked, false);
  doc.getElementById('idescedt').value = 'x'.repeat(101);
  doc.getElementById('btnsaveedt').click();
  assert.equal(commands.filter((item) => item.event === 'upd_sta').length, 0);
  doc.querySelector('[data-action=delete]').click();
  assert.match(
    doc.getElementById('status-delete-context').textContent,
    /SEM INTERESSE.*preservados/s,
  );
  assert.equal(commands.filter((item) => item.event === 'del_sta').length, 0);
  dom.window.close();
});
test('formulários administrativos têm IDs únicos e modelos não incluem cadastros de outra entidade', async () => {
  for (const name of ['template', 'cadsta', 'agentes']) {
    const { dom, doc } = await page(name);
    const ids = [...doc.querySelectorAll('[id]')].map((element) => element.id);
    assert.equal(new Set(ids).size, ids.length, name);
    if (name === 'template') assert.equal(doc.getElementById('edtsenha'), null);
    dom.window.close();
  }
});
test('API rejeita entradas de catálogo inválidas antes de escrever no banco', () => {
  const { validate } = require('../lib/catalog-validation');
  for (const [event, payload] of [
    ['add_template', { nome_template: ' ', texto_template: 'Mensagem' }],
    ['add_template', { nome_template: 'Nome', texto_template: 'x'.repeat(16001) }],
    [
      'add_template',
      { nome_template: 'Nome', texto_template: 'Mensagem', image_template: 'javascript:alert(1)' },
    ],
    ['upd_template', { id: 'model', codigo_template: '' }],
    ['add_sta', { descricao: 'x'.repeat(101), pedido: 1 }],
    ['upd_sta', { id: 1, descricao: 'Teste', pedido: 'false' }],
    ['upd_training', { bool: 'false' }],
  ])
    assert.throws(() => validate(event, payload), { code: 'VALIDATION' });
  assert.equal(validate('add_sta', { descricao: ' Sem interesse ', pedido: 0 }).pedido, 0);
  assert.equal(validate('upd_training', { bool: false }).bool, false);
});
test('sem conexão e confirmação expirada não anunciam sucesso nem apagam o modelo', async () => {
  const { dom, doc, socket, commands } = await page('template');
  doc.getElementById('atendenv').click();
  doc.getElementById('nome_template').value = 'Teste';
  doc.getElementById('texto_template').value = 'Preservar texto';
  socket.connected = false;
  doc.getElementById('registeratend').click();
  assert.equal(commands.filter((item) => item.event === 'add_template').length, 0);
  assert.match(doc.getElementById('modal-default').textContent, /Sem conexão/);
  socket.connected = true;
  doc.getElementById('registeratend').click();
  commands.find((item) => item.event === 'add_template').callback(new Error('timeout'));
  assert.match(doc.getElementById('modal-default').textContent, /Resultado não confirmado/);
  assert.equal(doc.getElementById('texto_template').value, 'Preservar texto');
  assert.equal(doc.getElementById('modal-default').dataset.open, 'true');
  dom.window.close();
});
test('falha de upload libera os controles e não cria um modelo incompleto', async () => {
  const { dom, win, doc, commands } = await page('template');
  doc.getElementById('atendenv').click();
  doc.getElementById('nome_template').value = 'Teste';
  doc.getElementById('texto_template').value = 'Mensagem';
  const file = new win.File(['imagem'], 'teste.png', { type: 'image/png' });
  Object.defineProperty(doc.getElementById('imagem_template'), 'files', { value: [file] });
  win.AbortSignal.timeout = () => undefined;
  win.fetch = async () => {
    throw new Error('Falha de upload simulada');
  };
  doc.getElementById('registeratend').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(commands.filter((item) => item.event === 'add_template').length, 0);
  assert.equal(doc.getElementById('registeratend').disabled, false);
  assert.equal(doc.getElementById('nome_template').disabled, false);
  assert.equal(doc.getElementById('texto_template').value, 'Mensagem');
  assert.match(doc.getElementById('modal-default').textContent, /Falha de upload simulada/);
  dom.window.close();
});
test('edição de pessoa identifica erros e mantém os dados se o servidor recusar', async () => {
  const { dom, win, doc, commands } = await page('agentes');
  win.eval(read('public/ui/supervisor/team-controller.js'));
  win.jQuery('#modal-default2').modal('show');
  doc.getElementById('edtnome').value = '';
  doc.getElementById('edtuser').value = '';
  doc.getElementById('cedtatend').click();
  assert.equal(doc.getElementById('edtnome').getAttribute('aria-invalid'), 'true');
  assert.equal(commands.filter((item) => item.event === 'upd_agent').length, 0);
  doc.getElementById('edtnome').value = 'Pessoa de teste';
  doc.getElementById('edtuser').value = 'teste.local';
  win.ida = 'test-user';
  doc.querySelector('input[name=tcedt][value="3"]').checked = true;
  doc.getElementById('cedtatend').click();
  const command = commands.find((item) => item.event === 'upd_agent');
  assert.equal(command.payload.nome, 'Pessoa de teste');
  command.callback(null, { ok: false, message: 'Login indisponível' });
  assert.equal(doc.getElementById('modal-default2').dataset.open, 'true');
  assert.equal(doc.getElementById('edtuser').value, 'teste.local');
  assert.match(doc.getElementById('modal-default2').textContent, /Login indisponível/);
  dom.window.close();
});
test('abrir gerente preserva o perfil em vez de selecionar atendente silenciosamente', async () => {
  const { dom, win, doc, commands } = await page('agentes');
  win.eval(read('public/ui/supervisor/team-controller.js'));
  doc.getElementById('tbodyz').innerHTML =
    '<tr><td><span id="id7">test-manager</span><span id="nm7">Gerente de teste</span><span id="us7">gerente.teste</span><span id="pf7">Gerente</span><span id="userLock_7">Liberado</span></td></tr>';
  win.LMTeamController.openEditDialog(7);
  assert.equal(doc.querySelector('input[name=tcedt]:checked').value, '1');
  assert.equal(doc.getElementById('team-manager-option').hidden, false);
  doc.getElementById('cedtatend').click();
  assert.equal(commands.find((item) => item.event === 'upd_agent').payload.perfil, '1');
  dom.window.close();
});

test('formulários nativos validam sem navegação e não duplicam o comando confirmado', async () => {
  const { dom, win, doc, commands } = await page('cadsta');
  doc.getElementById('btnnovo').click();
  const form = doc.querySelector('#modal-default form');
  assert.equal(form.noValidate, true);
  assert.equal(doc.getElementById('btnsavenew').type, 'submit');
  const event = new win.Event('submit', { bubbles: true, cancelable: true });
  assert.equal(form.dispatchEvent(event), false);
  doc.getElementById('btnsavenew').click();
  assert.equal(doc.activeElement.id, 'idescnew');
  assert.equal(commands.filter((c) => c.event === 'add_sta').length, 0);
  doc.getElementById('idescnew').value = 'Retorno';
  doc.getElementById('btnsavenew').click();
  assert.equal(commands.filter((c) => c.event === 'add_sta').length, 1);
  assert.equal(form.closest('.modal').dataset.pending, 'true');
  dom.window.close();
});

test('entrada do diálogo ignora campos ocultos e usa o primeiro campo editável', async () => {
  const { dom, doc } = await page('template');
  const input = doc.createElement('input');
  input.type = 'hidden';
  input.id = 'hidden-context';
  doc.querySelector('#modal-default .modal-body').prepend(input);
  doc.getElementById('atendenv').click();
  assert.equal(doc.activeElement.id, 'nome_template');
  dom.window.close();
});

test('fechar edição devolve o foco à ação equivalente após atualização da lista', async () => {
  const { dom, win, doc, handlers } = await page('cadsta');
  const rows = [{ id: 1, descricao: 'RETORNO', pedido: 0 }];
  handlers['bi-liststa'](rows);
  const original = doc.querySelector('[data-action=edit]');
  original.focus();
  original.click();
  handlers['bi-liststa'](rows);
  assert.equal(original.isConnected, false);
  win.jQuery('#modal-default2').modal('hide');
  assert.equal(doc.activeElement, doc.querySelector('[data-action=edit]'));
  dom.window.close();
});

test('buscas e tabelas administrativas têm nomes específicos e cabeçalhos associados', () => {
  for (const name of ['agentes', 'cadsta', 'template', 'mailing']) {
    const dom = new JSDOM(read('public/supervisor/' + name + '.html'));
    const doc = dom.window.document;
    const search = doc.getElementById('buscarlista');
    if (search) {
      assert.equal(search.type, 'search');
      assert.match(search.getAttribute('aria-label'), /^Buscar .+/);
      assert.notEqual(search.getAttribute('aria-label'), 'Buscar...');
    }
    for (const table of doc.querySelectorAll('.px-content table')) {
      assert.ok(table.getAttribute('aria-label'));
      assert.ok([...table.querySelectorAll('thead th')].every((th) => th.scope === 'col'));
    }
    for (const form of doc.querySelectorAll('form[data-admin-form]')) {
      assert.equal(form.querySelectorAll('button[type=submit]').length, 1);
      assert.ok(doc.getElementById(form.getAttribute('aria-labelledby')));
      assert.equal(form.querySelector('textarea')?.tagName || 'TEXTAREA', 'TEXTAREA');
    }
    dom.window.close();
  }
});

test('lista compacta conserva os campos e cancelar aguarda confirmação com contexto', async () => {
  const { dom, doc, handlers, commands } = await page('mailing');
  const item = {
    id: 'mail-1',
    filename: 'Lista local',
    dtcadastro: '2026-10-24',
    codigo_template: 'CODE',
    mobile: '5500000000001',
    nome: '<img src=x onerror=alert(1)>',
    codigoDoador: 'DOADOR',
    banco: 'Banco local',
    status: 0,
  };
  handlers['bi-getmailing'](JSON.stringify([item]));
  assert.equal(doc.querySelectorAll('#mailtable thead th').length, 5);
  assert.equal(doc.querySelector('#mailtable tbody img'), null);
  doc.querySelector('[data-action=details]').click();
  for (const text of ['DOADOR', 'Banco local', 'Lista local', 'CODE'])
    assert.ok(doc.querySelector('.lm-record-fields').textContent.includes(text));
  doc.querySelector('[data-action=cancel]').click();
  assert.ok(doc.getElementById('mail-cancel-context').textContent.includes(item.nome));
  doc.getElementById('confirmaenc').click();
  const sent = commands.find((c) => c.event === 'del_mailing');
  assert.equal(sent.payload.id, 'mail-1');
  assert.equal(doc.getElementById('modal-default3').dataset.open, 'true');
  sent.callback(null, { ok: false, message: 'Contato já processado' });
  assert.equal(doc.getElementById('modal-default3').dataset.open, 'true');
  doc.getElementById('confirmaenc').click();
  commands
    .filter((c) => c.event === 'del_mailing')
    .at(-1)
    .callback(null, { ok: true });
  assert.equal(doc.getElementById('modal-default3').dataset.open, 'false');
  handlers['bi-getmailing']([{ ...item, status: 1 }]);
  assert.equal(doc.querySelector('[data-action=cancel]'), null);
  assert.match(doc.querySelector('#mailtable').textContent, /Abordagem iniciada/);
  dom.window.close();
});

test('absence editor preserves drafts on conflicting saves and closes only after confirmation', async () => {
  const { dom, win, doc } = await page('agentes');
  const defaults = require('../lib/availability').defaults();
  const requests = [];
  let accept = false;
  win.fetch = async (url, options = {}) => {
    if (options.method === 'PUT') {
      requests.push(JSON.parse(options.body));
      return {
        ok: accept,
        json: async () =>
          accept ? { revision: 2 } : { message: 'Outra pessoa alterou a configuração.' },
      };
    }
    return { ok: true, json: async () => ({ configured: true, revision: 1, settings: defaults }) };
  };
  win.jQuery('#modalDflt2').modal('show');
  await new Promise((resolve) => setImmediate(resolve));
  doc.getElementById('absence-message').value = 'Ausência editada';
  doc.getElementById('btnsaveedt').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests[0].revision, 1);
  assert.equal(requests[0].settings.manual.message, 'Ausência editada');
  assert.equal(doc.getElementById('modalDflt2').dataset.open, 'true');
  assert.match(doc.getElementById('training-current').textContent, /Outra pessoa/);
  accept = true;
  doc.getElementById('btnsaveedt').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(doc.getElementById('modalDflt2').dataset.open, 'false');
  dom.window.close();
});

test('template preview follows both text and local image, clears old URLs and prevents local upload', async () => {
  const { dom, win, doc, commands } = await page('template');
  const revoked = [];
  win.URL.createObjectURL = () => 'blob:http://localhost/image';
  win.URL.revokeObjectURL = (url) => revoked.push(url);
  doc.getElementById('atendenv').click();
  doc.getElementById('texto_template').value = '<b>Mensagem</b>\nSegunda linha';
  doc.getElementById('texto_template').dispatchEvent(new win.Event('input'));
  assert.equal(doc.querySelector('#sup-template-preview-text b'), null);
  assert.match(doc.getElementById('sup-template-preview-text').textContent, /<b>Mensagem<\/b>/);
  const file = doc.getElementById('imagem_template');
  Object.defineProperty(file, 'files', {
    value: [new win.File(['image'], 'photo.png', { type: 'image/png' })],
    configurable: true,
  });
  file.dispatchEvent(new win.Event('change'));
  assert.equal(doc.getElementById('sup-template-preview-image').hidden, false);
  assert.match(doc.getElementById('sup-template-preview-image').src, /blob:/);
  doc.getElementById('nome_template').value = 'Modelo local';
  win.LMRuntime = { localTestMode: true };
  win.fetch = () => assert.fail('No external upload');
  doc.getElementById('registeratend').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(commands.filter((c) => c.event === 'add_template').length, 0);
  assert.match(doc.querySelector('[data-admin-status]').textContent, /desativado/);
  win.jQuery('#modal-default').modal('hide');
  assert.equal(doc.getElementById('sup-template-preview-image').hidden, true);
  assert.equal(revoked.length, 1);
  dom.window.close();
});

test('existing model preview escapes text, rejects unsafe image and never writes a model', async () => {
  const { dom, doc, handlers, commands } = await page('template');
  handlers.list_template([
    {
      id: 'preview-1',
      nome_template: 'Modelo salvo',
      codigo_template: 'X',
      texto_template: '<script>texto</script>',
      image_template: 'javascript:alert(1)',
    },
  ]);
  doc.querySelector('[data-action="preview"]').click();
  assert.equal(doc.querySelector('#model-preview').dataset.open, 'true');
  assert.equal(doc.querySelector('#model-preview-name').textContent, 'Modelo salvo');
  assert.equal(doc.querySelector('#model-preview script'), null);
  assert.equal(doc.querySelector('#model-preview img').hidden, true);
  assert.equal(doc.querySelector('.sup-saved-preview-text').textContent, '<script>texto</script>');
  assert.equal(
    commands.filter((c) => ['add_template', 'upd_template'].includes(c.event)).length,
    0,
  );
  dom.window.close();
});
