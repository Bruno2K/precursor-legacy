'use strict';
const { randomUUID } = require('node:crypto');
const { query, transaction } = require('../../../platform/database');
const { fail, isSupervisor } = require('../../../platform/security');
const { authorize, audit, id, lockProfessional, requireTimeZone } = require('../repository');
const { minuteMs, blockInstant } = require('../clock');
const { requireOfferedInterval, requireUnoccupied, reserve } = require('../bookings');
const { withScopedBooking, findBooking, bookingScope } = require('../booking-lifecycle');
const { scopeContext, contactState } = require('./scope');
const { contactDecision } = require('./tasks');

const options = { readCommitted: true };

async function enroll(db, actor, input) {
  authorize(actor);
  const serviceId = id(input?.serviceId);
  if (!['any', 'selected'].includes(input?.preference))
    throw fail('VALIDATION', 'Selecione a preferência.');
  return transaction(
    db,
    async (conn) => {
      const context = await scopeContext(conn, actor, input.contextId);
      if (!context.destination) throw fail('CONFLICT', 'Confirme o vínculo atual do paciente.');
      const [service] = await query(
        conn,
        'SELECT professional_id,COALESCE(waitlist_name,display_name) AS waitlist_name FROM app_agenda_services WHERE id=?',
        [serviceId],
      );
      if (!service) throw fail('NOT_FOUND', 'Serviço indisponível.');
      const zone = await requireTimeZone(conn);
      const from = blockInstant(input.availableFrom, zone);
      const until = blockInstant(input.availableUntil, zone);
      if (until <= Math.max(from, Date.now()))
        throw fail('VALIDATION', 'Informe um período de disponibilidade futuro.');
      const entryId = randomUUID();
      try {
        await query(
          conn,
          `INSERT INTO app_agenda_wait_entries
         (id,context_id,patient_id,service_name,preferred_professional_id,available_from_ms,available_until_ms)
         VALUES (?,?,?,?,?,?,?)`,
          [
            entryId,
            context.id,
            context.patient_id,
            service.waitlist_name,
            input.preference === 'selected' ? service.professional_id : null,
            from,
            until,
          ],
        );
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        throw fail('CONFLICT', 'Já existe uma entrada aberta para esse paciente e serviço.');
      }
      await audit(conn, actor, 'agenda.wait_enrolled', entryId);
      return { id: entryId };
    },
    options,
  );
}

async function lockedEntry(conn, actor, entryId) {
  const [snapshot] = await query(
    conn,
    'SELECT context_id FROM app_agenda_wait_entries WHERE id=?',
    [id(entryId)],
  );
  if (!snapshot) throw fail('NOT_FOUND', 'Entrada da lista indisponível.');
  const context = await scopeContext(conn, actor, snapshot.context_id);
  const [entry] = await query(conn, 'SELECT * FROM app_agenda_wait_entries WHERE id=? FOR UPDATE', [
    entryId,
  ]);
  return { entry, context };
}

async function withdraw(db, actor, entryId) {
  authorize(actor);
  return transaction(
    db,
    async (conn) => {
      const { entry } = await lockedEntry(conn, actor, entryId);
      if (entry.state === 'booked') throw fail('CONFLICT', 'A entrada já resultou em uma reserva.');
      if (entry.state === 'waiting') {
        await query(conn, "UPDATE app_agenda_wait_entries SET state='withdrawn' WHERE id=?", [
          entryId,
        ]);
        await query(
          conn,
          "UPDATE app_agenda_recovery_offers SET state='ineligible' WHERE wait_id=? AND state='pending'",
          [entryId],
        );
        await audit(conn, actor, 'agenda.wait_withdrawn', entryId);
      }
      return { state: 'withdrawn' };
    },
    options,
  );
}

async function slot(conn, booking) {
  const [service] = await query(
    conn,
    'SELECT display_name,duration_minutes FROM app_agenda_services WHERE id=?',
    [booking.service_id],
  );
  const startMs = Number(booking.start_ms);
  const endMs = startMs + service.duration_minutes * minuteMs;
  if (booking.status !== 'cancelled' || endMs > Number(booking.end_ms))
    throw fail('CONFLICT', 'A vaga liberada mudou. Consulte outras opções na agenda.');
  return { ...booking, startMs, endMs, durationMinutes: service.duration_minutes };
}

