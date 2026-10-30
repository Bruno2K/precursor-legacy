'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { createAuthState } = require('./auth-state');
const { fail, mobile } = require('../../platform/security');
function createClient({
  directory,
  media,
  onMessage,
  onReceipt,
  env = process.env,
  loadLibrary = () => import('@whiskeysockets/baileys'),
  qrImage = (value) => require('qrcode').toDataURL(value, { width: 280, margin: 2 }),
}) {
  let socket,
    auth,
    library,
    generation = 0,
    reconnect,
    attempts = 0,
    pending = Promise.resolve();
  let snapshot = { state: 'disconnected', number: null, qr: null, qrExpiresAt: null, error: null };
  const allowed = () =>
    (env.BAILEYS_ALLOWED_NUMBERS || '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  function status() {
    return {
      provider: 'baileys',
      sendsEnabled: env.ENABLE_PROVIDER_SENDS === 'true',
      ...snapshot,
      qr: snapshot.qrExpiresAt > Date.now() ? snapshot.qr : null,
    };
  }
  function report(code) {
    snapshot.error = code;
    console.error(JSON.stringify({ event: 'baileys_error', code }));
  }
  function enqueue(operation) {
    pending = pending.then(operation).catch(() => report('EVENT_FAILED'));
  }
  async function incoming(message) {
    if (message.key?.fromMe || !message.key?.id || !message.message) return;
    const remote = message.key.remoteJid;
    if (!remote || !/@(?:s\.whatsapp\.net|lid)$/.test(remote)) return;
    let jid = remote;
    if (remote.endsWith('@lid')) {
      jid = message.key.remoteJidAlt;
      if (!jid?.endsWith('@s.whatsapp.net'))
        jid = await socket.signalRepository?.lidMapping?.getPNForLID(remote);
    }
    if (!jid?.endsWith('@s.whatsapp.net')) return report('PHONE_MAPPING_UNAVAILABLE');
    const number = mobile(jid.split('@')[0].split(':')[0]);
    if (allowed().length && !allowed().includes(number)) return;
    const content = library.normalizeMessageContent(message.message);
    const text = content?.conversation || content?.extendedTextMessage?.text;
    let payload;
    if (typeof text === 'string') payload = { type: 'text', body: text };
    else {
      const kind = ['image', 'audio', 'video', 'document'].find(
        (type) => content?.[type + 'Message'],
      );
      if (!kind) return;
      const item = content[kind + 'Message'];
      const stream = await library.downloadContentFromMessage(item, kind);
      const chunks = [];
      let size = 0;
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > 10 * 1024 * 1024) throw fail('VALIDATION', 'Mídia maior que 10 MB.');
        chunks.push(chunk);
      }
      const id = await media.write(Buffer.concat(chunks), item.mimetype);
      payload = {
        type: kind === 'audio' && item.ptt ? 'ptt' : kind,
        body: {
          file: '/api/channel-media/' + id,
          mime_type: item.mimetype,
          caption: item.caption || '',
          name: item.fileName || '',
        },
      };
    }
    await onMessage({
      message_id: message.key.id,
      phone: number,
      username: message.pushName || '',
      payload,
    });
  }
  async function connect() {
    if (env.LOCAL_TEST_MODE === 'true')
      throw fail('VALIDATION', 'A conexão real está desativada no simulador local.');
    if (socket || snapshot.state === 'connecting') return status();
    clearTimeout(reconnect);
    const current = ++generation;
    snapshot = { state: 'connecting', number: null, qr: null, qrExpiresAt: null, error: null };
    try {
      library = await loadLibrary();
      auth = await createAuthState(path.join(directory, 'auth'), library);
      if (current !== generation) return status();
      const client = library.default({
        auth: auth.state,
        logger: require('pino')({ level: 'silent' }),
        browser: library.Browsers.ubuntu('Precursor'),
        markOnlineOnConnect: false,
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        getMessage: async () => undefined,
      });
      socket = client;
      client.ev.on('creds.update', () =>
        enqueue(async () => {
          if (current === generation) await auth.save();
        }),
      );
      client.ev.on('connection.update', (update) =>
        enqueue(async () => {
          if (current !== generation) return;
          if (update.qr) {
            snapshot.qr = await qrImage(update.qr);
            snapshot.qrExpiresAt = Date.now() + 45000;
            snapshot.state = 'qr';
          }
          if (update.connection === 'open') {
            const number = mobile(
              String(client.user?.id || '')
                .split('@')[0]
                .split(':')[0],
            );
            if (env.CCS_MOBILE && number !== env.CCS_MOBILE) {
              snapshot = { ...snapshot, state: 'wrong_number', qr: null, number };
              report('NUMBER_MISMATCH');
              ++generation;
              socket = null;
              client.ev.removeAllListeners('connection.update');
              await client.logout().catch(() => report('UNLINK_FAILED'));
              client.end(Error('NUMBER_MISMATCH'));
              await auth.clear();
              return;
            }
            attempts = 0;
            snapshot = { state: 'connected', number, qr: null, qrExpiresAt: null, error: null };
            await auth.save();
          }
          if (update.connection === 'close') {
            const code = update.lastDisconnect?.error?.output?.statusCode;
            socket = null;
            ++generation;
            snapshot = { ...snapshot, state: 'disconnected', qr: null, qrExpiresAt: null };
            if (code === library.DisconnectReason.loggedOut) {
              await auth.clear();
              report('LOGGED_OUT');
            } else if (code === library.DisconnectReason.connectionReplaced)
              report('CONNECTION_REPLACED');
            else if (attempts++ < 8) {
              snapshot.state = 'reconnecting';
              reconnect = setTimeout(
                () => connect().catch(() => report('CONNECT_FAILED')),
                Math.min(30000, 1000 * 2 ** attempts),
              );
              reconnect.unref();
            } else report('RECONNECT_LIMIT');
          }
        }),
      );
      client.ev.on('messages.upsert', (batch) => {
        if (batch.type !== 'notify') return;
        for (const message of batch.messages)
          enqueue(async () => {
            if (current === generation && snapshot.state === 'connected') await incoming(message);
          });
      });
      client.ev.on('messages.update', (updates) => {
        for (const { key, update } of updates)
          enqueue(async () => {
            if (current !== generation || !key.fromMe || !key.id) return;
            const state = Number(update.status);
            if (state >= 2)
              await onReceipt({
                message_id: key.id,
                status: state >= 4 ? 'lido' : state === 3 ? 'entregue' : 'enviado',
              });
          });
      });
      return status();
    } catch (error) {
      socket = null;
      snapshot.state = 'disconnected';
      report('CONNECT_FAILED');
      throw error;
    }
  }
  async function stop() {
    ++generation;
    clearTimeout(reconnect);
    const previous = socket;
    socket = null;
    if (previous) {
      previous.ev.removeAllListeners('connection.update');
      previous.end(Error('SERVICE_STOPPED'));
    }
    await pending;
    snapshot = { state: 'disconnected', number: null, qr: null, qrExpiresAt: null, error: null };
  }
  return {
    status,
    connect,
    stop,
    async resume() {
      try {
        await fs.access(path.join(directory, 'auth/session.json'));
      } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
      }
      await connect();
    },
    async disconnect() {
      if (socket) await socket.logout();
      await stop();
      if (auth) await auth.clear();
      attempts = 0;
    },
    async request({ endpoint, body }) {
      if (snapshot.state !== 'connected' || !socket)
        throw fail('OFFLINE', 'WhatsApp desconectado.');
      const input = JSON.parse(body);
      const number = mobile(input.mobile);
      if (!allowed().includes(number) || input.sender !== snapshot.number)
        return { status: 403, body: '[]' };
      let content;
      if (endpoint === 'BAILEYS_TEXT') content = { text: input.text };
      else if (endpoint === 'BAILEYS_MEDIA') {
        const file = await media.read(input.file);
        const kind = input.type === 'ptt' ? 'audio' : input.type;
        content = {
          [kind]: file.data,
          mimetype: file.mime,
          caption: input.caption,
          ...(kind === 'audio' ? { ptt: input.type === 'ptt' } : {}),
          ...(kind === 'document' ? { fileName: input.caption || input.file } : {}),
        };
      } else return { status: 400, body: '[]' };
      const result = await socket.sendMessage(number + '@s.whatsapp.net', content);
      return { status: 200, body: JSON.stringify([{ message_id: result.key.id }]) };
    },
  };
}
module.exports = { createClient };
