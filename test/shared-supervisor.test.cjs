const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  { JSDOM, VirtualConsole } = require('jsdom');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
test('one header supplies both account variants without duplicating logout handlers', () => {
  for (const role of ['operator', 'supervisor']) {
    const d = new JSDOM('<header></header>', { url: 'http://local', runScripts: 'outside-only' }),
      w = d.window;
    w.sessionStorage.setItem('fkname', 'Pessoa de teste');
    w.eval(read('public/ui/shared/header.js'));
    const host = w.document.querySelector('header');
    w.LMHeader.mount(host, { role, title: 'Área' });
    w.LMHeader.mount(host, { role });
    assert.equal(host.querySelectorAll('#buttonLogout').length, 1);
    assert.equal(host.lastElementChild.id, 'op-account-host');
    assert.equal(host.querySelector('strong').textContent, 'Pessoa de teste');
    let exits = 0;
    w.LMLogout = () => exits++;
    host.querySelector('button#buttonLogout').click();
    assert.equal(exits, role === 'supervisor' ? 1 : 0);
    w.close();
  }
});
test('native table pager keeps row identities and paginates filtered refreshes', async () => {
  const d = new JSDOM(
      '<body class="lm-supervisor"><main class="px-content"><table aria-label="Pessoas"><thead><tr><th>Nome</th></tr></thead><tbody>' +
        Array.from(
          { length: 15 },
          (_, i) => '<tr id="row' + i + '"><td>Pessoa ' + i + '</td></tr>',
        ).join('') +
        '</tbody></table></main></body>',
      { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() },
    ),
    w = d.window;
  w.HTMLElement.prototype.getClientRects = function () {
    return [{}];
  };
  w.HTMLElement.prototype.getBoundingClientRect = function () {
    return { top: 200, height: this.tagName === 'TR' ? 56 : 38 };
  };
  w.eval(read('public/ui/shared/tables.js'));
  await new Promise((resolve) =>
    w.document.addEventListener('DOMContentLoaded', resolve, { once: true }),
  );
  const table = w.document.querySelector('table'),
    buttons = w.document.querySelectorAll('.lm-table-pager button'),
    shown = () => [...table.tBodies[0].rows].filter((r) => !r.hidden);
  assert.ok(shown().length < 15);
  const first = shown()[0].id;
  buttons[1].click();
  assert.notEqual(shown()[0].id, first);
  assert.equal(table.tBodies[0].rows.length, 15);
  buttons[0].click();
  assert.equal(shown()[0].id, first);
  w.close();
});
test('audit belongs to Team and is absent from both report pages', () => {
  for (const name of ['report1', 'report2']) {
    const d = new JSDOM(read('public/supervisor/' + name + '.html'));
    assert.equal(d.window.document.getElementById('sup-audit-start'), null);
    d.window.close();
  }
  const d = new JSDOM(read('public/supervisor/agentes.html'));
  assert.ok(d.window.document.querySelector('#sup-team-2 #sup-audit-start'));
  d.window.close();
});
