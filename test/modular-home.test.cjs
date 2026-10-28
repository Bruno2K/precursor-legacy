'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM } = require('jsdom');
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
async function dashboard(user = 'manager', saved, sizes, rows) {
  const dom = new JSDOM(read('public/supervisor/dashboard.html'), {
      url: 'http://localhost/supervisor/dashboard.html',
      runScripts: 'outside-only',
    }),
    w = dom.window;
  w.sessionStorage.setItem('fkid', user);
  if (saved) w.localStorage.setItem('lm:dashboard:manager', saved);
  if (sizes) w.localStorage.setItem('lm:dashboard:order:manager', sizes);
  if (rows) w.localStorage.setItem('lm:dashboard:rows:manager', rows);
  w.eval(read('public/ui/shared/sidebar.js'));
  w.LMSidebar.mount(w.document.getElementById('sidebar'), 'supervisor');
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  w.eval(read('public/ui/supervisor/dashboard-preferences.js'));
  w.eval(read('public/ui/supervisor/dashboard-order.js'));
  await new Promise((resolve) =>
    w.document.addEventListener('DOMContentLoaded', resolve, { once: true }),
  );
  return dom;
}
test('dashboard preferences persist for one user, allow one widget, reject empty selection and cancel drafts', async () => {
  const dom = await dashboard(),
    w = dom.window,
    d = w.document;
  d.getElementById('dashboard-customize').click();
  const fields = [...d.querySelectorAll('.lm-dashboard-picker input')];
  fields.forEach((n) => (n.checked = false));
  d.querySelector('.lm-dashboard-picker form').dispatchEvent(
    new w.Event('submit', { cancelable: true }),
  );
  assert.match(d.getElementById('dashboard-picker-status').textContent, /pelo menos/);
  fields.find((n) => n.value === 'messages').checked = true;
  d.querySelector('.lm-dashboard-picker form').dispatchEvent(
    new w.Event('submit', { cancelable: true }),
  );
  assert.deepEqual(
    [...d.querySelectorAll('[data-dashboard-widget]')]
      .filter((n) => !n.hidden)
      .map((n) => n.dataset.dashboardWidget),
    ['messages'],
  );
  const saved = w.localStorage.getItem('lm:dashboard:manager');
  d.getElementById('dashboard-customize').click();
  d.querySelector('[data-picker-reset]').click();
  d.querySelector('[data-picker-close]').click();
  assert.equal(d.querySelector('[data-dashboard-widget=queue]').hidden, true);
  const restored = await dashboard('manager', saved),
    other = await dashboard('other', saved);
  assert.equal(
    restored.window.document.querySelector('[data-dashboard-widget=queue]').hidden,
    true,
  );
  assert.equal(other.window.document.querySelector('[data-dashboard-widget=queue]').hidden, false);
  for (const current of [dom, restored, other]) current.window.close();
});
test('shared account disclosure contains connection and logout, closes outside and restores focus with Escape', () => {
  const dom = new JSDOM('<header></header><main>Conteúdo</main>', {
      url: 'http://localhost',
      runScripts: 'outside-only',
    }),
    w = dom.window,
    d = w.document,
    events = {};
  w.eval(read('public/ui/shared/header.js'));
  w.LMHeader.mount(d.querySelector('header'), { role: 'supervisor' });
  w.eval(read('public/ui/shared/connection.js'));
  const socket = { connected: false, on: (event, fn) => (events[event] = fn) };
  w.LMConnection.attach(socket, { events: [], guardActions: false });
  const trigger = d.querySelector('.lm-account-trigger'),
    panel = d.getElementById('lm-account-panel');
  assert.equal(panel.hidden, true);
  assert.ok(panel.querySelector('.op-connection'));
  assert.equal(d.querySelector('[data-account-dot]').dataset.state, 'offline');
  trigger.click();
  assert.equal(panel.hidden, false);
  trigger.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(panel.hidden, true);
  assert.equal(d.activeElement, trigger);
  trigger.click();
  d.querySelector('main').click();
  assert.equal(panel.hidden, true);
  socket.connected = true;
  events.connect();
  assert.equal(d.querySelector('[data-account-dot]').dataset.state, 'online');
  w.close();
});
test('loading gate reveals on load, bfcache restore and bounded fallback', () => {
  const dom = new JSDOM('', { runScripts: 'outside-only' }),
    w = dom.window;
  let fallback;
  w.setTimeout = (fn) => {
    fallback = fn;
    return 1;
  };
  w.clearTimeout = () => {};
  w.requestAnimationFrame = (fn) => fn();
  w.eval(read('public/ui/shared/loading.js'));
  assert.equal(w.document.documentElement.classList.contains('lm-booting'), true);
  w.dispatchEvent(new w.Event('load'));
  assert.equal(w.document.documentElement.classList.contains('lm-booting'), false);
  w.document.documentElement.classList.add('lm-booting');
  fallback();
  assert.equal(w.document.documentElement.classList.contains('lm-booting'), false);
  w.document.documentElement.classList.add('lm-booting');
  w.dispatchEvent(new w.Event('pageshow'));
  assert.equal(w.document.documentElement.classList.contains('lm-booting'), false);
  w.close();
});

