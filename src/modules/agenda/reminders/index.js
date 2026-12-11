'use strict';
const { Temporal } = require('@js-temporal/polyfill');
const { query, transaction, withLock } = require('../../../platform/database');
const { fail, mobile, isSupervisor } = require('../../../platform/security');
const { id, settings, lockProfessional, authorize } = require('../repository');
const { minuteMs } = require('../clock');
const { enqueueAgendaReminder, reminderEndpoint } = require('../../messaging').delivery;
const policy = require('./policy');
const responses = require('./responses');
const { readPolicy, lockDestination, destinationState, template } = policy;

const transactional = { readCommitted: true };
const latenessMs = 30 * minuteMs;

async function findBooking(conn, bookingId, lock = false) {
  const [booking] = await query(
    conn,
    `SELECT id,professional_id,session_id,context_id,patient_id,created_by,status,revision,start_ms
     FROM app_agenda_bookings WHERE id=?${lock ? ' FOR UPDATE' : ''}`,
    [bookingId],
  );
  if (!booking) throw fail('NOT_FOUND', 'Reserva indisponível.');
  return booking;
}

async function lockScope(conn, bookingId, actor) {
  const snapshot = await findBooking(conn, bookingId);
  let destination = null;
  let operatorId = snapshot.session_id ? null : snapshot.created_by;
  if (snapshot.session_id && snapshot.context_id) {
    const [active] = await query(
      conn,
      'SELECT sessionid,mobile,fkto FROM tab_atendein WHERE sessionid=? FOR UPDATE',
      [snapshot.session_id],
    );
    operatorId = active?.fkto;
    let conversation = active;
    if (!conversation)
      [conversation] = await query(
        conn,
        'SELECT sessionid,mobile FROM tab_encerrain WHERE sessionid=? FOR UPDATE',
        [snapshot.session_id],
      );
    destination = await lockDestination(conn, conversation, snapshot.context_id);
  }
  if (actor && !isSupervisor(actor) && operatorId !== actor.id) throw fail('FORBIDDEN');
  await lockProfessional(conn, snapshot.professional_id);
  const booking = await findBooking(conn, bookingId, true);
  const policy = await readPolicy(conn, true);
  return { booking, destination, policy };
}

async function eligibility(conn, scope, revision, now) {
  const { booking, policy, destination } = scope;
  if (booking.status !== 'scheduled' || Number(booking.revision) !== revision)
    return { code: 'STALE_BOOKING' };
  if (Number(booking.start_ms) <= now) return { code: 'BOOKING_STARTED' };
  const [confirmed] = await query(
    conn,
    'SELECT 1 FROM app_agenda_booking_confirmations WHERE booking_id=? AND booking_revision=?',
    [booking.id, revision],
  );
  if (confirmed) return { code: 'ALREADY_CONFIRMED' };
  if (policy.paused) return { code: 'PILOT_PAUSED' };
  if (!destination || destination.patientId !== booking.patient_id)
    return { code: 'VERIFIED_LINK_REQUIRED' };
  const permission = await destinationState(conn, destination);
  switch (permission.state) {
    case 'opposed':
      return { code: 'OPPOSED' };
    case 'permission_missing':
      return { code: 'PERMISSION_REQUIRED' };
    default:
      return { permissionRevision: permission.revision };
  }
}

async function finish(conn, jobId, state, code = null, providerId = null) {
  await query(
    conn,
    `UPDATE app_outbox SET state=?,error_code=?,provider_id=?,finished_at=UTC_TIMESTAMP(3)
     WHERE id=? AND endpoint=? AND state IN ('pending','sending')`,
    [state, code, providerId, jobId, reminderEndpoint],
  );
  return { state, code };
}

