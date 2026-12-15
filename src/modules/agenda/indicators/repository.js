'use strict';
const { professionalName } = require('../repository');
const { query } = require('../../../platform/database');
const { isSupervisor } = require('../../../platform/security');
const { visibleSession } = require('../recovery/scope');

// Outbox completion and migration journal fields are explicitly written in UTC.
const utcMillis = (expression) =>
  `(TIMESTAMPDIFF(MICROSECOND,'1970-01-01',${expression}) DIV 1000)`;

function scoped(actor, session, creator) {
  const supervisor = isSupervisor(actor);
  const args = [actor.id, supervisor, supervisor];
  const sql = visibleSession(session);
  if (!creator) return { sql, args };
  return {
    sql: `(${sql} OR (${session} IS NULL AND (${creator}=? OR ?)))`,
    args: [...args, actor.id, supervisor],
  };
}

function filters(values) {
  const clauses = Object.entries(values).filter(([, value]) => value);
  return {
    sql: clauses.map(([column]) => ` AND ${column}=?`).join(''),
    args: clauses.map(([, value]) => value),
  };
}

const millis = (expression) => `(FLOOR(UNIX_TIMESTAMP(${expression})*1000))`;
const owner = 'COALESCE(a.fkto,h.fkto)';
function owners(session) {
  return `LEFT JOIN tab_atendein a ON a.sessionid=${session}
          LEFT JOIN tab_encerrain h ON h.sessionid=${session}
          LEFT JOIN tab_usuarios u ON u.id=${owner}`;
}
const names = `JOIN app_agenda_services s ON s.id=b.service_id
               JOIN app_agenda_professionals p ON p.id=b.professional_id`;

function responseRows(conn, actor, period, selection, { current = false } = {}) {
  const scope = scoped(actor, 'i.session_id');
  const filter = filters({ [owner]: selection.ownerId });
  const coverage = isSupervisor(actor) ? `(${scope.sql} OR i.session_id IS NULL)` : scope.sql;
  return query(
    conn,
    `
    SELECT i.queue_id AS id,i.session_id AS sessionId,i.entered_ms AS at,i.work_calendar AS calendar,
           u.nome AS ownerName,
           (SELECT MIN(${utcMillis('o.finished_at')}) FROM app_response_messages m
            JOIN app_outbox o ON o.id=m.outbox_id
            WHERE m.queue_id=i.queue_id AND m.origin='human' AND o.state='accepted'
              AND ${utcMillis('o.finished_at')}<? AND ${utcMillis('o.finished_at')}>=i.entered_ms) AS humanMs,
           (SELECT COUNT(*) FROM app_response_messages m JOIN app_outbox o ON o.id=m.outbox_id
            WHERE m.queue_id=i.queue_id AND m.origin='automatic' AND o.state='accepted'
              AND ${utcMillis('o.finished_at')}<? AND ${utcMillis('o.finished_at')}>=i.entered_ms) AS automatic,
           (a.sessionid IS NOT NULL OR EXISTS (
             SELECT 1 FROM tab_filain q WHERE q.sessionBotCcs=i.queue_id
           )) AS actionable
    FROM app_response_intakes i ${owners('i.session_id')}
    WHERE i.entered_ms>=? AND i.entered_ms<? AND ${coverage}${filter.sql}`,
    [
      current ? period.now : period.cutoffMs,
      period.cutoffMs,
      period.startMs,
      period.cutoffMs,
      ...scope.args,
      ...filter.args,
    ],
  );
}

function requestRows(conn, actor, period, selection) {
  const scope = scoped(actor, 'r.session_id');
  const filter = filters({ [owner]: selection.ownerId });
  return query(
    conn,
    `
    SELECT r.id,r.session_id AS sessionId,${millis('r.created_at')} AS at,r.intent,r.state,
           IF(r.updated_at<?,r.outcome,NULL) AS outcomeAtCutoff,u.nome AS ownerName,
           EXISTS (SELECT 1 FROM app_agenda_bookings b WHERE b.request_id=r.id
                    AND b.created_at>=r.created_at AND b.created_at<=r.created_at+INTERVAL 7 DAY) AS converted,
           EXISTS (SELECT 1 FROM app_agenda_bookings b WHERE b.request_id=r.id
                    AND b.status<>'cancelled') AS activeBooking
    FROM app_attendance_requests r ${owners('r.session_id')}
    WHERE r.intent IN ('first_appointment','follow_up','reschedule')
      AND r.created_at>=? AND r.created_at<? AND ${scope.sql}${filter.sql}`,
    [period.cutoff, period.start, period.cutoff, ...scope.args, ...filter.args],
  );
}

