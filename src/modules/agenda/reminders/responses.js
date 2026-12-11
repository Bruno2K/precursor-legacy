'use strict';
const { createHash, randomUUID } = require('node:crypto');
const { query, transaction } = require('../../../platform/database');
const { fail, mobile } = require('../../../platform/security');
const { destinationState } = require('./policy');

const channel = 'simulated';
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const referenceKey = (clinic, reference) => digest([channel, clinic, reference]);
const validReference = (ref) => typeof ref === 'string' && /^[A-Za-z0-9._:-]{1,512}$/.test(ref);

async function recordTarget(conn, jobId, clinic, reference, linkId, acceptedMs) {
  await query(
    conn,
    'INSERT INTO app_agenda_reminder_targets (outbox_id,reference_key,contact_link_id,accepted_ms) VALUES (?,?,?,?)',
    [jobId, referenceKey(clinic, reference), linkId, acceptedMs],
  );
}

async function confirm(conn, booking, { responseId = null, actorId = null }) {
  // The caller holds the booking row lock. A confirmation never advances the agenda revision.
  const [current] = await query(
    conn,
    'SELECT 1 FROM app_agenda_booking_confirmations WHERE booking_id=? AND booking_revision=?',
    [booking.id, booking.revision],
  );
  if (current) return false;
  await query(
    conn,
    'INSERT INTO app_agenda_booking_confirmations (booking_id,booking_revision,response_id,actor_id) VALUES (?,?,?,?)',
    [booking.id, booking.revision, responseId, actorId],
  );
  return true;
}

async function targetFor(conn, value) {
  const candidates = await query(
    conn,
    `SELECT j.booking_id,j.booking_revision,j.permission_revision,t.contact_link_id,t.accepted_ms
     FROM app_agenda_reminder_targets t
     JOIN app_agenda_reminder_jobs j ON j.outbox_id=t.outbox_id
     JOIN app_outbox o ON o.id=j.outbox_id AND o.state='accepted'
     WHERE t.reference_key=? LIMIT 2`,
    [referenceKey(value.clinic, value.reference)],
  );
  if (candidates.length !== 1)
    return { code: candidates.length ? 'AMBIGUOUS_REFERENCE' : 'REFERENCE_NOT_FOUND' };
  return { target: candidates[0] };
}

// Inbox routing only needs a classification. The simulator remains the sole automatic
// reminder response writer and applies the full booking/authority checks separately.
async function classifyInboxReference(conn, { clinic, reference, sender }) {
  if (!validReference(reference) || !/^\d{8,15}$/.test(clinic)) return 'reply_reference';
  const match = await targetFor(conn, { clinic, reference });
  if (!match.target) return 'reply_reference';
  const [link] = await query(
    conn,
    `SELECT c.mobile FROM app_patient_contact_links l
    JOIN app_patient_contacts c ON c.id=l.contact_id WHERE l.id=? AND l.revoked_at IS NULL`,
    [match.target.contact_link_id],
  );
  return link?.mobile === sender ? 'reminder_reply' : 'reply_reference';
}

async function applyCorrelation(conn, value, now, lockScope) {
  if (!value.authenticated) return { code: 'AUTHENTICITY_REQUIRED' };
  if (value.channel !== channel) return { code: 'CHANNEL_MISMATCH' };
  if (!validReference(value.reference)) return { code: 'REFERENCE_REQUIRED' };
  const match = await targetFor(conn, value);
  if (!match.target) return match;

  const target = match.target;
  const { booking, destination } = await lockScope(conn, target.booking_id);
  // Dispatch holds the same policy lock until it commits acceptance and its reference binding.
  const currentMatch = await targetFor(conn, value);
  if (!currentMatch.target) return currentMatch;
  if (
    !destination ||
    destination.linkId !== target.contact_link_id ||
    destination.patientId !== booking.patient_id
  )
    return { code: 'LINK_CHANGED' };

  const [contact] = await query(conn, 'SELECT mobile FROM app_patient_contacts WHERE id=?', [
    destination.contactId,
  ]);
  if (contact.mobile !== value.sender) return { code: 'SENDER_MISMATCH' };
  const trusted = { booking, revision: Number(target.booking_revision) };
  if (Number(booking.revision) !== trusted.revision || booking.status !== 'scheduled')
    return { ...trusted, code: 'STALE_BOOKING' };
  const currentTime = now();
  if (
    value.occurredMs < Number(target.accepted_ms) ||
    value.occurredMs > currentTime ||
    currentTime >= Number(booking.start_ms)
  )
    return { ...trusted, code: 'RESPONSE_OUT_OF_ORDER' };

  const [shared] = await query(
    conn,
    'SELECT 1 FROM app_patient_contact_links WHERE contact_id=? AND patient_id<>? AND revoked_at IS NULL LIMIT 1',
    [destination.contactId, booking.patient_id],
  );
  if (shared) return { ...trusted, code: 'SHARED_CONTACT' };
  const permission = await destinationState(conn, destination);
  if (permission.state !== 'allowed' || permission.revision !== Number(target.permission_revision))
    return { ...trusted, code: 'CONTACT_NOT_AUTHORIZED' };
  if (value.intent === 'unknown') return { ...trusted, code: 'INTENT_REVIEW' };
  return trusted;
}

function createResponseSimulator(db, { now = Date.now, lockScope }) {
  return async (input) => {
    if (process.env.LOCAL_TEST_MODE !== 'true' || process.env.ENABLE_PROVIDER_SENDS !== 'false')
      throw fail('FORBIDDEN', 'Use o simulador local com envios externos desativados.');
    if (
      typeof input?.channel !== 'string' ||
      input.channel.length > 64 ||
      !validReference(input.eventId) ||
      !Number.isSafeInteger(input.occurredMs) ||
      input.occurredMs < 0 ||
      !['confirm', 'cancel', 'reschedule', 'unknown'].includes(input.intent)
    )
      throw fail('VALIDATION', 'Envelope administrativo inválido.');
    const value = {
      ...input,
      clinic: mobile(input.clinicMobile),
      sender: mobile(input.senderMobile),
      authenticated: input.simulatedAuthenticity === true,
    };
    // An unauthenticated copy cannot consume the key of a verified event.
    const key = digest([value.channel, value.clinic, value.eventId, value.authenticated]);
    return transaction(
      db,
      async (conn) => {
        const read = async () => {
          const [row] = await query(
            conn,
            'SELECT id,disposition,code FROM app_agenda_reminder_responses WHERE event_key=?',
            [key],
          );
          return row && { id: row.id, disposition: row.disposition, code: row.code };
        };
        const seen = await read();
        if (seen) return seen;

        const { booking, revision, code } = await applyCorrelation(conn, value, now, lockScope);
        const id = randomUUID();
        const disposition = code ? 'review_required' : 'action_required';
        await query(
          conn,
          `INSERT INTO app_agenda_reminder_responses (id,event_key,booking_id,booking_revision,intent,disposition,code)
         VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id`,
          [id, key, booking?.id ?? null, revision ?? null, value.intent, disposition, code ?? null],
        );
        const saved = await read();
        if (saved.id !== id || code || value.intent !== 'confirm') return saved;
        const written = await confirm(conn, booking, { responseId: id });
        const final = written ? 'confirmed' : 'already_confirmed';
        await query(conn, 'UPDATE app_agenda_reminder_responses SET disposition=? WHERE id=?', [
          final,
          id,
        ]);
        return { ...saved, disposition: final };
      },
      { readCommitted: true },
    );
  };
}

module.exports = { createResponseSimulator, recordTarget, confirm, classifyInboxReference };