async function prepare(db, { bookingId, revision, now = Date.now(), actor }) {
  id(bookingId);
  if (!Number.isSafeInteger(revision) || revision < 1) throw fail('VALIDATION');
  return transaction(
    db,
    async (conn) => {
      const scope = await lockScope(conn, bookingId, actor);
      const [previous] = await query(
        conn,
        `SELECT o.id,o.state,o.error_code AS code,j.due_ms AS dueMs
       FROM app_agenda_reminder_jobs j JOIN app_outbox o ON o.id=j.outbox_id
       WHERE j.booking_id=? AND j.booking_revision=? AND j.kind='reminder'`,
        [bookingId, revision],
      );
      if (previous) return { ...previous, dueMs: Number(previous.dueMs) };

      const { code: blocked, permissionRevision } = await eligibility(conn, scope, revision, now);
      // An obsolete request never creates an artificial reminder revision.
      if (['STALE_BOOKING', 'BOOKING_STARTED', 'ALREADY_CONFIRMED'].includes(blocked))
        return { id: null, state: 'suppressed', code: blocked };
      if (actor && blocked)
        throw fail('CONFLICT', 'Confira a situação do piloto e a elegibilidade do contato.');
      const dueMs = Number(scope.booking.start_ms) - scope.policy.leadMinutes * minuteMs;
      const { body } = await enqueueAgendaReminder(conn, bookingId, revision);
      const jobId = JSON.parse(body)[0].message_id;
      await query(
        conn,
        `INSERT INTO app_agenda_reminder_jobs (outbox_id,booking_id,booking_revision,policy_revision,permission_revision,due_ms)
       VALUES (?,?,?,?,?,?)`,
        [jobId, bookingId, revision, scope.policy.revision, permissionRevision ?? null, dueMs],
      );
      if (blocked)
        return { id: jobId, dueMs, ...(await finish(conn, jobId, 'suppressed', blocked)) };
      return { id: jobId, dueMs, state: 'pending', code: null };
    },
    transactional,
  );
}

async function dispatchDecision(conn, job, now) {
  const scope = await lockScope(conn, job.booking_id);
  const zone = await settings(conn, true);
  const timeMs = now();
  const decision = await eligibility(conn, scope, Number(job.booking_revision), timeMs);
  if (decision.code) return decision;
  if (decision.permissionRevision !== Number(job.permission_revision))
    return { code: 'PERMISSION_CHANGED' };
  if (scope.policy.revision !== Number(job.policy_revision)) return { code: 'POLICY_CHANGED' };
  if (timeMs < Number(job.due_ms)) return { code: 'NOT_DUE' };
  if (timeMs >= Number(job.due_ms) + latenessMs) return { code: 'MISSED_WINDOW' };
  if (!zone) return { code: 'CLINIC_TIME_ZONE_REQUIRED' };
  const time = Temporal.Instant.fromEpochMilliseconds(timeMs).toZonedDateTimeISO(zone);
  const minute = time.hour * 60 + time.minute;
  if (minute < scope.policy.windowStart || minute >= scope.policy.windowEnd)
    return { code: 'CLINIC_WINDOW_CLOSED' };
  const [contact] = await query(conn, 'SELECT mobile FROM app_patient_contacts WHERE id=?', [
    scope.destination.contactId,
  ]);
  return { mobile: contact.mobile, linkId: scope.destination.linkId };
}