test('dashboard reordering crosses former groups, persists per user and resets without resizing', async () => {
  const dom = await dashboard(),
    w = dom.window,
    d = w.document,
    layout = d.querySelector('.lm-dashboard-layout');
  assert.ok(d.querySelector('#op-preferences #dashboard-customize'));
  assert.equal(d.querySelector('.lm-widget-resize'), null);
  const handle = d.querySelector('[data-dashboard-widget=time] .lm-widget-move');
  handle.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  assert.equal(layout.firstElementChild.dataset.dashboardWidget, 'time');
  const distribution = d.querySelector('[data-dashboard-widget=distribution] .lm-widget-move');
  distribution.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  assert.equal(layout.firstElementChild.dataset.dashboardWidget, 'distribution');
  const saved = w.localStorage.getItem('lm:dashboard:order:manager');
  assert.equal(JSON.parse(saved)[0], 'distribution');
  const restored = await dashboard('manager', null, saved),
    other = await dashboard('other', null, saved);
  assert.equal(
    restored.window.document.querySelector('.lm-dashboard-layout').firstElementChild.dataset
      .dashboardWidget,
    'distribution',
  );
  assert.equal(
    other.window.document.querySelector('.lm-dashboard-layout').firstElementChild.dataset
      .dashboardWidget,
    'queue',
  );
  restored.window.close();
  other.window.close();
  d.getElementById('dashboard-reset-order').click();
  assert.equal(layout.firstElementChild.dataset.dashboardWidget, 'queue');
  for (const widget of d.querySelectorAll('[data-dashboard-widget]'))
    assert.equal(widget.style.width, '');
  dom.window.close();
});

test('pointer drag keeps layout stable until drop and then moves directly to the target', async () => {
  const dom = await dashboard(),
    w = dom.window,
    d = w.document,
    layout = d.querySelector('.lm-dashboard-layout'),
    target = d.querySelector('[data-dashboard-widget=queue]'),
    handle = d.querySelector('[data-dashboard-widget=time] .lm-widget-move');
  layout.getBoundingClientRect = () => ({ top: 0, left: 0, width: 1000, height: 600 });
  target.getBoundingClientRect = () => ({ top: 0, left: 0, width: 240, height: 90 });
  d.elementFromPoint = () => target;
  const pointer = (type) => {
    const event = new w.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 17,
      button: 0,
      clientX: 10,
      clientY: 10,
    }))
      Object.defineProperty(event, key, { value });
    return event;
  };
  handle.dispatchEvent(pointer('pointerdown'));
  handle.dispatchEvent(pointer('pointermove'));
  assert.equal(layout.firstElementChild.dataset.dashboardWidget, 'queue');
  assert.ok(target.classList.contains('lm-widget-drop-target'));
  handle.dispatchEvent(pointer('pointerup'));
  assert.equal(layout.firstElementChild.dataset.dashboardWidget, 'time');
  assert.equal(target.classList.contains('lm-widget-drop-target'), false);
  dom.window.close();
});