// The first revision after cutoff carries the exact previous state and slot.
function bookingRows(conn, actor, period, selection) {
  const scope = scoped(actor, 'b.session_id', 'b.created_by');
  const filter = filters({
    [owner]: selection.ownerId,
    'b.professional_id': selection.professionalId,
    'b.service_id': selection.serviceId,
  });
  return query(
    conn,
    `
    WITH candidates AS (
      SELECT id FROM app_agenda_bookings WHERE start_ms>=? AND start_ms<?
      UNION
      SELECT booking_id FROM app_agenda_booking_events
      WHERE created_at>=? AND previous_start_ms>=? AND previous_start_ms<?
    ), slots AS (
      SELECT b.id,b.session_id AS sessionId,b.status AS currentStatus,b.start_ms AS currentStart,
             b.end_ms AS currentEnd, b.revision AS currentRevision, b.professional_id AS professionalId,b.service_id AS serviceId,
             ${millis('b.created_at')} AS createdMs,
             (b.session_id IS NULL OR contact.mobile=CAST(COALESCE(a.mobile,h.mobile) AS CHAR CHARACTER SET ascii) COLLATE ascii_bin) AS confirmationIdentity,
             ${millis('ctx.retired_at')} AS contextRetiredMs,
             ${millis('link.revoked_at')} AS contactRevokedMs,
             COALESCE(later.previous_status,b.status) AS status,
             COALESCE(later.previous_start_ms,b.start_ms) AS at,
             COALESCE(later.previous_end_ms,b.end_ms) AS endMs,
             s.display_name AS serviceName,${professionalName('p')} AS professionalName,u.nome AS ownerName
      FROM candidates q JOIN app_agenda_bookings b ON b.id=q.id
      ${names} ${owners('b.session_id')}
      LEFT JOIN app_conversation_patient_contexts ctx ON ctx.id=b.context_id AND ctx.session_id=b.session_id
      LEFT JOIN app_patient_contact_links link ON link.id=ctx.contact_link_id AND link.patient_id=ctx.patient_id
      LEFT JOIN app_patient_contacts contact ON contact.id=link.contact_id
      LEFT JOIN app_agenda_booking_events later ON later.booking_id=b.id AND later.revision=(
        SELECT MIN(e.revision) FROM app_agenda_booking_events e WHERE e.booking_id=b.id AND e.created_at>=?
      )
      WHERE ${scope.sql}${filter.sql}
    )
    SELECT slots.*,
       (SELECT 1 FROM app_agenda_booking_confirmations f
        WHERE f.booking_id=slots.id AND f.booking_revision=slots.currentRevision) AS currentConfirmation,
       (SELECT ${millis('e.created_at')} FROM app_agenda_booking_events e
        WHERE e.booking_id=slots.id AND e.action='cancelled' AND e.created_at<? LIMIT 1) AS cancelledMs,
       (SELECT f.actor_id IS NOT NULL FROM app_agenda_booking_confirmations f
        WHERE f.booking_id=slots.id AND f.booking_revision=COALESCE((
          SELECT MAX(e.revision) FROM app_agenda_booking_events e
          WHERE e.booking_id=slots.id AND e.action='rescheduled' AND e.created_at<?
            AND ${millis('e.created_at')}<slots.at
        ),1) AND ${millis('f.confirmed_at')}<slots.at AND f.confirmed_at<?) AS confirmationManual
    FROM slots WHERE at>=? AND at<?`,
    [
      period.startMs,
      period.endMs,
      period.cutoff,
      period.startMs,
      period.endMs,
      period.cutoff,
      ...scope.args,
      ...filter.args,
      period.cutoff,
      period.cutoff,
      period.cutoff,
      period.startMs,
      period.endMs,
    ],
  );
}

