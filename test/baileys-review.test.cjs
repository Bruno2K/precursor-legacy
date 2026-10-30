'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { createCipheriv, createHmac } = require('node:crypto');
const { createClient } = require('../src/integrations/baileys/client');
const { createAuthState } = require('../src/integrations/baileys/auth-state');
const { createEventStore } = require('../src/integrations/baileys/event-store');
const { createMediaStore, validateMediaType } = require('../src/integrations/baileys/media-store');
const { downloadMedia } = require('../src/integrations/baileys/media-download');
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
async function until(predicate) {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw Error('Timeout');
}
async function setup(t, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'baileys-review-'));
  const sockets = [];
  const lib = {
    initAuthCreds: () => ({ registered: false }),
    BufferJSON: {},
    Browsers: { ubuntu: () => ['test'] },
    DisconnectReason: { loggedOut: 401, connectionReplaced: 440 },
    normalizeMessageContent: (value) => value,
    default(config) {
      const socket = {
        config,
        ev: new EventEmitter(),
        user: { id: '5511999999999:1@s.whatsapp.net' },
        end() {
          socket.ended = true;
        },
        async logout() {
          socket.loggedOut = true;
        },
        async sendMessage(jid, content) {
          socket.sent = { jid, content };
          return { key: { id: 'sent' } };
        },
      };
      sockets.push(socket);
      return socket;
    },
  };
  const env = {
    CCS_MOBILE: '5511999999999',
    BAILEYS_ALLOWED_NUMBERS: '5511888888888',
    ENABLE_PROVIDER_SENDS: 'true',
  };
  const client = createClient({
    directory: root,
    media: createMediaStore(path.join(root, 'media')),
    env,
    loadLibrary: async () => lib,
    onMessage: async () => {},
    onReceipt: async () => {},
    ...options,
  });
  t.after(async () => {
    await client.stop();
    await fs.rm(root, { recursive: true, force: true });
  });
  async function connected() {
    await client.connect();
    sockets.at(-1).ev.emit('connection.update', { connection: 'open' });
    await until(() => client.status().state === 'connected');
  }
  return { client, sockets, env, lib, root, connected };
}
const incoming = {
  key: { id: 'in-1', remoteJid: '5511888888888@s.whatsapp.net' },
  message: { conversation: 'hello' },
};
const textRequest = {
  endpoint: 'BAILEYS_TEXT',
  body: JSON.stringify({ sender: '5511999999999', mobile: '5511888888888', text: 'hello' }),
};
test('connect and stop serialize even while the lazy SDK import is pending', async (t) => {
  const gate = deferred();
  const context = await setup(t, { loadLibrary: () => gate.promise });
  const connection = context.client.connect();
  const stopping = context.client.stop();
  gate.resolve(context.lib);
  await Promise.all([connection, stopping]);
  assert.equal(context.client.status().state, 'disconnected');
  assert.equal(context.sockets.length, 1);
  assert.equal(context.sockets[0].ended, true);
  assert.equal(context.sockets[0].ev.listenerCount('creds.update'), 0);
});
test('late QR cannot republish after stop and the final credential mutation survives restart', async (t) => {
  const gate = deferred();
  const { client, sockets, root } = await setup(t, { qrImage: () => gate.promise });
  await client.connect();
  sockets[0].config.auth.creds.registered = true;
  sockets[0].ev.emit('creds.update', {});
  sockets[0].ev.emit('connection.update', { qr: 'secret' });
  await new Promise((r) => setImmediate(r));
  const stopping = client.stop();
  gate.resolve('data:image/png;base64,test');
  await stopping;
  assert.equal(client.status().qr, null);
  assert.equal(client.status().state, 'disconnected');
  assert.equal(
    JSON.parse(await fs.readFile(path.join(root, 'auth/session.json'))).creds.registered,
    true,
  );
  sockets[0].ev.emit('connection.update', { connection: 'open' });
  assert.equal(client.status().state, 'disconnected');
});
test('remote logout deletes credentials permanently and stop does not recreate them', async (t) => {
  const { client, sockets, root, connected } = await setup(t);
  await connected();
  sockets[0].ev.emit('connection.update', {
    connection: 'close',
    lastDisconnect: { error: { output: { statusCode: 401 } } },
  });
  await until(() => client.status().error === 'LOGGED_OUT');
  await client.stop();
  await assert.rejects(fs.access(path.join(root, 'auth/session.json')), { code: 'ENOENT' });
});
test('auth cannot recreate a cleared session through a late key or credential update', async (t) => {
  const { root, lib } = await setup(t);
  const auth = await createAuthState(path.join(root, 'isolated'), lib);
  await auth.save();
  await auth.clear();
  await assert.rejects(auth.save(), /CLEARED/);
  await assert.rejects(auth.state.keys.set({ session: { id: {} } }), /CLEARED/);
});
test('disabled sends are refused by the adapter and a disconnect fences a media read in progress', async (t) => {
  const gate = deferred();
  const { client, sockets, env, connected } = await setup(t, {
    media: { read: () => gate.promise },
  });
  await connected();
  env.ENABLE_PROVIDER_SENDS = 'false';
  assert.equal((await client.request(textRequest)).status, 403);
  assert.equal(sockets[0].sent, undefined);
  env.ENABLE_PROVIDER_SENDS = 'true';
  const sending = client.request({
    endpoint: 'BAILEYS_MEDIA',
    body: JSON.stringify({
      sender: env.CCS_MOBILE,
      mobile: env.BAILEYS_ALLOWED_NUMBERS,
      file: 'id',
      type: 'image',
    }),
  });
  const rejected = assert.rejects(sending, { code: 'OFFLINE' });
  const stopping = client.stop();
  await new Promise((r) => setImmediate(r));
  gate.resolve({ mime: 'image/png', data: Buffer.from('sample') });
  await Promise.all([rejected, stopping]);
  assert.equal(sockets[0].sent, undefined);
});
test('failed inbox writes replay from the private journal after restart', async (t) => {
  let unavailable = true;
  const received = [];
  const { client, sockets, connected, root } = await setup(t, {
    onMessage: async (event) => {
      if (unavailable) throw Error('database unavailable');
      received.push(event);
    },
  });
  await connected();
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [incoming] });
  await until(() => client.status().error === 'EVENT_DELIVERY_FAILED');
  assert.equal((await fs.readdir(path.join(root, 'events'))).length, 1);
  await client.stop();
  unavailable = false;
  await connected();
  await until(() => received.length === 1);
  assert.equal(received[0].message_id, 'in-1');
  assert.deepEqual(await fs.readdir(path.join(root, 'events')), []);
});
test('stop drains an inbox callback before returning', async (t) => {
  const gate = deferred(),
    entered = deferred();
  const { client, sockets, connected } = await setup(t, {
    onMessage: async () => {
      entered.resolve();
      await gate.promise;
    },
  });
  await connected();
  sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [incoming] });
  await entered.promise;
  let stopped = false;
  const stopping = client.stop().then(() => {
    stopped = true;
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(stopped, false);
  gate.resolve();
  await stopping;
});
test('journal deduplicates pending events and does not replay another sender account', async (t) => {
  const { root } = await setup(t);
  const events = createEventStore(path.join(root, 'journal'));
  const record = {
    number: '5511999999999',
    kind: 'message',
    event: { message_id: 'id', payload: { type: 'text', body: 'hello' } },
  };
  await Promise.all([events.put(record), events.put(record)]);
  assert.equal((await fs.readdir(path.join(root, 'journal'))).length, 1);
  let calls = 0;
  await events.replay('5511000000000', async () => {
    calls++;
  });
  assert.equal(calls, 0);
  await events.replay(record.number, async () => {
    calls++;
  });
  assert.equal(calls, 1);
});
test('media quota serializes writes and rejects an oversized on-disk file', async (t) => {
  const { root } = await setup(t);
  const media = createMediaStore(path.join(root, 'quota'), 20, 1500);
  const results = await Promise.allSettled(
    Array.from({ length: 100 }, () => media.write(Buffer.alloc(20), 'application/pdf')),
  );
  assert.ok(results.some((result) => result.status === 'rejected'));
  const id = results.find((result) => result.status === 'fulfilled').value;
  await fs.writeFile(media.resolve(id), Buffer.alloc(21));
  await assert.rejects(media.read(id), { code: 'VALIDATION' });
  assert.throws(() => validateMediaType('ptt', 'audio/mpeg'), { code: 'VALIDATION' });
  assert.throws(() => validateMediaType('audio', 'audio/webm'), { code: 'VALIDATION' });
  assert.doesNotThrow(() => validateMediaType('document', 'audio/webm'));
});
test('media download refuses private hosts and redirects, verifies the SDK MAC and decrypts', async () => {
  const sdk = await import('@whiskeysockets/baileys');
  const mediaKey = Buffer.alloc(32, 7);
  const keys = await sdk.getMediaKeys(mediaKey, 'image');
  const cipher = createCipheriv('aes-256-cbc', keys.cipherKey, keys.iv);
  const plaintext = Buffer.from('private attachment');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const mac = createHmac('sha256', keys.macKey)
    .update(keys.iv)
    .update(ciphertext)
    .digest()
    .subarray(0, 10);
  const encrypted = Buffer.concat([ciphertext, mac]);
  const item = { url: 'https://mmg.whatsapp.net/media', mediaKey };
  let calls = 0;
  const fetcher = async (_url, options) => {
    calls++;
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    return new Response(encrypted);
  };
  assert.deepEqual(await downloadMedia(item, 'image', sdk, fetcher), plaintext);
  encrypted[0] ^= 1;
  await assert.rejects(downloadMedia(item, 'image', sdk, fetcher), /Integridade/);
  await assert.rejects(
    downloadMedia({ ...item, url: 'https://127.0.0.1/admin' }, 'image', sdk, fetcher),
    /Origem/,
  );
  await assert.rejects(
    downloadMedia({ ...item, directPath: '//127.0.0.1/admin' }, 'image', sdk, fetcher),
    /Caminho/,
  );
  assert.equal(calls, 2);
});
test('legacy conversations cannot silently switch providers or sender numbers', () => {
  const { assertConversationChannel } = require('../src/integrations/messaging-requests');
  const baileys = { MESSAGING_PROVIDER: 'baileys', CCS_MOBILE: '5511999999999' };
  assert.throws(() => assertConversationChannel({ origem: '1' }, baileys), { code: 'CONFLICT' });
  assert.throws(() => assertConversationChannel({ origem: 'baileys:5511888888888' }, baileys), {
    code: 'CONFLICT',
  });
  assert.doesNotThrow(() =>
    assertConversationChannel({ origem: 'baileys:' + baileys.CCS_MOBILE }, baileys),
  );
  assert.throws(() => assertConversationChannel({ origem: 'baileys:' + baileys.CCS_MOBILE }, {}), {
    code: 'CONFLICT',
  });
  assert.doesNotThrow(() => assertConversationChannel({ origem: '1' }, {}));
});

