const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
function simulation() {
  const d = new JSDOM(read('test/fixtures/conversation-preview/index.html'), {
    url: 'http://localhost/local-preview/conversation/',
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(),
  });
  const w = d.window;
  w.eval(read('public/security-client.js'));
  w.eval(read('public/ui/operator/audio-messages.js'));
  w.eval(read('public/features/attendance/messages.js'));
  w.eval(read('test/fixtures/conversation-preview/preview.js'));
  return { d, w, doc: w.document };
}
test('local conversation uses the real text renderer safely in both directions without a transport', () => {
  const { w, doc } = simulation();
  assert.equal(w.io, undefined);
  const input = doc.getElementById('sim-text');
  input.value = '<img src=x onerror=alert(1)> Olá';
  doc
    .getElementById('sim-form')
    .dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(doc.querySelectorAll('.chat-body-messages-block-right').length, 1);
  assert.equal(doc.querySelector('#sim-messages img'), null);
  assert.match(doc.querySelector('#sim-messages').textContent, /<img src=x/);
  doc.getElementById('sim-side').value = 'in';
  input.value = 'Resposta do contato';
  doc.getElementById('sim-form').dispatchEvent(new w.Event('submit', { cancelable: true }));
  assert.equal(doc.querySelectorAll('.chat-body-messages-block-left').length, 1);
  assert.equal(w.LMSecurity.safeUrl('blob:http://localhost/unowned'), '');
  w.close();
});
test('local files render image, PDF and audio and release all object URLs on clearing', () => {
  const { w, doc } = simulation();
  let created = 0;
  const revoked = [];
  w.URL.createObjectURL = () => 'blob:http://localhost/' + ++created;
  w.URL.revokeObjectURL = (url) => revoked.push(url);
  const input = doc.getElementById('sim-file');
  for (const [name, type] of [
    ['photo.png', 'image/png'],
    ['file.pdf', 'application/pdf'],
    ['voice.wav', 'audio/wav'],
  ]) {
    Object.defineProperty(input, 'files', {
      value: [new w.File(['test'], name, { type })],
      configurable: true,
    });
    input.dispatchEvent(new w.Event('change'));
  }
  assert.equal(doc.querySelector('#sim-messages img').src, 'blob:http://localhost/1');
  assert.ok(doc.querySelector('a[href="blob:http://localhost/2"]'));
  assert.ok(doc.querySelector('audio[src="blob:http://localhost/3"]'));
  assert.equal(w.LMSecurity.safeUrl('javascript:alert(1)'), '');
  doc.getElementById('sim-clear').click();
  assert.equal(revoked.length, 3);
  assert.equal(w.LMSecurity.safeUrl('blob:http://localhost/1'), '');
  assert.equal(doc.querySelectorAll('#sim-messages audio').length, 0);
  w.close();
});
test('simulation rejects oversized files before creating a URL', () => {
  const { w, doc } = simulation();
  w.URL.createObjectURL = () => {
    throw new Error('must not create URL');
  };
  const input = doc.getElementById('sim-file');
  Object.defineProperty(input, 'files', {
    value: [{ name: 'big.pdf', type: 'application/pdf', size: 26 * 1024 * 1024 }],
  });
  input.dispatchEvent(new w.Event('change'));
  assert.match(doc.getElementById('sim-status').textContent, /25 MB/);
  assert.equal(doc.querySelectorAll('#sim-messages a').length, 0);
  w.close();
});
test('Lucide SVG replacement preserves action labels and handlers', async () => {
  const d = new JSDOM(
    '<button aria-label="Anexar arquivo"><i class="fas fa-paperclip"></i></button>',
    { runScripts: 'outside-only' },
  );
  let clicked = 0;
  d.window.document.querySelector('button').addEventListener('click', () => clicked++);
  d.window.eval(read('public/ui/shared/icons.js'));
  await new Promise((resolve) =>
    d.window.document.addEventListener('DOMContentLoaded', resolve, { once: true }),
  );
  const b = d.window.document.querySelector('button');
  assert.ok(b.querySelector('svg.lm-icon[aria-hidden="true"]'));
  assert.equal(b.getAttribute('aria-label'), 'Anexar arquivo');
  b.click();
  assert.equal(clicked, 1);
  d.window.close();
});
test('both local preview routes require a valid authenticated session', async () => {
  const { mountLocalPreviews } = require('../src/http/local-previews');
  const mounts = [];
  mountLocalPreviews(
    {
      use(...args) {
        mounts.push(args);
      },
    },
    {
      auth: {
        authenticate: async () => {
          throw Error('no session');
        },
      },
      publicDirectory: path.join(__dirname, '../public'),
      env: {
        NODE_ENV: 'development',
        LOCAL_DOCKER: 'true',
        LOCAL_TEST_MODE: 'true',
        ENABLE_PROVIDER_SENDS: 'false',
      },
    },
  );
  assert.deepEqual(
    mounts.map((m) => m[0]),
    ['/local-preview/conversation', '/local-preview/audio'],
  );
  for (const route of mounts) {
    let code;
    await route[1]({ headers: {} }, { sendStatus: (c) => (code = c) }, () =>
      assert.fail('should deny'),
    );
    assert.equal(code, 401);
  }
});

test('simulation refuses executable documents and SVG without creating a blob URL', () => {
  const { w, doc } = simulation();
  w.URL.createObjectURL = () => assert.fail('unexpected object URL');
  const input = doc.getElementById('sim-file');
  for (const type of ['text/html', 'image/svg+xml', 'application/javascript']) {
    Object.defineProperty(input, 'files', {
      value: [new w.File(['<script>alert(1)</script>'], 'file', { type })],
      configurable: true,
    });
    input.dispatchEvent(new w.Event('change'));
    assert.match(doc.getElementById('sim-status').textContent, /Para este teste/);
  }
  assert.equal(doc.querySelector('#sim-messages a'), null);
  w.close();
});

test('all seeded preview media URLs point at the authenticated fixture directory', () => {
  const { w, doc } = simulation();
  doc.getElementById('sim-examples').click();
  const media = [...doc.querySelectorAll('#sim-messages img,#sim-messages audio,#sim-messages a')];
  assert.ok(media.length >= 3);
  for (const node of media) {
    const url = new URL(node.src || node.href);
    assert.ok(url.pathname.startsWith('/local-preview/conversation/'));
    assert.ok(
      fs.existsSync(
        path.join(__dirname, 'fixtures/conversation-preview', path.basename(url.pathname)),
      ),
    );
  }
  w.close();
});
