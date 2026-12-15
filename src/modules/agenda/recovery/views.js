'use strict';
const { professionalName } = require('../repository');
const { query, transaction } = require('../../../platform/database');
const { fail, isSupervisor, text } = require('../../../platform/security');
const { authorize, audit, requireTimeZone, id } = require('../repository');
const { date, dateAt, windowsFor } = require('../clock');
const { visibleSession, scopeContext } = require('./scope');

function visibility(actor) {
  const supervisor = isSupervisor(actor);
  return [actor.id, supervisor, supervisor];
}

function bookingVisibility() {
  return `((b.session_id IS NULL AND (b.created_by=? OR ?)) OR ${visibleSession('b.session_id')})`;
}

function bookingParameters(actor) {
  return [actor.id, isSupervisor(actor), ...visibility(actor)];
}

async function worklist(db, actor, input) {
  authorize(actor);
  const search = text(input?.patient ?? '', 100).trim();
  const offerSource = input?.offerSource === undefined ? null : id(input.offerSource);
  if (offerSource) authorize(actor, true);
  const releasedDate = input?.releasedDate ? date(input.releasedDate) : null;
  return transaction(db, async (conn) => {
    const timeZone = await requireTimeZone(conn);
    const now = Date.now();
    const today = dateAt(now, timeZone);
    const bounds = releasedDate
      ? windowsFor(releasedDate, [], timeZone).bounds
      : {
          startMs: now,
          endMs: Date.UTC(2101, 0, 1),
        };
    const contexts = await query(
      conn,
      `
      SELECT c.id,p.display_name AS patientName,l.relationship,c.resolved_at AS linkedAt
      FROM app_conversation_patient_contexts c
      JOIN app_patients p ON p.id=c.patient_id
      JOIN app_patient_contact_links l ON l.id=c.contact_link_id AND l.revoked_at IS NULL
      WHERE c.retired_at IS NULL AND ${visibleSession('c.session_id')}
        AND LOCATE(?,p.display_name)>0
      ORDER BY p.display_name,c.id LIMIT 100`,
      [...visibility(actor), search],
    );
    const services = await query(
      conn,
      `
      SELECT s.id,s.display_name AS serviceName,${professionalName('p')} AS professionalName,s.return_days AS returnDays
      FROM app_agenda_services s JOIN app_agenda_professionals p ON p.id=s.professional_id
      ORDER BY s.display_name,professionalName,s.id`,
    );
    const released = await query(
      conn,
      `
      SELECT b.id,b.start_ms AS startMs,s.display_name AS serviceName,${professionalName('p')} AS professionalName
      FROM app_agenda_bookings b
      JOIN app_agenda_services s ON s.id=b.service_id
      JOIN app_agenda_professionals p ON p.id=b.professional_id
      WHERE b.status='cancelled' AND b.start_ms>=? AND b.start_ms<? AND ${bookingVisibility()}
      ORDER BY b.start_ms,b.id LIMIT 100`,
      [Math.max(now + 1, bounds.startMs), bounds.endMs, ...bookingParameters(actor)],
    );
    const waiting = await query(
      conn,
      `
      SELECT w.id,w.service_name AS serviceName,p.display_name AS patientName,
             ${professionalName('pr')} AS professionalName,w.available_from_ms AS fromMs,w.available_until_ms AS untilMs
      FROM app_agenda_wait_entries w JOIN app_conversation_patient_contexts c ON c.id=w.context_id
      JOIN app_patients p ON p.id=w.patient_id
      LEFT JOIN app_agenda_professionals pr ON pr.id=w.preferred_professional_id
      WHERE w.state='waiting' AND ${visibleSession('c.session_id')} AND LOCATE(?,p.display_name)>0
      ORDER BY w.created_at,w.id LIMIT 100`,
      [...visibility(actor), search],
    );
    const offers = await query(
      conn,
      `
      SELECT o.id,p.display_name AS patientName,w.service_name AS serviceName,b.start_ms AS startMs,
             o.expires_ms AS expiresMs,o.state,${professionalName('pr')} AS professionalName
      FROM app_agenda_recovery_offers o JOIN app_agenda_wait_entries w ON w.id=o.wait_id
      JOIN app_conversation_patient_contexts c ON c.id=w.context_id
      JOIN app_patients p ON p.id=w.patient_id JOIN app_agenda_bookings b ON b.id=o.source_id
      JOIN app_agenda_professionals pr ON pr.id=b.professional_id
      WHERE o.state IN ('pending','manual_review') AND ${visibleSession('c.session_id')}
        AND LOCATE(?,p.display_name)>0 AND (? IS NULL OR o.source_id=?)
      ORDER BY (o.state='pending' AND o.expires_ms>?) DESC,o.created_at DESC,o.id DESC LIMIT 100`,
      [...visibility(actor), search, offerSource, offerSource, now],
    );
    const tasks = await query(
      conn,
      `
      SELECT t.id,t.kind,DATE_FORMAT(t.due_date,'%Y-%m-%d') AS dueDate,p.display_name AS patientName
      FROM app_agenda_recovery_tasks t JOIN app_patients p ON p.id=t.patient_id
      LEFT JOIN app_conversation_patient_contexts c ON c.id=t.context_id
      LEFT JOIN app_agenda_bookings b ON b.id=t.booking_id
      WHERE t.state='open' AND (
         (t.context_id IS NOT NULL AND ${visibleSession('c.session_id')})
         OR (t.context_id IS NULL AND (b.created_by=? OR ?))
      ) AND LOCATE(?,p.display_name)>0
      ORDER BY t.due_date,t.id LIMIT 100`,
      [...visibility(actor), actor.id, isSupervisor(actor), search],
    );
    return {
      contexts,
      services,
      released,
      waiting,
      offers,
      tasks,
      timeZone,
      today: today.toString(),
    };
  });
}