test('getMessage restores SDK retry payloads after restart without sending again', async (t) => {
  const { client, sockets, connected } = await setup(t);
  await connected();
  const message = { conversation: 'retry content' };
  sockets[0].sendMessage = async () => ({ key: { id: 'retry-id' }, message });
  await client.request(textRequest);
  await client.stop();
  await connected();
  assert.deepEqual(await sockets[1].config.getMessage({ id: 'retry-id' }), message);
  assert.equal(sockets[1].sent, undefined);
});

test('media authorization runs before loading bytes and survives return to the broker', async (t) => {
  const express = require('express');
  const app = express();
  let reads = 0;
  require('../src/http/messaging-channel').mount(app, {
    client: null,
    provider: 'otima',
    auth: { authenticate: async (headers) => ({ id: headers['x-user'], perfil: 3 }) },
    database: { query: (_sql, _params, cb) => cb(null, []) },
    media: {
      metadata: async () => ({ owner: 'owner' }),
      read: async () => {
        reads++;
        return { mime: 'application/pdf', data: Buffer.from('sample') };
      },
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => new Promise((r) => server.close(r)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/channel-media/id';
  assert.equal((await fetch(url, { headers: { 'x-user': 'other' } })).status, 403);
  assert.equal(reads, 0);
  const response = await fetch(url, { headers: { 'x-user': 'owner' } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(reads, 1);
});

test('channel UI clears an expired QR and rejects an old poll after disconnect', async (t) => {
  const { JSDOM } = require('jsdom');
  const root = path.join(__dirname, '..');
  const dom = new JSDOM(
    await fs.readFile(path.join(root, 'public/supervisor/canal.html'), 'utf8'),
    {
      url: 'https://example.test/supervisor/canal.html',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    },
  );
  t.after(() => dom.window.close());
  const gate = deferred();
  let polls = 0,
    disconnected = false;
  const qr = () => ({
    provider: 'baileys',
    state: 'qr',
    qr: 'data:image/png;base64,dGVzdA==',
    qrExpiresAt: Date.now() + 50,
  });
  dom.window.confirm = () => true;
  dom.window.fetch = async (url) => ({
    ok: true,
    status: 200,
    json: async () => {
      if (url.endsWith('/disconnect')) {
        disconnected = true;
        return { provider: 'baileys', state: 'disconnected' };
      }
      if (++polls === 1) return qr();
      if (!disconnected) return gate.promise;
      return { provider: 'baileys', state: 'disconnected' };
    },
  });
  dom.window.eval(await fs.readFile(path.join(root, 'public/ui/supervisor/channel.js'), 'utf8'));
  const doc = dom.window.document,
    image = doc.getElementById('channel-qr');
  await until(() => !image.hidden);
  await until(() => image.hidden);
  assert.equal(image.getAttribute('src'), null);
  dom.window.dispatchEvent(new dom.window.Event('pageshow'));
  await until(() => polls >= 2);
  doc.getElementById('channel-disconnect').click();
  await until(() => disconnected);
  gate.resolve(qr());
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(image.hidden, true);
  assert.equal(image.getAttribute('src'), null);
});
