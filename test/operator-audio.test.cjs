'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const flush = () => new Promise((resolve) => setImmediate(resolve));
function player() {
  const dom = new JSDOM('<main></main>', {
    url: 'http://localhost/atendente/chat.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const w = dom.window;
  w.eval(read('public/security-client.js'));
  w.eval(read('public/ui/operator/audio-messages.js'));
  const main = w.document.querySelector('main');
  main.innerHTML =
    w.LMAudioMessages.markup({
      direction: 'in',
      url: '/example.wav',
      time: '10:20',
      name: 'Contato <seguro>',
    }) +
    w.LMAudioMessages.markup({ direction: 'out', url: '/other.wav', time: '10:21', name: 'Você' });
  const roots = [...main.querySelectorAll('[data-audio-message]')];
  const media = roots.map((root) => {
    const audio = root.querySelector('audio');
    let paused = true;
    Object.defineProperties(audio, {
      paused: { get: () => paused },
      duration: { value: 120, configurable: true },
      currentTime: { value: 0, writable: true },
      ended: { value: false },
    });
    audio.play = async () => {
      paused = false;
      audio.dispatchEvent(new w.Event('play'));
    };
    audio.pause = () => {
      paused = true;
      audio.dispatchEvent(new w.Event('pause'));
    };
    w.LMAudioMessages.enhance(root);
    return audio;
  });
  return { dom, w, roots, media };
}
test('áudio tem controles próprios, escapa legenda/nome e preserva recurso nativo sem JavaScript', () => {
  const { dom, w, roots } = player();
  assert.equal(roots[0].querySelector('seguro'), null);
  assert.match(roots[0].getAttribute('aria-label'), /Contato <seguro>/);
  assert.equal(roots[0].querySelector('audio').hidden, true);
  assert.equal(roots[0].querySelector('[data-audio-duration]').textContent, '2:00');
  const html = w.LMAudioMessages.markup({
    direction: 'out',
    url: 'javascript:alert(1)',
    name: '<img>',
    caption: '<script>1</script>',
    time: 'x',
  });
  assert.doesNotMatch(html, /src="javascript:/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<audio controls/);
  dom.window.close();
});
test('reproduzir outro áudio pausa o anterior; avanço e velocidade refletem a mídia real', async () => {
  const { dom, w, roots, media } = player();
  roots[0].querySelector('[data-audio-play]').click();
  await flush();
  assert.equal(media[0].paused, false);
  roots[1].querySelector('[data-audio-play]').click();
  await flush();
  assert.equal(media[0].paused, true);
  assert.equal(media[1].paused, false);
  const seek = roots[1].querySelector('[data-audio-seek]');
  seek.value = '500';
  seek.dispatchEvent(new w.Event('input'));
  assert.equal(media[1].currentTime, 60);
  assert.equal(roots[1].querySelector('[data-audio-elapsed]').textContent, '1:00');
  assert.equal(seek.getAttribute('aria-valuetext'), '1:00 de 2:00');
  roots[1].querySelector('[data-audio-speed]').click();
  assert.equal(media[1].playbackRate, 1.5);
  roots[1].querySelector('[data-audio-speed]').click();
  assert.equal(media[1].playbackRate, 2);
  dom.window.close();
});
test('falha de áudio é visível e encerrar a página interrompe a reprodução', async () => {
  const { dom, w, roots, media } = player();
  media[0].play = () => Promise.reject(new Error('indisponível'));
  roots[0].querySelector('[data-audio-play]').click();
  await flush();
  assert.equal(roots[0].querySelector('.lm-audio-error').hidden, false);
  assert.match(roots[0].querySelector('.lm-audio-error').textContent, /indisponível/);
  roots[1].querySelector('[data-audio-play]').click();
  await flush();
  w.dispatchEvent(new w.Event('pagehide'));
  assert.equal(media[1].paused, true);
  dom.window.close();
});
function recording(options = {}) {
  const dom = new JSDOM(read('public/atendente/chat.html'), {
    url: 'http://localhost/atendente/chat.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const w = dom.window,
    doc = w.document;
  let stopped = 0,
    closed = 0,
    cancelled = 0,
    finished = 0,
    uploads = 0,
    locked = false;
  const stream = {
    getTracks: () => [
      {
        stop() {
          stopped++;
        },
      },
    ],
  };
  const encoder = {
    setOptions() {},
    startRecording() {},
    cancelRecording() {
      cancelled++;
    },
    finishRecording() {
      finished++;
    },
  };
  w.eval(read('public/ui/operator/audio-recorder.js'));
  const controller = w.LMAudioRecorder.attach({
    getStream: options.getStream || (() => Promise.resolve(stream)),
    createContext: () => ({
      resume: () => Promise.resolve(),
      createMediaStreamSource: () => ({}),
      close: () => {
        closed++;
        return Promise.resolve();
      },
    }),
    createEncoder: () => encoder,
    upload: (file) => {
      uploads++;
      return options.upload ? options.upload(file) : Promise.resolve({});
    },
    lock: (value) => {
      locked = value;
    },
  });
  return {
    dom,
    w,
    doc,
    stream,
    encoder,
    controller,
    counts: () => ({ stopped, closed, cancelled, finished, uploads, locked }),
  };
}
test('gravação só inicia após autorização e descartar libera dispositivo, texto e navegação', async () => {
  const r = recording();
  r.doc.getElementById('messageInputBox').value = 'Rascunho preservado';
  r.doc.getElementById('buttonSendAudio').click();
  assert.equal(r.controller.state, 'requesting');
  await flush();
  assert.equal(r.controller.state, 'recording');
  assert.equal(r.doc.getElementById('messageInputBox').disabled, true);
  r.doc.getElementById('button-cancel-audio').click();
  assert.equal(r.controller.state, 'idle');
  assert.equal(r.counts().uploads, 0);
  assert.equal(r.counts().stopped, 1);
  assert.equal(r.counts().closed, 1);
  assert.equal(r.counts().locked, false);
  assert.equal(r.doc.getElementById('messageInputBox').value, 'Rascunho preservado');
  assert.equal(r.doc.getElementById('messageInputBox').disabled, false);
  r.dom.window.close();
});
test('cancelar antes da resposta da permissão não inicia o gravador nem deixa microfone aberto', async () => {
  let grant;
  const r = recording({
    getStream: () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  });
  r.doc.getElementById('buttonSendAudio').click();
  r.doc.getElementById('button-cancel-audio').click();
  grant(r.stream);
  await flush();
  assert.equal(r.controller.state, 'idle');
  assert.equal(r.counts().stopped, 1);
  assert.equal(r.counts().uploads, 0);
  r.dom.window.close();
});
test('permissão negada mostra orientação e descartar recupera o formulário', async () => {
  const r = recording({
    getStream: () => Promise.reject(Object.assign(new Error(), { name: 'NotAllowedError' })),
  });
  r.doc.getElementById('buttonSendAudio').click();
  await flush();
  assert.equal(r.controller.state, 'error');
  assert.match(r.doc.getElementById('lm-recorder-help').textContent, /não foi autorizado/);
  r.doc.getElementById('button-cancel-audio').click();
  assert.equal(r.doc.getElementById('lm-recorder').hidden, true);
  r.dom.window.close();
});
test('concluir aguarda codificação, não duplica envio e permite repetir somente um upload recusado', async () => {
  let attempts = 0;
  const r = recording({
    upload: () => (++attempts === 1 ? Promise.reject(new Error('falha')) : Promise.resolve({})),
  });
  r.doc.getElementById('buttonSendAudio').click();
  await flush();
  r.doc.getElementById('button-send-audio').click();
  r.doc.getElementById('button-send-audio').click();
  assert.equal(r.counts().finished, 1);
  assert.equal(r.counts().uploads, 0);
  assert.equal(r.controller.state, 'encoding');
  r.encoder.onComplete(r.encoder, new r.w.Blob(['audio'], { type: 'audio/mpeg' }));
  await flush();
  assert.equal(r.controller.state, 'error');
  assert.equal(r.counts().uploads, 1);
  assert.match(r.doc.getElementById('button-send-audio').textContent, /Tentar enviar/);
  r.doc.getElementById('button-send-audio').click();
  await flush();
  assert.equal(r.counts().uploads, 2);
  assert.equal(r.controller.state, 'idle');
  assert.equal(r.counts().locked, false);
  r.dom.window.close();
});

test('upload conserva o destinatário inicial mesmo se a conversa mudar antes da resposta', async () => {
  const dom = new JSDOM('<div id="chatA"></div><div id="chatB"></div>', {
    url: 'http://localhost',
    runScripts: 'outside-only',
    virtualConsole: new VirtualConsole(),
  });
  const w = dom.window;
  let xhr,
    recipient = 'A',
    confirmation;
  const commands = [];
  w.XMLHttpRequest = class {
    constructor() {
      xhr = this;
    }
    open() {}
    send() {}
  };
  w.eval(read('public/features/attendance/media-upload.js'));
  const uploader = w.LMMediaUpload.create({
    socket: {
      connected: true,
      timeout() {
        return this;
      },
      emit(event, payload, callback) {
        commands.push({ event, payload });
        confirmation = callback;
      },
    },
    getRecipient: () => recipient,
    uploadUrl: '/upload',
    fileUrl: '/file/',
    createId: () => 'audio-command',
    onConfirmed: (result) => {
      w.document.getElementById('chat' + result.mobile).textContent = 'Áudio';
    },
  });
  const promise = uploader.upload(
    new w.File(['test'], 'audio.mp3', { type: 'audio/mpeg' }),
    'audio',
  );
  recipient = 'B';
  xhr.status = 200;
  xhr.readyState = 4;
  xhr.responseText = JSON.stringify({ hashfile: 'local-test' });
  xhr.onreadystatechange();
  await flush();
  assert.equal(w.document.getElementById('chatA').textContent, '');
  confirmation(null, { ok: true, id: 'message-id', state: 'pending' });
  const result = await promise;
  assert.equal(result.mobile, 'A');
  assert.equal(commands[0].payload.mobile, 'A');
  assert.equal(w.document.getElementById('chatB').textContent, '');
  assert.match(w.document.getElementById('chatA').textContent, /Áudio/);
  assert.equal(xhr.timeout, 30000);
  dom.window.close();
});

test('prévia de áudio fica ausente em produção e sem isolamento de teste explícito', () => {
  const { mountLocalPreviews } = require('../src/http/local-previews');
  const env = {
    NODE_ENV: 'development',
    LOCAL_DOCKER: 'true',
    LOCAL_TEST_MODE: 'true',
    ENABLE_PROVIDER_SENDS: 'false',
  };
  for (const change of [
    { NODE_ENV: 'production' },
    { LOCAL_DOCKER: 'false' },
    { LOCAL_TEST_MODE: 'false' },
    { ENABLE_PROVIDER_SENDS: 'true' },
  ]) {
    let mounts = 0;
    mountLocalPreviews(
      {
        use() {
          mounts++;
        },
      },
      { auth: {}, publicDirectory: path.join(__dirname, '../public'), env: { ...env, ...change } },
    );
    assert.equal(mounts, 0);
  }
});
test('prévia isolada exige sessão válida também para seus recursos de áudio', async () => {
  const { mountLocalPreviews } = require('../src/http/local-previews');
  let args;
  const env = {
    NODE_ENV: 'development',
    LOCAL_DOCKER: 'true',
    LOCAL_TEST_MODE: 'true',
    ENABLE_PROVIDER_SENDS: 'false',
  };
  mountLocalPreviews(
    {
      use(...value) {
        args = value;
      },
    },
    {
      auth: {
        authenticate: async () => {
          throw new Error('sem sessão');
        },
      },
      publicDirectory: path.join(__dirname, '../public'),
      env,
    },
  );
  let status,
    next = false;
  await args[1](
    { headers: {} },
    {
      sendStatus: (value) => {
        status = value;
      },
    },
    () => {
      next = true;
    },
  );
  assert.equal(status, 401);
  assert.equal(next, false);
});