async function simulateDispatch(conn, job, transport, decision, timeoutMs, clinic, now) {
  if (transport.templateApproved !== true)
    return finish(conn, job.id, 'suppressed', 'TEMPLATE_NOT_APPROVED');
  if (transport.channelWindowOpen !== true)
    return finish(conn, job.id, 'suppressed', 'CHANNEL_WINDOW_CLOSED');
  let outcome;
  try {
    outcome = await new Promise((resolve, reject) => {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
        reject(Error('Simulated dispatch timed out'));
      }, timeoutMs);
      Promise.resolve()
        .then(() =>
          transport.send({
            messageId: job.id,
            mobile: decision.mobile,
            template,
            signal: controller.signal,
          }),
        )
        .then(resolve, reject)
        .finally(() => clearTimeout(timer));
    });
  } catch (_) {
    return finish(conn, job.id, 'uncertain', 'TRANSPORT_OUTCOME_UNKNOWN');
  }
  if (
    outcome?.state === 'accepted' &&
    typeof outcome.providerId === 'string' &&
    /^[A-Za-z0-9._:-]{1,512}$/.test(outcome.providerId)
  ) {
    if (clinic)
      await responses.recordTarget(
        conn,
        job.id,
        clinic,
        outcome.providerId,
        decision.linkId,
        now(),
      );
    return finish(conn, job.id, 'accepted', null, outcome.providerId);
  }
  if (outcome?.state === 'rejected') return finish(conn, job.id, 'failed', 'TRANSPORT_REJECTED');
  return finish(conn, job.id, 'uncertain', 'TRANSPORT_OUTCOME_UNKNOWN');
}

async function runSimulator(db, { transport, now = Date.now, timeoutMs = 5000 } = {}) {
  if (
    process.env.LOCAL_TEST_MODE !== 'true' ||
    process.env.ENABLE_PROVIDER_SENDS !== 'false' ||
    transport?.simulated !== true ||
    typeof transport.send !== 'function' ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 5000
  )
    throw fail('FORBIDDEN', 'Use um simulador local com envios externos desativados.');
  const clinic = transport.clinicMobile == null ? null : mobile(transport.clinicMobile);
  return withLock(
    db,
    'lm:agenda-reminder-outbox',
    async () => {
      await query(
        db,
        `UPDATE app_outbox SET state='uncertain',error_code='INTERRUPTED',finished_at=UTC_TIMESTAMP(3)
       WHERE endpoint=? AND state='sending'`,
        [reminderEndpoint],
      );
      const jobs = await query(
        db,
        `SELECT o.id,j.booking_id,j.booking_revision,j.policy_revision,j.permission_revision,j.due_ms
       FROM app_agenda_reminder_jobs j JOIN app_outbox o ON o.id=j.outbox_id
       JOIN app_agenda_bookings b ON b.id=j.booking_id
       WHERE o.endpoint=? AND o.state='pending' AND
        (j.due_ms<=? OR b.status<>'scheduled' OR b.revision<>j.booking_revision)
       ORDER BY j.due_ms,o.id LIMIT 25`,
        [reminderEndpoint, now()],
      );
      for (const job of jobs) {
        // Persist the handoff fence before any external effect. On restart, a durable claim is uncertain.
        const claim = await query(
          db,
          "UPDATE app_outbox SET state='sending',attempted_at=UTC_TIMESTAMP(3) WHERE id=? AND state='pending'",
          [job.id],
        );
        if (claim.affectedRows !== 1) continue;
        await transaction(
          db,
          async (conn) => {
            const decision = await dispatchDecision(conn, job, now);
            if (decision.code === 'NOT_DUE') {
              await query(
                conn,
                "UPDATE app_outbox SET state='pending',attempted_at=NULL WHERE id=? AND state='sending'",
                [job.id],
              );
              return;
            }
            if (decision.code) return finish(conn, job.id, 'suppressed', decision.code);
            // The booking, link/permission and pause remain locked through this bounded simulator call.
            // A deadlock or failed commit after invocation must leave a durable, non-retryable claim.
            return simulateDispatch(conn, job, transport, decision, timeoutMs, clinic, now);
          },
          { ...transactional, retryDeadlocks: false },
        );
      }
    },
    0,
  );
}

function createResponseSimulator(db, { now } = {}) {
  return responses.createResponseSimulator(db, { now, lockScope });
}

function prepareForStaff(db, actor, bookingId, input) {
  authorize(actor);
  return prepare(db, { actor, bookingId, revision: input?.revision });
}

module.exports = {
  prepare,
  prepareForStaff,
  runSimulator,
  createResponseSimulator,
  classifyInboxReference: responses.classifyInboxReference,
  policy,
};