test('drag inserts in the gap between cards and cancellation keeps the order', async () => {
  const dom = await dashboard(),
    w = dom.window,
    d = w.document;
  const layout = d.querySelector('.lm-dashboard-layout');
  layout.getBoundingClientRect = () => ({ top: 0, left: 0, width: 1000, height: 600 });
  const cards = [...layout.children];
  cards.forEach((card, i) => {
    card.getBoundingClientRect = () => ({ top: 0, left: i * 256, width: 240, height: 90 });
  });
  const handle = d.querySelector('[data-dashboard-widget=time] .lm-widget-move');
  const pointer = (type) => {
    const event = new w.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({
      pointerId: 42,
      button: 0,
      clientX: 248,
      clientY: 45,
    }))
      Object.defineProperty(event, key, { value });
    handle.dispatchEvent(event);
  };
  pointer('pointerdown');
  pointer('pointermove');
  assert.equal(d.querySelector('.lm-widget-insertion').hidden, false);
  pointer('pointercancel');
  assert.equal(layout.children[1].dataset.dashboardWidget, 'active');
  assert.equal(d.querySelector('.lm-widget-insertion').hidden, true);
  pointer('pointerdown');
  pointer('pointermove');
  pointer('pointerup');
  assert.equal(layout.children[1].dataset.dashboardWidget, 'time');
  assert.equal(layout.children[2].dataset.dashboardWidget, 'active');
  dom.window.close();
});

test('vertical drops create separate rows above and below cards, persist and reset', async () => {
  const dom = await dashboard(),
    w = dom.window,
    d = w.document;
  const layout = d.querySelector('.lm-dashboard-layout');
  const byKey = (key) => d.querySelector(`[data-dashboard-widget="${key}"]`);
  layout.getBoundingClientRect = () => ({ left: 0, top: 40, width: 1000, height: 800 });
  byKey('queue').getBoundingClientRect = () => ({ left: 0, top: 40, width: 240, height: 90 });
  const drag = (key, x, y) => {
    const handle = byKey(key).querySelector('.lm-widget-move');
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
      const event = new w.Event(type, { bubbles: true, cancelable: true });
      for (const [name, value] of Object.entries({
        pointerId: 27,
        button: 0,
        clientX: x,
        clientY: y,
      }))
        Object.defineProperty(event, name, { value });
      handle.dispatchEvent(event);
      if (type === 'pointermove')
        assert.equal(d.querySelector('.lm-widget-insertion').dataset.insertion, 'row');
    }
  };
  drag('time', 120, 30);
  assert.equal(byKey('time').style.gridRow, '1');
  assert.equal(byKey('queue').style.gridRow, '2');
  assert.equal(byKey('active').style.gridRow, '2');
  byKey('distribution').getBoundingClientRect = () => ({
    left: 0,
    top: 300,
    width: 496,
    height: 150,
  });
  drag('messages', 250, 290);
  assert.ok(Number(byKey('messages').style.gridRow) < Number(byKey('distribution').style.gridRow));
  drag('time', 250, 460);
  assert.ok(Number(byKey('time').style.gridRow) > Number(byKey('distribution').style.gridRow));
  const savedRows = w.localStorage.getItem('lm:dashboard:rows:manager');
  const restored = await dashboard('manager', null, null, savedRows);
  assert.equal(
    restored.window.document.querySelector('[data-dashboard-widget=messages]').style.gridRow,
    byKey('messages').style.gridRow,
  );
  assert.equal(
    restored.window.document.querySelector('[data-dashboard-widget=distribution]').style.gridRow,
    byKey('distribution').style.gridRow,
  );
  byKey('messages').hidden = true;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(byKey('distribution').style.gridRow, '2');
  d.getElementById('dashboard-reset-order').click();
  assert.deepEqual(JSON.parse(w.localStorage.getItem('lm:dashboard:rows:manager'))[0], [
    'queue',
    'active',
    'closed',
    'time',
  ]);
  restored.window.close();
  dom.window.close();
});
