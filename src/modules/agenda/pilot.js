'use strict';
const { professionalName } = require('./repository');
const { query, transaction } = require('../../platform/database');
const { fail, isSupervisor } = require('../../platform/security');
const { authorize, id, settings, audit } = require('./repository');
const { dateAt } = require('./clock');
const { withScopedBooking } = require('./booking-lifecycle');
const reminders = require('./reminders');

const ownership = `((b.session_id IS NULL AND (b.created_by=? OR ?))
  OR (a.sessionid IS NOT NULL AND (a.fkto=? OR ?)) OR (h.sessionid IS NOT NULL AND ?))`;
const responsible = 'COALESCE(a.fkto,IF(b.session_id IS NULL,b.created_by,NULL))';
const sources = {
  response: `SELECT r.id,r.booking_id,r.intent,r.code,r.disposition AS state,r.created_at
    FROM app_agenda_reminder_responses r WHERE r.disposition IN ('review_required','action_required')`,
  reminder: `SELECT o.id,j.booking_id,NULL AS intent,o.error_code AS code,
    IF(o.state='accepted','no_response',o.state) AS state,o.created_at
    FROM app_agenda_reminder_jobs j JOIN app_outbox o ON o.id=j.outbox_id
    JOIN app_agenda_bookings booking ON booking.id=j.booking_id
    LEFT JOIN app_agenda_booking_confirmations confirmation ON confirmation.booking_id=booking.id AND confirmation.booking_revision=j.booking_revision
    WHERE o.state IN ('failed','uncertain','suppressed') OR
    (o.state='accepted' AND booking.status='scheduled' AND booking.revision=j.booking_revision
      AND booking.start_ms<=? AND confirmation.booking_id IS NULL)`,
};
const localPilot = () =>
  process.env.LOCAL_TEST_MODE === 'true' && process.env.ENABLE_PROVIDER_SENDS === 'false';
const scope = (actor) => [
  actor.id,
  isSupervisor(actor),
  actor.id,
  isSupervisor(actor),
  isSupervisor(actor),
];

async function overview(db, actor) {
  authorize(actor);
  const supervisor = isSupervisor(actor);
  const timeZone = await settings(db);
  const now = Date.now();
  const today = timeZone && dateAt(now, timeZone);
  const until = today ? today.add({ days: 7 }).toZonedDateTime(timeZone).epochMilliseconds : now;
  const policy = await reminders.policy.readPolicy(db);
  const bookings = await query(
    db,
    `SELECT b.id,b.revision,b.status,b.professional_id AS professionalId,b.start_ms AS startMs,b.end_ms AS endMs,
       ${professionalName('p')} AS professional,s.display_name AS service,u.nome AS owner,
       c.booking_id IS NOT NULL AS confirmed,j.outbox_id IS NOT NULL AS reminderPrepared,
       CASE WHEN l.id IS NULL OR a.sessionid IS NULL OR contact.mobile<>CAST(a.mobile AS CHAR CHARACTER SET ascii) COLLATE ascii_bin THEN 'link_required'
         WHEN opposition.contact_id IS NOT NULL THEN 'opposed'
         WHEN permission.allowed=1 THEN 'allowed' ELSE 'permission_missing' END AS eligibility,
       IF(? AND l.id IS NOT NULL AND a.sessionid IS NOT NULL AND contact.mobile=CAST(a.mobile AS CHAR CHARACTER SET ascii) COLLATE ascii_bin,b.session_id,NULL) AS sessionId,
       IF(? AND l.id IS NOT NULL AND a.sessionid IS NOT NULL AND contact.mobile=CAST(a.mobile AS CHAR CHARACTER SET ascii) COLLATE ascii_bin,b.context_id,NULL) AS contextId
     FROM app_agenda_bookings b
     JOIN app_agenda_professionals p ON p.id=b.professional_id JOIN app_agenda_services s ON s.id=b.service_id
     LEFT JOIN tab_atendein a ON a.sessionid=b.session_id LEFT JOIN tab_encerrain h ON h.sessionid=b.session_id
     LEFT JOIN tab_usuarios u ON u.id=${responsible}
     LEFT JOIN app_agenda_booking_confirmations c ON c.booking_id=b.id AND c.booking_revision=b.revision
     LEFT JOIN app_agenda_reminder_jobs j ON j.booking_id=b.id AND j.booking_revision=b.revision AND j.kind='reminder'
     LEFT JOIN app_conversation_patient_contexts cp ON cp.id=b.context_id AND cp.retired_at IS NULL
     LEFT JOIN app_patient_contact_links l ON l.id=cp.contact_link_id AND l.revoked_at IS NULL
     LEFT JOIN app_patient_contacts contact ON contact.id=l.contact_id
     LEFT JOIN app_agenda_reminder_permissions permission ON permission.contact_link_id=l.id
     LEFT JOIN app_agenda_reminder_opposition opposition ON opposition.contact_id=l.contact_id
     WHERE b.start_ms>=? AND b.start_ms<? AND ${ownership}
     ORDER BY b.start_ms,b.id LIMIT 50`,
    [
      supervisor,
      supervisor,
      today ? today.toZonedDateTime(timeZone).epochMilliseconds : now,
      until,
      ...scope(actor),
    ],
  );
  const exceptions = await query(
    db,
    `SELECT q.kind,q.id,q.intent,q.code,q.state,b.revision,b.id AS bookingId,
       b.professional_id AS professionalId,b.start_ms AS startMs,b.end_ms AS endMs,
       ${professionalName('p')} AS professional,u.nome AS owner,triage.nome AS triageOwner,
       q.booking_id IS NULL AND handling.triaged_by IS NULL AS claimable,
       q.booking_id IS NOT NULL OR handling.triaged_by=? AS closable
     FROM (
       SELECT 'response' AS kind, r.* FROM (${sources.response}) r
       UNION ALL
       SELECT 'reminder' AS kind, j.* FROM (${sources.reminder}) j
     ) q
     LEFT JOIN app_agenda_pilot_handling handling ON handling.item_kind=q.kind AND handling.item_id=q.id
     LEFT JOIN app_agenda_bookings b ON b.id=q.booking_id
     LEFT JOIN app_agenda_professionals p ON p.id=b.professional_id
     LEFT JOIN tab_atendein a ON a.sessionid=b.session_id LEFT JOIN tab_encerrain h ON h.sessionid=b.session_id
     LEFT JOIN tab_usuarios u ON u.id=${responsible}
     LEFT JOIN tab_usuarios triage ON triage.id=handling.triaged_by
     WHERE handling.closed_at IS NULL AND ((q.booking_id IS NULL AND ?) OR (b.id IS NOT NULL AND ${ownership}))
     ORDER BY q.created_at DESC,q.id LIMIT 50`,
    [actor.id, now, supervisor, ...scope(actor)],
  );
  const times = (row) => ({
    ...row,
    startMs: row.startMs == null ? null : Number(row.startMs),
    endMs: row.endMs == null ? null : Number(row.endMs),
  });
  return {
    timeZone,
    paused: policy.paused,
    canConfigure: supervisor,
    canResume: supervisor && localPilot(),
    policy: supervisor ? policy : null,
    bookings: bookings.map(times),
    exceptions: exceptions.map(times),
  };
}

