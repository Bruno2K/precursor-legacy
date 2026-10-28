'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM } = require('jsdom');
function fixture({ localMode = false } = {}) {
  const dom = new JSDOM('', { runScripts: 'outside-only' }),
    w = dom.window,
    xhrs = [],
    calls = [];
  let recipient = 'first',
    rendered = 0;
  w.XMLHttpRequest = class {
    constructor() {
      xhrs.push(this);
    }
    open() {}
    send() {}
  };
  w.eval(
    fs.readFileSync(path.join(__dirname, '../public/features/attendance/media-upload.js'), 'utf8'),
  );
  const socket = {
    connected: true,
    timeout() {
      return this;
    },
    emit(event, payload, ack) {
      calls.push({ event, payload, ack });
    },
  };
  const uploader = w.LMMediaUpload.create({
    socket,
    getRecipient: () => recipient,
    uploadUrl: '/upload',
    fileUrl: '/file/',
    createId: () => 'stable-command',
    localMode,
    onConfirmed: () => {
      rendered++;
    },
  });
  const file = new w.File(['file'], 'sample.pdf');
  return {
    dom,
    w,
    xhrs,
    calls,
    socket,
    file,
    uploader,
    rendered: () => rendered,
    select: (value) => {
      recipient = value;
    },
    complete(body) {
      const xhr = xhrs.at(-1);
      xhr.status = 200;
      xhr.readyState = 4;
      xhr.responseText = body;
      xhr.onreadystatechange();
    },
  };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
test('concurrent submissions share a command and render only after the server ACK', async () => {
  const f = fixture(),
    first = f.uploader.upload(f.file, 'document'),
    second = f.uploader.upload(f.file, 'document');
  assert.equal(first, second);
  assert.equal(f.xhrs.length, 1);
  f.complete('{"hashfile":"sample.pdf"}');
  await tick();
  assert.equal(f.calls.length, 1);
  assert.equal(f.rendered(), 0);
  f.calls[0].ack(null, { ok: true, id: 'id', state: 'pending' });
  await first;
  assert.equal(f.rendered(), 1);
  await f.uploader.upload(f.file, 'document');
  assert.equal(f.calls.length, 1);
  assert.equal(f.rendered(), 1);
  f.dom.window.close();
});
test('uncertain ACK can retry the same uploaded file and recipient without duplicating upload or key', async () => {
  const f = fixture(),
    first = f.uploader.upload(f.file, 'document');
  f.complete('{"hashfile":"sample.pdf"}');
  await tick();
  f.calls[0].ack(Error('timeout'));
  await assert.rejects(first, { code: 'UNCONFIRMED' });
  f.select('second');
  const retry = f.uploader.upload(f.file, 'document');
  await tick();
  assert.equal(f.xhrs.length, 1);
  assert.equal(f.calls[1].payload.mobile, 'first');
  assert.equal(f.calls[1].payload.clientMessageId, f.calls[0].payload.clientMessageId);
  f.calls[1].ack(null, { ok: true, id: 'id', state: 'pending' });
  await retry;
  assert.equal(f.rendered(), 1);
  f.dom.window.close();
});
test('upload rejects malformed data and server refusal without rendering a message', async () => {
  for (const response of ['not json', '{"hashfile":"../secret"}']) {
    const f = fixture(),
      pending = f.uploader.upload(f.file, 'document');
    f.complete(response);
    await assert.rejects(pending);
    assert.equal(f.calls.length, 0);
    assert.equal(f.rendered(), 0);
    f.dom.window.close();
  }
  const f = fixture(),
    pending = f.uploader.upload(f.file, 'document');
  f.complete('{"hashfile":"sample.pdf"}');
  await tick();
  f.calls[0].ack(null, { ok: false, code: 'FORBIDDEN', message: 'Recusado' });
  await assert.rejects(pending, { code: 'FORBIDDEN' });
  assert.equal(f.rendered(), 0);
  f.dom.window.close();
});
test('local mode never opens an upload connection', async () => {
  const f = fixture({ localMode: true });
  await assert.rejects(f.uploader.upload(f.file, 'document'), { code: 'LOCAL_UPLOAD_DISABLED' });
  assert.equal(f.xhrs.length, 0);
  assert.equal(f.calls.length, 0);
  f.dom.window.close();
});