async function profile(db, actor, contextId, input) {
  authorize(actor);
  const offset = Number(input?.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0)
    throw fail('VALIDATION', 'Página da linha do tempo inválida.');
  const pageSize = 50;
  return transaction(
    db,
    async (conn) => {
      const context = await scopeContext(conn, actor, contextId);
      if (!context.destination)
        throw fail('CONFLICT', 'Confirme o vínculo atual antes de acessar o perfil.');
      const [patient] = await query(conn, 'SELECT display_name FROM app_patients WHERE id=?', [
        context.patient_id,
      ]);
      const scoped = [context.patient_id, ...visibility(actor)];
      const bookingScoped = [context.patient_id, ...bookingParameters(actor)];
      // Patient identity comes from explicit context IDs. Conversation content is never read here.
      const events = await query(
        conn,
        `
      SELECT * FROM (
        SELECT c.resolved_at AS at,'conversation' AS kind,'linked' AS action,NULL AS detail,NULL AS startMs,c.id AS eventKey
        FROM app_conversation_patient_contexts c WHERE c.patient_id=? AND ${visibleSession('c.session_id')}
        UNION ALL
        SELECT c.retired_at,'conversation','retired',NULL,NULL,c.id
        FROM app_conversation_patient_contexts c WHERE c.patient_id=? AND c.retired_at IS NOT NULL
          AND ${visibleSession('c.session_id')}
        UNION ALL
        SELECT b.created_at,'booking','created',s.display_name,COALESCE(e.previous_start_ms,b.start_ms),b.id
        FROM app_agenda_bookings b JOIN app_agenda_services s ON s.id=b.service_id
        LEFT JOIN app_agenda_booking_events e ON e.booking_id=b.id AND e.revision=2
        WHERE b.patient_id=? AND ${bookingVisibility()}
        UNION ALL
        SELECT e.created_at,'booking',e.action,e.status,e.start_ms,CAST(CONCAT(b.id,':',e.revision) AS CHAR CHARACTER SET ascii) COLLATE ascii_bin
        FROM app_agenda_booking_events e JOIN app_agenda_bookings b ON b.id=e.booking_id
        WHERE b.patient_id=? AND ${bookingVisibility()}
        UNION ALL
        SELECT f.confirmed_at,'booking','confirmed',NULL,NULL,CAST(CONCAT(b.id,':',f.booking_revision) AS CHAR CHARACTER SET ascii) COLLATE ascii_bin
        FROM app_agenda_booking_confirmations f JOIN app_agenda_bookings b ON b.id=f.booking_id
        WHERE b.patient_id=? AND ${bookingVisibility()}
        UNION ALL
        SELECT e.recorded_at,t.kind,e.state,DATE_FORMAT(e.due_date,'%Y-%m-%d'),NULL,CAST(e.id AS CHAR CHARACTER SET ascii) COLLATE ascii_bin
        FROM app_agenda_recovery_task_events e JOIN app_agenda_recovery_tasks t ON t.id=e.task_id
        LEFT JOIN app_conversation_patient_contexts c ON c.id=t.context_id
        LEFT JOIN app_agenda_bookings b ON b.id=t.booking_id
        WHERE t.patient_id=? AND (
          (t.context_id IS NOT NULL AND ${visibleSession('c.session_id')})
          OR (t.context_id IS NULL AND (b.created_by=? OR ?))
        )
        UNION ALL
        SELECT r.updated_at,'request',r.state,r.next_action,NULL,r.id
        FROM app_attendance_requests r JOIN app_conversation_patient_contexts c ON c.id=r.context_id
        WHERE c.patient_id=? AND ${visibleSession('c.session_id')}
      ) timeline ORDER BY at DESC,kind,action,eventKey LIMIT ? OFFSET ?`,
        [
          ...scoped,
          ...scoped,
          ...bookingScoped,
          ...bookingScoped,
          ...bookingScoped,
          ...scoped,
          actor.id,
          isSupervisor(actor),
          ...scoped,
          pageSize + 1,
          offset,
        ],
      );
      const next = await query(
        conn,
        `
      SELECT t.kind,DATE_FORMAT(t.due_date,'%Y-%m-%d') AS dueDate
      FROM app_agenda_recovery_tasks t
      LEFT JOIN app_conversation_patient_contexts c ON c.id=t.context_id
      LEFT JOIN app_agenda_bookings b ON b.id=t.booking_id
      WHERE t.patient_id=? AND t.state='open' AND (
         (t.context_id IS NOT NULL AND ${visibleSession('c.session_id')})
         OR (t.context_id IS NULL AND (b.created_by=? OR ?))
      ) ORDER BY t.due_date,t.id LIMIT 100`,
        [...scoped, actor.id, isSupervisor(actor)],
      );
      await audit(conn, actor, 'agenda.patient_timeline_read', context.id);
      return {
        patientName: patient.display_name,
        events: events.slice(0, pageSize).map(({ at, kind, action, detail, startMs }) => ({
          at,
          kind,
          action,
          detail,
          startMs,
        })),
        next,
        nextOffset: events.length > pageSize ? offset + pageSize : null,
      };
    },
    { readCommitted: true },
  );
}

module.exports = { worklist, profile };