async function source(conn, kind, itemId) {
  const params = kind === 'reminder' ? [Date.now(), itemId] : [itemId];
  const [row] = await query(
    conn,
    `SELECT booking_id FROM (${sources[kind]}) item WHERE id=?`,
    params,
  );
  if (!row) throw fail('NOT_FOUND', 'Exceção indisponível.');
  return row;
}

async function handleException(db, actor, kind, itemId, input) {
  authorize(actor);
  id(itemId);
  if (!Object.hasOwn(sources, kind) || !['claim', 'close'].includes(input?.action))
    throw fail('VALIDATION', 'Selecione a ação da fila.');
  const item = await source(db, kind, itemId);
  const write = async (conn, booking) => {
    if (booking && Number(booking.revision) !== input.revision)
      throw fail('CONFLICT', 'A reserva mudou. Atualize a fila.');
    const current = await source(conn, kind, itemId);
    if (current.booking_id !== item.booking_id) throw fail('CONFLICT', 'Atualize a fila.');
    await query(
      conn,
      'INSERT INTO app_agenda_pilot_handling (item_kind,item_id) VALUES (?,?) ON DUPLICATE KEY UPDATE item_id=item_id',
      [kind, itemId],
    );
    const [state] = await query(
      conn,
      'SELECT triaged_by,closed_at FROM app_agenda_pilot_handling WHERE item_kind=? AND item_id=? FOR UPDATE',
      [kind, itemId],
    );
    if (state.closed_at) throw fail('CONFLICT', 'A exceção já foi encerrada.');
    if (input.action === 'claim') {
      if (booking || state.triaged_by) throw fail('CONFLICT', 'A exceção já tem responsável.');
      await query(
        conn,
        'UPDATE app_agenda_pilot_handling SET triaged_by=? WHERE item_kind=? AND item_id=?',
        [actor.id, kind, itemId],
      );
    } else {
      if (!booking && state.triaged_by !== actor.id)
        throw fail('FORBIDDEN', 'Assuma a triagem antes de concluir.');
      await query(
        conn,
        'UPDATE app_agenda_pilot_handling SET closed_by=?,closed_at=UTC_TIMESTAMP(3) WHERE item_kind=? AND item_id=?',
        [actor.id, kind, itemId],
      );
    }
    await audit(
      conn,
      actor,
      input.action === 'claim' ? 'reminder.triage_claimed' : 'reminder.exception_closed',
      itemId,
    );
    return { status: input.action === 'claim' ? 'claimed' : 'closed' };
  };
  if (item.booking_id) return withScopedBooking(db, actor, item.booking_id, false, write);
  authorize(actor, true);
  return transaction(db, (conn) => write(conn, null), { readCommitted: true });
}

function configure(db, actor, input) {
  authorize(actor, true);
  if (input?.paused === false && !localPilot())
    throw fail('FORBIDDEN', 'A retomada requer o ambiente de ensaio com envios desativados.');
  return reminders.policy.configure(db, actor, input);
}

module.exports = { overview, handleException, configure };