function recoveryRows(conn, period, selection) {
  const filter = filters({
    [owner]: selection.ownerId,
    'b.professional_id': selection.professionalId,
    'b.service_id': selection.serviceId,
  });
  return query(
    conn,
    `
    SELECT b.id,b.professional_id AS professionalId,b.service_id AS serviceId,
           e.start_ms AS startMs,${millis('e.created_at')} AS at,
           s.display_name AS serviceName,${professionalName('p')} AS professionalName,u.nome AS ownerName,
           EXISTS (SELECT 1 FROM app_agenda_recovery_offers o
                   WHERE o.source_id=b.id AND o.created_at<?) AS offered,
           EXISTS (SELECT 1 FROM app_agenda_recovery_offers o
                   JOIN app_agenda_bookings new_booking ON new_booking.id=o.booking_id
                   LEFT JOIN app_agenda_booking_events later ON later.booking_id=new_booking.id AND later.revision=(
                     SELECT MIN(be.revision) FROM app_agenda_booking_events be
                     WHERE be.booking_id=new_booking.id AND be.created_at>=?
                   )
                   WHERE o.source_id=b.id AND o.state='accepted' AND o.created_at<? AND new_booking.created_at<?
                     AND COALESCE(later.previous_status,new_booking.status)<>'cancelled'
                     AND COALESCE(later.previous_start_ms,new_booking.start_ms)=e.start_ms
                     AND COALESCE(later.previous_end_ms,new_booking.end_ms)<=e.end_ms) AS recovered,
           EXISTS (SELECT 1 FROM app_agenda_recovery_offers o
                   JOIN app_agenda_bookings new_booking ON new_booking.id=o.booking_id
                   WHERE o.source_id=b.id AND o.state='accepted' AND new_booking.status<>'cancelled'
                     AND new_booking.start_ms=e.start_ms AND new_booking.end_ms<=e.end_ms) AS currentlyRecovered,
           EXISTS (SELECT 1 FROM app_agenda_recovery_offers o
                   WHERE o.source_id=b.id AND o.state='pending' AND o.expires_ms>?) AS pendingOffer,
           EXISTS (SELECT 1 FROM app_agenda_recovery_offers o
                   WHERE o.source_id=b.id AND o.state='manual_review') AS manualReview,
           (EXISTS (SELECT 1 FROM app_agenda_bookings other
                  WHERE other.professional_id=b.professional_id AND other.status<>'cancelled'
                    AND other.start_ms<e.end_ms AND other.end_ms>e.start_ms)
            OR EXISTS (SELECT 1 FROM app_agenda_blocks block
                  WHERE block.professional_id=b.professional_id AND block.released_at IS NULL
                    AND block.start_ms<e.end_ms AND block.end_ms>e.start_ms)) AS occupied
    FROM app_agenda_booking_events e JOIN app_agenda_bookings b ON b.id=e.booking_id
    ${names} ${owners('b.session_id')}
    WHERE e.action='cancelled' AND e.created_at>=? AND e.created_at<? AND ${millis('e.created_at')}<e.start_ms
      ${filter.sql}`,
    [
      period.cutoff,
      period.cutoff,
      period.cutoff,
      period.cutoff,
      period.now,
      period.start,
      period.cutoff,
      ...filter.args,
    ],
  );
}

async function options(conn, actor) {
  return {
    owners: await query(
      conn,
      'SELECT id,nome AS name FROM tab_usuarios WHERE perfil IN (1,2,3) AND (? OR id=?) ORDER BY nome,id',
      [isSupervisor(actor), actor.id],
    ),
    professionals: await query(
      conn,
      `SELECT p.id,${professionalName('p')} AS name FROM app_agenda_professionals p ORDER BY name,p.id`,
    ),
    services: await query(
      conn,
      `SELECT s.id,s.professional_id AS professionalId,
      CONCAT(s.display_name,' · ',${professionalName('p')}) AS name FROM app_agenda_services s
      JOIN app_agenda_professionals p ON p.id=s.professional_id ORDER BY s.display_name,name,s.id`,
    ),
  };
}

function calendars(conn, period) {
  return query(
    conn,
    'SELECT effective_ms AS at, calendar FROM app_response_calendars WHERE effective_ms>? AND effective_ms<? ORDER BY effective_ms,revision',
    [period.startMs, period.cutoffMs],
  );
}

async function availabilitySince(conn) {
  const rows = await query(
    conn,
    `SELECT filename,${utcMillis('applied_at')} AS at
    FROM app_schema_migrations WHERE state='applied' AND filename IN
    ('009_native_reservations.sql','010_reservation_lifecycle.sql','013_agenda_reminder_responses.sql','015_agenda_recovery.sql')`,
  );
  return Object.fromEntries(rows.map(({ filename, at }) => [filename.slice(0, 3), Number(at)]));
}

module.exports = {
  responseRows,
  requestRows,
  bookingRows,
  recoveryRows,
  options,
  calendars,
  availabilitySince,
};
