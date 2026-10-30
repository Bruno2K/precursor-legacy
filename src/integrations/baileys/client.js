'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { createAuthState } = require('./auth-state');
const { createEventStore } = require('./event-store');
const { downloadMedia } = require('./media-download');
const { createRetryStore } = require('./retry-store');
const { validateMediaType } = require('./media-store');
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
  let socket, auth, reconnect, replayTimer;
  const events = createEventStore(path.join(directory, 'events'));
  const retries = createRetryStore(path.join(directory, 'messages'));
  let library;
  let closing = false;
  let generation = 0,
    attempts = 0;
  let pending = Promise.resolve(),
    commands = Promise.resolve();
  const sends = new Set();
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
  function command(operation) {
    const result = commands.then(operation);
    commands = result.catch(() => {});
    return result;
  }
  function enqueue(operation) {
    pending = pending.then(operation).catch(() => report('EVENT_FAILED'));
  }
  function detach(client) {
    if (!client) return;
    for (const event of ['connection.update', 'creds.update', 'messages.upsert', 'messages.update'])
      client.ev.removeAllListeners(event);
  }
  function retire() {
    ++generation;
    clearTimeout(reconnect);
    clearTimeout(replayTimer);
    const previous = socket;
    socket = null;
    detach(previous);
    return previous;
  }
  async function replay() {
    clearTimeout(replayTimer);
    if (snapshot.state !== 'connected') return;
    try {
      await events.replay(snapshot.number, async (kind, event) => {
        if (kind === 'message') await onMessage(event);
        else await onReceipt(event);
      });
      if (snapshot.error === 'EVENT_DELIVERY_FAILED') snapshot.error = null;
    } catch {
      report('EVENT_DELIVERY_FAILED');
    }
    if (!closing && snapshot.state === 'connected') {
      replayTimer = setTimeout(() => enqueue(replay), 5000);
      replayTimer.unref();
    }
  }
  async function deliver(kind, event) {
    await events.put({ number: snapshot.number, kind, event });
    await replay();
  }
  async function incoming(message, client, sdk, current) {
    if (message.key?.fromMe || !message.key?.id || !message.message) return;
    const remote = message.key.remoteJid;
    if (!remote || !/@(?:s\.whatsapp\.net|lid)$/.test(remote)) return;
    let jid = remote;
    if (remote.endsWith('@lid')) {
      jid = message.key.remoteJidAlt;
      if (!jid?.endsWith('@s.whatsapp.net'))
        jid = await client.signalRepository?.lidMapping?.getPNForLID(remote);
    }
    if (!jid?.endsWith('@s.whatsapp.net')) return report('PHONE_MAPPING_UNAVAILABLE');
    const number = mobile(jid.split('@')[0].split(':')[0]);
    if (!allowed().includes(number) || current !== generation) return;
    const content = sdk.normalizeMessageContent(message.message);
    const text = content?.conversation || content?.extendedTextMessage?.text;
    let payload;
    if (typeof text === 'string') payload = { type: 'text', body: text };
    else {
      const kind = ['image', 'audio', 'video', 'document'].find(
        (type) => content?.[type + 'Message'],
      );
      if (!kind) return;
      const item = content[kind + 'Message'];
      const data = await downloadMedia(item, kind, sdk);
      const id = await media.write(data, item.mimetype);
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
    await deliver('message', {
      message_id: message.key.id,
      phone: number,
      username: message.pushName || '',
      payload,
    });
  }
  async function open(manual = false) {
    await pending;
    if (env.LOCAL_TEST_MODE === 'true')
      throw fail('VALIDATION', 'A conexão real está desativada no simulador local.');
    // A QR must never be issued before the dedicated account and test contacts are configured.
    mobile(env.CCS_MOBILE);
    if (!/^\d{8,15}(,\d{8,15})*$/.test(env.BAILEYS_ALLOWED_NUMBERS || ''))
      throw fail('VALIDATION', 'Configure os contatos de teste autorizados.');
    if (socket) return status();
    clearTimeout(reconnect);
    if (manual) attempts = 0;
    const current = ++generation;
    snapshot = { state: 'connecting', number: null, qr: null, qrExpiresAt: null, error: null };
    try {
      const sdk = await loadLibrary();
      const session = await createAuthState(path.join(directory, 'auth'), sdk);
      auth = session;
      library = sdk;
      const client = sdk.default({
        auth: session.state,
        logger: require('pino')({ level: 'silent' }),
        browser: sdk.Browsers.ubuntu('Precursor'),
        markOnlineOnConnect: false,
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        getMessage: (key) => retries.get(env.CCS_MOBILE, key.id, sdk),
      });
      socket = client;
      client.ev.on('creds.update', () => {
        // Capture credentials immediately, including events just before stop/close.
        session.save().catch(() => {
          if (current !== generation) return;
          report('AUTH_PERSISTENCE_FAILED');
          retire();
          snapshot.state = 'disconnected';
          snapshot.qr = null;
          client.end(Error('AUTH_PERSISTENCE_FAILED'));
        });
      });
      client.ev.on('connection.update', (update) =>
        enqueue(async () => {
          if (current !== generation) return;
          if (update.qr) {
            const image = await qrImage(update.qr);
            if (closing || current !== generation) return;
            snapshot.qr = image;
            snapshot.qrExpiresAt = Date.now() + 45000;
            snapshot.state = 'qr';
          }
          if (update.connection === 'open') {
            const number = mobile(
              String(client.user?.id || '')
                .split('@')[0]
                .split(':')[0],
            );
            if (number !== env.CCS_MOBILE) {
              retire();
              snapshot = {
                state: 'wrong_number',
                number,
                qr: null,
                qrExpiresAt: null,
                error: 'NUMBER_MISMATCH',
              };
              await client.logout().catch(() => report('UNLINK_FAILED'));
              client.end(Error('NUMBER_MISMATCH'));
              await session.clear();
              if (auth === session) auth = null;
              return;
            }
            await session.save();
            if (current !== generation) return;
            attempts = 0;
            snapshot = { state: 'connected', number, qr: null, qrExpiresAt: null, error: null };
            await replay();
          }
          if (update.connection === 'close') {
            const code = update.lastDisconnect?.error?.output?.statusCode;
            retire();
            client.end(Error('CONNECTION_CLOSED'));
            snapshot = { ...snapshot, state: 'disconnected', qr: null, qrExpiresAt: null };
            if (code === sdk.DisconnectReason.loggedOut) {
              await session.clear();
              if (auth === session) auth = null;
              report('LOGGED_OUT');
            } else if (code === sdk.DisconnectReason.connectionReplaced)
              report('CONNECTION_REPLACED');
            else if (attempts++ < 8) {
              await session.save();
              snapshot.state = 'reconnecting';
              const ticket = generation;
              reconnect = setTimeout(
                () => {
                  if (ticket === generation)
                    command(() => (ticket === generation ? open() : undefined)).catch(() =>
                      report('CONNECT_FAILED'),
                    );
                },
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
            if (current === generation && snapshot.state === 'connected')
              await incoming(message, client, sdk, current);
          });
      });
      client.ev.on('messages.update', (updates) => {
        for (const { key, update } of updates)
          enqueue(async () => {
            if (current !== generation || snapshot.state !== 'connected' || !key.fromMe || !key.id)
              return;
            const state = Number(update.status);
            if (state >= 2)
              await deliver('ack', {
                message_id: key.id,
                status: state >= 4 ? 'lido' : state === 3 ? 'entregue' : 'enviado',
              });
          });
      });
      return status();
    } catch (error) {
      const previous = retire();
      previous?.end(Error('CONNECT_FAILED'));
      snapshot.state = 'disconnected';
      report('CONNECT_FAILED');
      throw error;
    }
  }
  async function close(unlink = false) {
    closing = true;
    clearTimeout(reconnect);
    clearTimeout(replayTimer);
    const previous = socket;
    detach(previous);
    // Drain callbacks and in-flight sends before database shutdown or credential deletion.
    await pending;
    await Promise.allSettled([...sends]);
    retire();
    snapshot = { state: 'disconnected', number: null, qr: null, qrExpiresAt: null, error: null };
    try {
      if (unlink && previous) await previous.logout();
      if (auth) {
        if (unlink) {
          await auth.clear();
          auth = null;
        } else await auth.save();
      }
    } catch (error) {
      report(unlink ? 'UNLINK_FAILED' : 'AUTH_PERSISTENCE_FAILED');
      throw error;
    } finally {
      previous?.end(Error('SERVICE_STOPPED'));
      attempts = 0;
      closing = false;
    }
  }
  async function send({ endpoint, body }) {
    if (env.ENABLE_PROVIDER_SENDS !== 'true') return { status: 403, body: '[]' };
    const client = socket,
      current = generation;
    if (closing || snapshot.state !== 'connected' || !client)
      throw fail('OFFLINE', 'WhatsApp desconectado.');
    const input = JSON.parse(body);
    const number = mobile(input.mobile);
    if (
      !allowed().includes(number) ||
      input.sender !== snapshot.number ||
      input.sender !== env.CCS_MOBILE
    )
      return { status: 403, body: '[]' };
    let content;
    if (endpoint === 'BAILEYS_TEXT') {
      if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 4096)
        return { status: 400, body: '[]' };
      content = { text: input.text };
    } else if (endpoint === 'BAILEYS_MEDIA') {
      if (!['image', 'audio', 'ptt', 'video', 'document'].includes(input.type))
        return { status: 400, body: '[]' };
      const file = await media.read(input.file);
      const kind = input.type === 'ptt' ? 'audio' : input.type;
      try {
        validateMediaType(input.type, file.mime);
      } catch {
        return { status: 400, body: '[]' };
      }
      content = {
        [kind]: file.data,
        mimetype: file.mime,
        ...(kind === 'audio' ? { ptt: input.type === 'ptt' } : { caption: input.caption || '' }),
        ...(kind === 'document' ? { fileName: input.file } : {}),
      };
    } else return { status: 400, body: '[]' };
    if (closing || current !== generation || socket !== client || snapshot.state !== 'connected')
      throw fail('OFFLINE', 'WhatsApp desconectado.');
    if (env.ENABLE_PROVIDER_SENDS !== 'true') return { status: 403, body: '[]' };
    let timeout;
    try {
      const result = await Promise.race([
        client.sendMessage(number + '@s.whatsapp.net', content),
        new Promise((_, reject) => {
          timeout = setTimeout(
            () => reject(fail('SEND_TIMEOUT', 'Resultado de envio incerto.')),
            15000,
          );
        }),
      ]);
      await retries.put(input.sender, result, library);
      return { status: 200, body: JSON.stringify([{ message_id: result.key.id }]) };
    } finally {
      clearTimeout(timeout);
    }
  }
  return {
    status,
    connect: () => command(() => open(true)),
    stop: () => command(() => close()),
    disconnect: () => command(() => close(true)),
    resume: () =>
      command(async () => {
        try {
          await fs.access(path.join(directory, 'auth/session.json'));
        } catch (error) {
          if (error.code === 'ENOENT') return;
          throw error;
        }
        await open();
      }),
    request(options) {
      const operation = send(options);
      sends.add(operation);
      operation.then(
        () => sends.delete(operation),
        () => sends.delete(operation),
      );
      return operation;
    },
  };
}
module.exports = { createClient };
