'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const express = require('express');
const { createAuthState } = require('../src/integrations/baileys/auth-state');
const { createMediaStore } = require('../src/integrations/baileys/media-store');
const { createClient } = require('../src/integrations/baileys/client');
const requests = require('../src/integrations/messaging-requests');
const { normalizeBatch, deliverOutbox } = require('../src/modules/messaging').delivery;
async function directory(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-baileys-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw Error('Timed out waiting for event');
}
function library() {
  const sockets = [];
  const lib = {
    initAuthCreds: () => ({ registered: false }),
    BufferJSON: {},
    proto: { Message: { AppStateSyncKeyData: { fromObject: (value) => value } } },
    Browsers: { ubuntu: () => ['test'] },
    DisconnectReason: { loggedOut: 401, connectionReplaced: 440 },
    normalizeMessageContent: (value) => value,
    default() {
      const socket = {
        ev: new EventEmitter(),
        user: { id: '5511999999999:1@s.whatsapp.net' },
        end() {},
        logout: async () => {},
        sendMessage: async (jid, content) => {
          socket.lastSend = { jid, content };
          return { key: { id: 'sent-1' } };
        },
      };
      sockets.push(socket);
      return socket;
    },
  };
  return { lib, sockets };
}
test('provider requests keep broker compatibility and reject broker templates on Baileys', () => {
  const state = require('../src/integrations/channel-state');
  assert.equal(
    requests.createTextRequest(
      { text: 'oi', mobile: '5511999999999' },
      { MESSAGING_PROVIDER: 'otima', OTIMA_TEXT_URL: 'https://broker/text' },
    ).url,
    'https://broker/text',
  );
  state.setBaileysNumber('5511999999999');
  const request = requests.createTextRequest(
    { text: 'oi', mobile: '5511999999999' },
    { MESSAGING_PROVIDER: 'baileys' },
  );
  assert.equal(request.endpoint, 'BAILEYS_TEXT');
  assert.equal(request.body.sender, '5511999999999');
  state.setBaileysNumber('');
  assert.throws(
    () => requests.createTemplateRequest({}, { MESSAGING_PROVIDER: 'baileys' }),
    /indisponíveis/,
  );
  assert.throws(() => requests.provider({ MESSAGING_PROVIDER: 'unknown' }), /inválido/);
});
test('auth persists concurrent key updates and refuses corrupt sessions instead of resetting', async (t) => {
  const root = await directory(t),
    { lib } = library();
  const auth = await createAuthState(root, lib);
  await Promise.all([
    auth.state.keys.set({ session: { a: { value: 1 } } }),
    auth.state.keys.set({ session: { b: { value: 2 } } }),
  ]);
  const restored = await createAuthState(root, lib);
  assert.deepEqual(await restored.state.keys.get('session', ['a', 'b']), {
    a: { value: 1 },
    b: { value: 2 },
  });
  await restored.state.keys.set({ session: { a: null } });
  assert.equal((await restored.state.keys.get('session', ['a'])).a, undefined);
  await restored.clear();
  await assert.rejects(fs.access(path.join(root, 'session.json')), { code: 'ENOENT' });
  await fs.writeFile(path.join(root, 'session.json'), 'corrupt');
  await assert.rejects(createAuthState(root, lib), SyntaxError);
});
test('private media rejects traversal, dangerous types, empty and oversized files', async (t) => {
  const media = createMediaStore(await directory(t), 20);
  const id = await media.write(Buffer.from('pdf'), 'application/pdf', 'operator');
  const file = await media.read(id);
  assert.equal(file.owner, 'operator');
  assert.equal(file.mime, 'application/pdf');
  assert.equal(file.data.toString(), 'pdf');
  assert.throws(() => media.resolve('../auth/session.json'), /inválido/);
  await assert.rejects(media.write(Buffer.from('html'), 'text/html'), /não suportado/);
  await assert.rejects(media.write(Buffer.alloc(21), 'application/pdf'), /10 MB/);
  await assert.rejects(media.write(Buffer.alloc(0), 'application/pdf'), /não suportado/);
});
test('internal media paths are accepted only by trusted in-process events', () => {
  const body = [
    {
      message_id: 'id',
      phone: '5511999999999',
      payload: {
        type: 'image',
        body: { file: '/api/channel-media/12345678-1234-1234-1234-123456789abc.jpg' },
      },
    },
  ];
  assert.throws(() => normalizeBatch(body, 'message', 'account'), /HTTPS/);
  assert.equal(normalizeBatch(body, 'message', 'account', { trustedMedia: true })[0].type, 'image');
  body[0].payload.body.file = '/api/channel-media/../../auth/session.json';
  assert.throws(() => normalizeBatch(body, 'message', 'account', { trustedMedia: true }), /HTTPS/);
});
test('QR lifecycle discovers the account, accepts individual contacts, receipts and unlink', async (t) => {
  const root = await directory(t),
    { lib, sockets } = library(),
    messages = [],
    receipts = [],
    accounts = [];
  const client = createClient({
    directory: root,
    media: createMediaStore(path.join(root, 'media')),
    env: {
      ENABLE_PROVIDER_SENDS: 'true',
    },
    loadLibrary: async () => lib,
    qrImage: async () => 'data:image/png;base64,test',
    onMessage: async (value) => messages.push(value),
    onReceipt: async (value) => receipts.push(value),
    onAccount: async (value) => accounts.push(value),
  });
  t.after(() => client.stop());
  await Promise.all([client.connect(), client.connect()]);
  assert.equal(sockets.length, 1);
  sockets[0].ev.emit('connection.update', { qr: 'private-qr' });
  await waitFor(() => client.status().state === 'qr');
  assert.match(client.status().qr, /^data:image/);
  sockets[0].ev.emit('connection.update', { connection: 'open' });
  await waitFor(() => client.status().state === 'connected');
  assert.deepEqual(accounts, ['5511999999999']);
  assert.equal(client.status().qr, null);
  const msg = {
    key: { id: 'incoming', remoteJid: '5511888888888@s.whatsapp.net' },
    message: { conversation: 'Olá' },
  };
  sockets[0].ev.emit('messages.upsert', { type: 'append', messages: [msg] });
  sockets[0].ev.emit('messages.upsert', {
    type: 'notify',
    messages: [
      msg,
      { ...msg, key: { ...msg.key, fromMe: true } },
      { ...msg, key: { ...msg.key, remoteJid: 'group@g.us' } },
    ],
  });
  await waitFor(() => messages.length === 1);
  assert.equal(messages[0].payload.body, 'Olá');
  sockets[0].ev.emit('messages.update', [
    { key: { id: 'sent-1', fromMe: true }, update: { status: 4 } },
  ]);
  await waitFor(() => receipts.length === 1);
  assert.equal(receipts[0].status, 'lido');
  assert.equal(
    (
      await client.request({
        endpoint: 'BAILEYS_TEXT',
        body: JSON.stringify({ mobile: '5511888888888', text: 'Teste', sender: '5511999999999' }),
      })
    ).status,
    200,
  );
  assert.equal(sockets[0].lastSend.jid, '5511888888888@s.whatsapp.net');
  assert.equal(
    (
      await client.request({
        endpoint: 'BAILEYS_TEXT',
        body: JSON.stringify({
          mobile: '5511777777777',
          text: 'Bloquear',
          sender: '5511999999999',
        }),
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await client.request({
        endpoint: 'BAILEYS_TEXT',
        body: JSON.stringify({
          mobile: '5511888888888',
          text: 'Não reutilizar fila de outro remetente',
          sender: '5511666666666',
        }),
      })
    ).status,
    403,
  );
  await client.disconnect();
  assert.equal(accounts.at(-1), null);
  assert.equal(client.status().state, 'disconnected');
  await assert.rejects(fs.access(path.join(root, 'auth/session.json')), { code: 'ENOENT' });
});
test('outbox restricts pending sends and interrupted jobs to the selected provider', async () => {
  const previous = process.env.ENABLE_PROVIDER_SENDS;
  process.env.ENABLE_PROVIDER_SENDS = 'true';
  const sqls = [];
  const connection = {
    query(sql, _params, cb) {
      if (typeof _params === 'function') cb = _params;
      sqls.push(sql);
      cb(null, sql.includes('GET_LOCK') ? [{ acquired: 1 }] : []);
    },
    release() {},
  };
  const db = { query: connection.query, getConnection: (cb) => cb(null, connection) };
  try {
    await deliverOutbox(
      db,
      () => {
        throw Error('No jobs should be sent');
      },
      { provider: 'baileys' },
    );
    for (const sql of sqls.filter(
      (s) => s.includes("state='pending'") || s.includes("state='sending'"),
    )) {
      assert.match(sql, /BAILEYS_TEXT/);
      assert.doesNotMatch(sql, /OTIMA_TEXT_URL/);
    }
  } finally {
    if (previous === undefined) delete process.env.ENABLE_PROVIDER_SENDS;
    else process.env.ENABLE_PROVIDER_SENDS = previous;
  }
});

test('channel HTTP protects QR, connection commands and media with authentication and ownership', async (t) => {
  const previous = process.env.ALLOWED_ORIGINS;
  const media = createMediaStore(await directory(t));
  const file = await media.write(Buffer.from('sample'), 'application/pdf', 'operator');
  const app = express();
  let connects = 0;
  require('../src/http/messaging-channel').mount(app, {
    provider: 'baileys',
    media,
    database: { query: (_sql, _params, cb) => cb(null, []) },
    auth: {
      authenticate: async (headers) => {
        if (!headers['x-test-user']) throw Error('No session');
        return { id: headers['x-test-user'], perfil: headers['x-test-user'] === 'manager' ? 1 : 3 };
      },
    },
    client: {
      status: () => ({ qr: 'private', state: 'qr' }),
      connect: async () => {
        connects++;
      },
      disconnect: async () => {},
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  process.env.ALLOWED_ORIGINS = base;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (previous === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = previous;
  });
  assert.equal((await fetch(base + '/api/messaging-channel')).status, 401);
  assert.equal(
    (await fetch(base + '/api/messaging-channel', { headers: { 'x-test-user': 'operator' } }))
      .status,
    403,
  );
  const status = await fetch(base + '/api/messaging-channel', {
    headers: { 'x-test-user': 'manager' },
  });
  assert.equal(status.headers.get('cache-control'), 'no-store');
  assert.equal((await status.json()).qr, 'private');
  assert.equal(
    (
      await fetch(base + '/api/messaging-channel/connect', {
        method: 'POST',
        headers: { 'x-test-user': 'manager', Origin: 'https://evil.example' },
      })
    ).status,
    403,
  );
  assert.equal(connects, 0);
  assert.equal(
    (
      await fetch(base + '/api/messaging-channel/connect', {
        method: 'POST',
        headers: { 'x-test-user': 'manager', Origin: base },
      })
    ).status,
    200,
  );
  assert.equal(connects, 1);
  assert.equal(
    (await fetch(base + '/api/channel-media/' + file, { headers: { 'x-test-user': 'operator' } }))
      .status,
    200,
  );
  assert.equal(
    (await fetch(base + '/api/channel-media/' + file, { headers: { 'x-test-user': 'other' } }))
      .status,
    403,
  );
  assert.equal((await fetch(base + '/api/channel-media/' + file)).status, 401);
});

test('Baileys accepts the account selected by QR and preflight requires only private storage', async (t) => {
  const { lib, sockets } = library();
  const client = createClient({
    directory: await directory(t),
    media: {},
    env: {
      ENABLE_PROVIDER_SENDS: 'true',
    },
    loadLibrary: async () => lib,
    onMessage: async () => {},
    onReceipt: async () => {},
  });
  t.after(() => client.stop());
  await client.connect();
  sockets[0].ev.emit('connection.update', { connection: 'open' });
  await waitFor(() => client.status().state === 'connected');
  assert.equal(client.status().number, '5511999999999');
  await client.disconnect();
  let error;
  try {
    require('../lib/production-preflight').validateProductionEnvironment({
      NODE_ENV: 'production',
      MESSAGING_PROVIDER: 'baileys',
      ENABLE_PROVIDER_SENDS: 'false',
    });
  } catch (caught) {
    error = caught;
  }
  assert.match(error.message, /BAILEYS_DATA_DIR/);
  assert.doesNotMatch(error.message, /CCS_MOBILE|BAILEYS_ALLOWED_NUMBERS/);
});

test('pinned SDK imports and preserves actual cryptographic credentials without a network connection', async (t) => {
  const lib = await import('@whiskeysockets/baileys');
  assert.equal(typeof lib.default, 'function');
  const root = await directory(t);
  const auth = await createAuthState(root, lib);
  await auth.save();
  const restored = await createAuthState(root, lib);
  assert.ok(Buffer.isBuffer(restored.state.creds.noiseKey.private));
  assert.deepEqual(restored.state.creds.noiseKey.private, auth.state.creds.noiseKey.private);
});

test('channel UI displays and clears QR without exposing a raw session string', async (t) => {
  const { JSDOM } = require('jsdom');
  const source = await fs.readFile(path.join(__dirname, '../public/supervisor/canal.html'), 'utf8');
  const dom = new JSDOM(source, {
    url: 'https://example.test/supervisor/canal.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  t.after(() => dom.window.close());
  let state = 'disconnected';
  dom.window.confirm = () => true;
  dom.window.fetch = async (url) => {
    if (url.endsWith('/connect')) state = 'qr';
    if (url.endsWith('/disconnect')) state = 'disconnected';
    return {
      ok: true,
      status: 200,
      json: async () => ({
        provider: 'baileys',
        state,
        qr: state === 'qr' ? 'data:image/png;base64,dGVzdA==' : null,
        qrExpiresAt: Date.now() + 45000,
        sendsEnabled: false,
      }),
    };
  };
  dom.window.eval(
    await fs.readFile(path.join(__dirname, '../public/ui/supervisor/channel.js'), 'utf8'),
  );
  const doc = dom.window.document;
  await waitFor(() => !doc.getElementById('channel-connect').disabled);
  doc.getElementById('channel-connect').click();
  await waitFor(() => !doc.getElementById('channel-qr').hidden);
  assert.match(doc.getElementById('channel-qr').src, /^data:image\/png/);
  doc.getElementById('channel-disconnect').click();
  await waitFor(() => doc.getElementById('channel-qr').hidden);
  assert.equal(doc.getElementById('channel-qr').getAttribute('src'), null);
});