async function checkCapacity(conn, source) {
  const interval = await requireOfferedInterval(
    conn,
    source.professional_id,
    source.startMs,
    source.durationMinutes,
  );
  await requireUnoccupied(conn, source.professional_id, interval);
}

async function matchesEntry(conn, entry, source) {
  const [matched] = await query(
    conn,
    `SELECT 1 FROM app_agenda_services WHERE id=? AND COALESCE(waitlist_name,display_name)=?`,
    [source.service_id, entry.service_name],
  );
  return (
    Boolean(matched) &&
    entry.state === 'waiting' &&
    (!entry.preferred_professional_id ||
      entry.preferred_professional_id === source.professional_id) &&
    Number(entry.available_from_ms) <= source.startMs &&
    Number(entry.available_until_ms) >= source.endMs
  );
}

async function candidates(db, actor, sourceId) {
  return withScopedBooking(db, actor, sourceId, false, async (conn, booking) => {
    const source = await slot(conn, booking);
    await checkCapacity(conn, source);
    const supervisor = isSupervisor(actor);
    const now = Date.now();
    const rows = await query(
      conn,
      `
      SELECT w.id,p.display_name AS patientName,w.created_at AS queuedAt,
             o.id AS activeOfferId
      FROM app_agenda_wait_entries w
      JOIN app_agenda_services s ON COALESCE(s.waitlist_name,s.display_name)=w.service_name AND s.id=?
      JOIN app_patients p ON p.id=w.patient_id
      JOIN app_conversation_patient_contexts c ON c.id=w.context_id AND c.retired_at IS NULL
      JOIN app_patient_contact_links l ON l.id=c.contact_link_id AND l.revoked_at IS NULL
      JOIN app_patient_contacts n ON n.id=l.contact_id
      JOIN app_agenda_reminder_permissions prm ON prm.contact_link_id=l.id AND prm.allowed=1
      LEFT JOIN app_agenda_reminder_opposition opp ON opp.contact_id=l.contact_id
      LEFT JOIN app_agenda_recovery_offers o ON o.wait_id=w.id AND o.state='pending' AND o.expires_ms>?
      WHERE w.state='waiting' AND (w.preferred_professional_id IS NULL OR w.preferred_professional_id=?)
        AND w.available_from_ms<=? AND w.available_until_ms>=?
        AND opp.contact_id IS NULL
        AND (
          EXISTS (SELECT 1 FROM tab_atendein a WHERE a.sessionid=c.session_id AND a.mobile=n.mobile AND (a.fkto=? OR ?))
          OR (? AND NOT EXISTS (SELECT 1 FROM tab_atendein a WHERE a.sessionid=c.session_id)
              AND EXISTS (SELECT 1 FROM tab_encerrain h WHERE h.sessionid=c.session_id AND h.mobile=n.mobile))
        )
      ORDER BY w.created_at,w.id LIMIT 100`,
      [
        source.service_id,
        now,
        source.professional_id,
        source.startMs,
        source.endMs,
        actor.id,
        supervisor,
        supervisor,
      ],
    );
    const [active] = await query(
      conn,
      "SELECT id FROM app_agenda_recovery_offers WHERE source_id=? AND state='pending' AND expires_ms>?",
      [source.id, now],
    );
    return {
      candidates: rows
        .filter((row) => !row.activeOfferId)
        .map(({ id, patientName, queuedAt }) => ({ id, patientName, queuedAt })),
      hasActiveOffer: Boolean(active),
    };
  });
}

