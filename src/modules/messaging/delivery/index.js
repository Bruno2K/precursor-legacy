'use strict';
const { assertIntakeChannel, channelScope } = require('../journeys/repository');
const { observeIntake, observeMessage } = require('../response-observation');
const crypto = require('crypto');
const { query, transaction, withLock } = require('../../../platform/database');
const { fail, equal, mobile } = require('../../../platform/security');
function normalizeBatch(body, kind, account, { trustedMedia = false } = {}) {
  if (!Array.isArray(body) || !body.length || body.length > 100)
    throw fail('VALIDATION', 'Lote inválido');
  return body.map((item) => {
    if (
      !item ||
      typeof item.message_id !== 'string' ||
      !item.message_id ||
      item.message_id.length > 512
    )
      throw fail('VALIDATION', 'message_id obrigatório');
    if (kind === 'ack') {
      const status = { lido: 3, entregue: 2, enviado: 1, falha: 0, erro: 0 }[
        String(item.status).toLowerCase()
      ];
      if (status === undefined) throw fail('VALIDATION', 'ACK inválido');
      return { kind, account, providerId: item.message_id, status };
    }
    const payload = item.payload;
    if (!payload || typeof payload !== 'object') throw fail('VALIDATION');
    const type = {
      text: 'chat',
      message: 'chat',
      chat: 'chat',
      image: 'image',
      audio: 'audio',
      ptt: 'ptt',
      video: 'video',
      document: 'document',
      vcard: 'vcard',
      location: 'location',
    }[payload.type];
    if (!type) throw fail('VALIDATION', 'Tipo de mensagem não suportado');
    const content = payload.body;
    if (type === 'chat' && (typeof content !== 'string' || Buffer.byteLength(content) > 60000))
      throw fail('VALIDATION');
    if (type !== 'chat' && (!content || typeof content !== 'object')) throw fail('VALIDATION');
    if (
      type !== 'chat' &&
      content.file &&
      !/^https:\/\//i.test(content.file) &&
      !(trustedMedia && /^\/api\/channel-media\/[a-f0-9-]{36}\.[a-z0-9]+$/.test(content.file))
    )
      throw fail('VALIDATION', 'Mídia deve usar HTTPS');
    if (JSON.stringify(item).length > 1000000) throw fail('VALIDATION', 'Mensagem muito grande');
    return {
      kind,
      account,
      providerId: item.message_id,
      mobile: mobile(item.phone),
      name: String(item.username || '').slice(0, 100),
      type,
      body: content,
      date: item.date || null,
      ...((item.reply_to != null || payload.reply_to != null) && {
        replyTo:
          [item.reply_to, payload.reply_to].find(
            (reference) =>
              typeof reference === 'string' && /^[A-Za-z0-9._:-]{1,512}$/.test(reference),
          ) || true,
      }),
    };
  });
}
function webhookAuth(req, res, next) {
  const secret = process.env.WEBHOOK_SIGNING_SECRET,
    token = process.env.WEBHOOK_TOKEN;
  const signature = String(req.headers['x-hub-signature-256'] || '');
  const bearer = String(req.headers.authorization || '').replace(/^Bearer /, '');
  const signed =
    secret &&
    Buffer.isBuffer(req.rawBody) &&
    equal(
      signature,
      'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex'),
    );
  const authenticated = token && equal(bearer || req.headers['x-webhook-token'] || '', token);
  if (!signed && !authenticated) return res.status(401).json({ error: 'WEBHOOK_UNAUTHORIZED' });
  next();
}
async function receiveBatch(db, body, kind, account, options) {
  const items = normalizeBatch(body, kind, account, options);
  await transaction(db, async (conn) => {
    for (const item of items) {
      const eventKey = crypto
        .createHash('sha256')
        .update(
          JSON.stringify([
            kind,
            account,
            item.providerId,
            kind === 'ack' ? item.status : 'message',
          ]),
        )
        .digest('hex');
      await query(
        conn,
        'INSERT IGNORE INTO app_inbox (id,event_key,kind,payload) VALUES (?,?,?,?)',
        [crypto.randomUUID(), eventKey, kind, JSON.stringify(item)],
      );
    }
  });
}
async function applyInbox(db) {
  return withLock(
    db,
    'lm:inbox',
    async () => {
      const pending = await query(
        db,
        "SELECT id FROM app_inbox WHERE state='pending' ORDER BY arrival_seq LIMIT 100",
      );
      for (const entry of pending) {
        await transaction(db, async (conn) => {
          const [row] = await query(
            conn,
            "SELECT * FROM app_inbox WHERE id=? AND state='pending' FOR UPDATE",
            [entry.id],
          );
          if (!row) return;
          const item = JSON.parse(row.payload);
          if (item.kind === 'ack') {
            await query(
              conn,
              'INSERT INTO app_receipts (account,provider_id,ack) VALUES (?,?,?) ON DUPLICATE KEY UPDATE ack=GREATEST(ack,VALUES(ack))',
              [item.account, item.providerId, item.status],
            );
            await query(
              conn,
              'UPDATE tab_logs SET ack=GREATEST(ack,?) WHERE serialized COLLATE utf8mb4_bin=?',
              [item.status, item.providerId],
            );
          } else {
            const body = item.body;
            const fields = {
              id: row.id,
              serialized: item.providerId,
              host: 'LON',
              uid: item.account,
              contact_uid: item.mobile,
              contact_name: item.name,
              contact_type: 'User',
              message_dtm: item.date ? String(item.date) : '',
              message_uid: item.providerId,
              message_dir: 'i',
              message_type: item.type,
              status: 0,
            };
            if (item.type === 'chat') fields.body_text = body;
            else
              Object.assign(fields, {
                body_caption: String(body.caption || ''),
                body_mimetype: String(body.mime_type || ''),
                body_url: String(body.file || ''),
                body_contact: body.contact ? JSON.stringify(body.contact) : '',
                body_vcard: String(body.vcard || ''),
                body_name: String(body.name || ''),
                body_lat: String(body.lat || ''),
                body_lng: String(body.lng || ''),
              });
            await query(conn, 'INSERT IGNORE INTO tab_waboxappin SET ?', [fields]);
          }
          await query(
            conn,
            "UPDATE app_inbox SET state='applied',processed_at=UTC_TIMESTAMP() WHERE id=?",
            [row.id],
          );
        });
      }
    },
    0,
  );
}
async function processIncoming(db, notify, { journey } = {}) {
  const availability = require('../availability').createAvailability({ enqueue });
  const baileys = process.env.MESSAGING_PROVIDER === 'baileys';
  const channelState = require('../../../integrations/channel-state');
  const identity = channelState.currentAccount();
  return withLock(
    db,
    'lm:sentinel',
    async () => {
      if (baileys && !identity) {
        if (journey && (await journey.expire(db))) await notify({ queueChanged: true });
        return;
      }
      const legacyProvider = " (uid IS NULL OR uid NOT LIKE 'baileys:%')";
      const providerFilter = baileys
        ? ' AND uid=?'
        : journey
          ? ' AND (BINARY uid=BINARY ? OR (' +
            legacyProvider +
            ' AND NOT EXISTS (SELECT 1 FROM app_inbox i WHERE i.id=tab_waboxappin.id)))'
          : ' AND' + legacyProvider;
      // A phone is unique in the legacy queue. Hold a different account's event until the old
      // conversation leaves that queue, while allowing unrelated contacts to continue.
      const journeyFilter = journey
        ? ` AND NOT EXISTS (
        SELECT 1 FROM tab_atendein a JOIN app_journey_sessions j ON j.queue_id=a.sessionBotCcs
        WHERE a.mobile=tab_waboxappin.contact_uid AND j.scope<>?
      ) AND NOT EXISTS (
        SELECT 1 FROM tab_filain q JOIN app_journey_sessions j ON j.queue_id=q.sessionBotCcs
        WHERE q.mobile=tab_waboxappin.contact_uid AND j.scope<>?
      ) ORDER BY dtin,(SELECT arrival_seq FROM app_inbox i WHERE i.id=tab_waboxappin.id),id LIMIT 100`
        : ' ORDER BY dtin,id LIMIT 100';
      const rows = await query(
        db,
        "SELECT id FROM tab_waboxappin WHERE status=0 AND message_dir='i' AND contact_type='User'" +
          providerFilter +
          journeyFilter,
        [
          ...(baileys || journey ? [identity] : []),
          ...(journey ? [channelScope(identity), channelScope(identity)] : []),
        ],
      );
      const config = rows.length
        ? await availability.read(db).catch((error) => {
            console.error(
              JSON.stringify({ event: 'availability_unavailable', code: error.code || 'ERROR' }),
            );
            return null;
          })
        : null;
      for (const entry of rows) {
        const result = await transaction(db, async (conn) => {
          const [msg] = await query(
            conn,
            'SELECT *, UNIX_TIMESTAMP(dtin)*1000 AS entered_ms FROM tab_waboxappin WHERE id=? AND status=0 FOR UPDATE',
            [entry.id],
          );
          if (!msg) return null;
          const number = mobile(msg.contact_uid);
          const suppressed = (process.env.CCS_BLACKLIST || '')
            .split(',')
            .map((v) => v.trim())
            .includes(number);
          if (suppressed) {
            await query(conn, 'UPDATE tab_waboxappin SET status=2 WHERE id=?', [msg.id]);
            return null;
          }
          const [active] = await query(
            conn,
            'SELECT * FROM tab_atendein WHERE mobile=? FOR UPDATE',
            [number],
          );
          if (
            active &&
            (baileys
              ? active.origem !== identity
              : String(active.origem || '').startsWith('baileys:'))
          )
            throw fail(
              'CONFLICT',
              'Encerre o atendimento do outro canal antes de trocar o provedor.',
            );
          if (journey && active) await assertIntakeChannel(conn, active.sessionBotCcs, identity);
          let sessionid = active && active.sessionid,
            created = false;
          if (!active) {
            const [queued] = await query(
              conn,
              'SELECT * FROM tab_filain WHERE mobile=? FOR UPDATE',
              [number],
            );
            if (
              queued &&
              (baileys
                ? queued.origem !== identity
                : String(queued.origem || '').startsWith('baileys:'))
            )
              throw fail('CONFLICT', 'Resolva a fila do outro canal antes de trocar o provedor.');
            if (!queued) {
              sessionid = crypto.randomUUID();
              await query(
                conn,
                baileys
                  ? 'INSERT INTO tab_filain (mobile,name,sessionBotCcs,protocolo,origem) VALUES (?,?,?,?,?)'
                  : 'INSERT INTO tab_filain (mobile,name,sessionBotCcs,protocolo) VALUES (?,?,?,?)',
                [
                  number,
                  String(msg.contact_name || '').slice(0, 100),
                  sessionid,
                  crypto.randomUUID(),
                  ...(baileys ? [identity] : []),
                ],
              );
              await observeIntake(conn, sessionid, msg.entered_ms, config);
              created = true;
            } else {
              sessionid = queued.sessionBotCcs;
              if (journey) await assertIntakeChannel(conn, sessionid, identity);
              if (!sessionid || sessionid === '1') {
                sessionid = crypto.randomUUID();
                await query(conn, 'UPDATE tab_filain SET sessionBotCcs=? WHERE mobile=?', [
                  sessionid,
                  number,
                ]);
              }
            }
          }
          if (!sessionid || sessionid === '1')
            throw fail('CONFLICT', 'Sessão de fila inválida; revisão necessária');
          await query(
            conn,
            `INSERT IGNORE INTO tab_logs (id,sessionid,fromid,fromname,toid,toname,msgdir,msgtype,msgtext,msgurl,msgcaption,serialized,infraMobile,ack)
          VALUES (?,?,?,?,?,?,'i',?,?,?,?,?,?,0)`,
            [
              msg.id,
              sessionid,
              number,
              String(msg.contact_name || ''),
              active ? active.fkto : 'queue',
              active ? active.fkname : 'Fila',
              msg.message_type,
              msg.body_text || '',
              msg.body_url || '',
              msg.body_caption || '',
              msg.serialized || '',
              channelState.currentNumber(),
            ],
          );
          const guidance =
            journey && (await journey.respond(conn, { msg, active, sessionid, created, number }));
          const absence = guidance?.handled
            ? null
            : await availability.respond(conn, config, {
                sessionid,
                mobile: number,
                name: msg.contact_name,
              });
          if (absence?.newReply)
            await observeMessage(conn, sessionid, absence.id, 'automatic', !active);
          await query(conn, 'UPDATE tab_waboxappin SET status=1 WHERE id=?', [msg.id]);
          return {
            absence,
            ...(guidance && { guidance }),
            active,
            created,
            id: msg.id,
            sessionid,
            contact_uid: number,
            name: msg.contact_name,
            message_type: msg.message_type,
            body_text: msg.body_text,
            body_caption: msg.body_caption,
            body_url: msg.body_url,
            serialized: msg.serialized,
          };
        });
        if (result) await notify(result);
      }
      if (journey && (await journey.expire(db))) await notify({ queueChanged: true });
    },
    0,
  );
}
async function enqueue(db, options, clientId) {
  const endpoint = ['BAILEYS_TEXT', 'BAILEYS_MEDIA'].includes(options.endpoint)
    ? options.endpoint
    : ['OTIMA_TEMPLATE_URL', 'OTIMA_TEXT_URL', 'OTIMA_MEDIA_URL'].find(
        (key) => process.env[key] && process.env[key] === options.url,
      );
  if (!endpoint) throw fail('VALIDATION', 'Provedor não configurado');
  return enqueuePayload(db, endpoint, options.body, clientId);
}
async function enqueuePayload(db, endpoint, payload, clientId) {
  const id = crypto.randomUUID();
  const key = clientId ? String(clientId) : id;
  if (key.length > 100) throw fail('VALIDATION');
  // No token/Authorization header is persisted.
  const body = typeof payload === 'string' ? JSON.parse(payload) : payload;
  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify([endpoint, body]))
    .digest('hex');
  await query(
    db,
    'INSERT INTO app_outbox (id,client_key,endpoint,payload,payload_hash) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id',
    [id, key, endpoint, JSON.stringify(body), hash],
  );
  const [row] = await query(db, 'SELECT id,payload_hash FROM app_outbox WHERE client_key=?', [key]);
  if (row.payload_hash !== hash) throw fail('CONFLICT', 'Identificador de mensagem já utilizado');
  return { status: 200, queued: true, body: JSON.stringify([{ message_id: row.id }]) };
}
async function enqueueJourneyReply(conn, { key, text, mode }) {
  const state =
    mode === 'simulated' &&
    process.env.LOCAL_TEST_MODE === 'true' &&
    process.env.ENABLE_PROVIDER_SENDS === 'false'
      ? 'simulated'
      : 'blocked';
  const result = await enqueuePayload(conn, 'INBOX_JOURNEY', { text }, key);
  const id = JSON.parse(result.body)[0].message_id;
  await query(
    conn,
    "UPDATE app_outbox SET state=?,finished_at=UTC_TIMESTAMP(3) WHERE id=? AND state='pending'",
    [state, id],
  );
  return state;
}
const reminderEndpoint = 'AGENDA_REMINDER';
function enqueueAgendaReminder(db, bookingId, revision) {
  return enqueuePayload(
    db,
    reminderEndpoint,
    { bookingId, revision },
    'agenda:' + bookingId + ':' + revision + ':reminder',
  );
}
async function deliverOutbox(
  db,
  send,
  {
    provider = process.env.MESSAGING_PROVIDER || 'otima',
    receiptAccount = process.env.PROVIDER_ACCOUNT || 'larmaria',
  } = {},
) {
  if (process.env.ENABLE_PROVIDER_SENDS !== 'true') return;
  return withLock(
    db,
    'lm:outbox',
    async () => {
      // A crashed request may have reached the provider. Never blindly resend it.
      const fence =
        provider === 'baileys'
          ? " AND endpoint IN ('BAILEYS_TEXT','BAILEYS_MEDIA')"
          : " AND endpoint IN ('OTIMA_TEMPLATE_URL','OTIMA_TEXT_URL','OTIMA_MEDIA_URL')";
      await query(
        db,
        "UPDATE app_outbox SET state='uncertain',error_code='INTERRUPTED' WHERE state='sending'" +
          fence,
      );
      const jobs = await query(
        db,
        "SELECT * FROM app_outbox WHERE state='pending'" +
          fence +
          ' ORDER BY created_at,id LIMIT 25',
      );
      for (const job of jobs) {
        await query(
          db,
          "UPDATE app_outbox SET state='sending',attempted_at=UTC_TIMESTAMP() WHERE id=? AND state='pending'",
          [job.id],
        );
        try {
          const response = await send({
            endpoint: job.endpoint,
            url: process.env[job.endpoint],
            method: 'POST',
            headers: { Authorization: process.env.OTIMA_TOKEN, 'Content-Type': 'application/json' },
            body: job.payload,
            timeout: 15000,
          });
          let data;
          try {
            data = JSON.parse(response.body);
          } catch (_) {
            data = null;
          }
          const providerId = Array.isArray(data) && data[0] && data[0].message_id;
          if (response.status >= 200 && response.status < 300 && providerId) {
            await transaction(db, async (conn) => {
              await query(
                conn,
                "UPDATE app_outbox SET state='accepted',provider_id=?,finished_at=UTC_TIMESTAMP(3) WHERE id=?",
                [providerId, job.id],
              );
              await query(conn, 'UPDATE tab_logs SET serialized=? WHERE serialized=?', [
                providerId,
                job.id,
              ]);
            });
          } else
            await query(
              db,
              'UPDATE app_outbox SET state=?,error_code=?,finished_at=UTC_TIMESTAMP() WHERE id=?',
              [
                response.status >= 400 && response.status < 500 ? 'failed' : 'uncertain',
                'HTTP_' + response.status,
                job.id,
              ],
            );
        } catch (err) {
          await query(db, "UPDATE app_outbox SET state='uncertain',error_code=? WHERE id=?", [
            String(err.code || 'NETWORK_ERROR').slice(0, 60),
            job.id,
          ]);
        }
      }
      // Reconcile logs inserted after provider acceptance and receipts that arrived first.
      await query(
        db,
        "UPDATE tab_logs l JOIN app_outbox o ON l.serialized=o.id SET l.serialized=o.provider_id WHERE o.state='accepted' AND o.provider_id IS NOT NULL AND o.endpoint NOT IN (?, 'INBOX_JOURNEY')",
        [reminderEndpoint],
      );
      await query(
        db,
        'UPDATE tab_logs l JOIN app_receipts r ON r.provider_id=l.serialized COLLATE utf8mb4_bin AND r.account=? SET l.ack=GREATEST(l.ack,r.ack)',
        [receiptAccount],
      );
    },
    0,
  );
}
// Order live delivery against commits which change the conversation's owner.
function withConversationOwner(db, sessionId, deliver) {
  return transaction(db, async (conn) => {
    const [row] = await query(conn, 'SELECT fkto FROM tab_atendein WHERE sessionid=? FOR UPDATE', [
      sessionId,
    ]);
    if (row?.fkto) await deliver(row.fkto, conn);
  });
}
module.exports = {
  normalizeBatch,
  webhookAuth,
  receiveBatch,
  applyInbox,
  processIncoming,
  withConversationOwner,
  enqueue,
  enqueueAgendaReminder,
  enqueueJourneyReply,
  reminderEndpoint,
  deliverOutbox,
};