async function createOffer(db, actor, sourceId, input) {
  const minutes = input?.validMinutes;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)
    throw fail('VALIDATION', 'Informe uma validade entre 1 e 1440 minutos.');
  if (input.reviewed !== true)
    throw fail('VALIDATION', 'Confirme a conferência da identidade e do canal.');
  authorize(actor);
  return transaction(
    db,
    async (conn) => {
      const booking = await findBooking(conn, sourceId);
      await bookingScope(conn, actor, booking, false);
      const { entry, context } = await lockedEntry(conn, actor, input.entryId);
      await lockProfessional(conn, booking.professional_id);
      const source = await slot(conn, booking);
      await checkCapacity(conn, source);
      if (!(await matchesEntry(conn, entry, source)))
        throw fail('CONFLICT', 'O candidato saiu da lista ou está indisponível.');
      const now = Date.now();
      const expiresMs = now + minutes * minuteMs;
      if (expiresMs > source.startMs)
        throw fail('VALIDATION', 'A oferta deve vencer antes do início da vaga.');
      const state = await contactDecision(
        conn,
        context.destination,
        await requireTimeZone(conn),
        now,
      );
      if (state !== 'ready')
        throw fail(
          'CONFLICT',
          'A política de contato impede esta oferta. Confira vínculo, permissão, oposição, pausa e janela da clínica.',
        );
      await query(
        conn,
        `UPDATE app_agenda_recovery_offers SET state='expired'
       WHERE (source_id=? OR wait_id=?) AND state='pending' AND expires_ms<=?`,
        [source.id, entry.id, now],
      );
      const offerId = randomUUID();
      try {
        await query(
          conn,
          `INSERT INTO app_agenda_recovery_offers (id,wait_id,source_id,duration_minutes,expires_ms)
         VALUES (?,?,?,?,?)`,
          [offerId, entry.id, source.id, source.durationMinutes, expiresMs],
        );
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        throw fail('CONFLICT', 'Já existe uma oferta vigente para a vaga ou para o candidato.');
      }
      await audit(conn, actor, 'agenda.recovery_offer_created', offerId);
      return { id: offerId, expiresMs };
    },
    options,
  );
}

async function respond(db, actor, offerId, input) {
  authorize(actor);
  if (!['accept', 'decline', 'resolve'].includes(input?.decision) || input.reviewed !== true)
    throw fail('VALIDATION', 'Registre a resposta após conferir a identidade e a autoridade.');
  return transaction(
    db,
    async (conn) => {
      const [snapshot] = await query(
        conn,
        `SELECT o.wait_id,b.id,b.status,b.professional_id,b.service_id,b.start_ms,b.end_ms
       FROM app_agenda_recovery_offers o JOIN app_agenda_bookings b ON b.id=o.source_id
       WHERE o.id=?`,
        [id(offerId)],
      );
      if (!snapshot) throw fail('NOT_FOUND', 'Oferta indisponível.');
      const { entry, context } = await lockedEntry(conn, actor, snapshot.wait_id);
      await lockProfessional(conn, snapshot.professional_id);
      const [offer] = await query(
        conn,
        'SELECT * FROM app_agenda_recovery_offers WHERE id=? FOR UPDATE',
        [offerId],
      );
      if (input.decision === 'resolve') {
        if (offer.state === 'resolved_manually') return { state: offer.state };
        if (offer.state !== 'manual_review')
          throw fail('CONFLICT', 'A oferta não está em revisão manual.');
        await query(
          conn,
          "UPDATE app_agenda_recovery_offers SET state='resolved_manually' WHERE id=?",
          [offerId],
        );
        await audit(conn, actor, 'agenda.recovery_offer_resolved_manually', offerId);
        return { state: 'resolved_manually' };
      }
      if (offer.state !== 'pending') return { state: offer.state, bookingId: offer.booking_id };
      let state = 'declined';
      let bookingId = null;
      if (Number(offer.expires_ms) <= Date.now()) {
        state = 'expired';
      } else if (input.decision === 'accept') {
        if (
          entry.state !== 'waiting' ||
          (await contactState(conn, context.destination)) !== 'allowed'
        ) {
          state = 'ineligible';
        } else {
          try {
            const source = await slot(conn, snapshot);
            if (
              source.durationMinutes !== offer.duration_minutes ||
              !(await matchesEntry(conn, entry, source))
            )
              throw fail('CONFLICT', 'A vaga mudou.');
            const booking = await reserve(
              conn,
              actor,
              {
                operationId: offerId,
                professionalId: source.professional_id,
                serviceId: source.service_id,
                startMs: source.startMs,
                durationMinutes: source.durationMinutes,
              },
              {
                patientId: context.patient_id,
                sessionId: context.session_id,
                contextId: context.id,
                request: null,
              },
            );
            bookingId = booking.id;
            await query(conn, "UPDATE app_agenda_wait_entries SET state='booked' WHERE id=?", [
              entry.id,
            ]);
            state = 'accepted';
          } catch (error) {
            if (error.code !== 'CONFLICT') throw error;
            state = 'manual_review';
          }
        }
      }
      await query(conn, 'UPDATE app_agenda_recovery_offers SET state=?,booking_id=? WHERE id=?', [
        state,
        bookingId,
        offerId,
      ]);
      await audit(conn, actor, 'agenda.recovery_offer_' + state, offerId);
      return { state, bookingId };
    },
    options,
  );
}

module.exports = { enroll, withdraw, candidates, createOffer, respond };
