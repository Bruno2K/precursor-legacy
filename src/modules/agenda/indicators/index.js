'use strict';
const { transaction } = require('../../../platform/database');
const { fail, isSupervisor } = require('../../../platform/security');
const { authorize, settings, id } = require('../repository');
const clock = require('../clock');
const repository = require('./repository');
const { describeResponse } = require('./response-time');

const types = ['response', 'conversion', 'confirmation', 'attendance', 'recovery'];
const pageSize = 25;

function periodFor(input, zone, now) {
  const today = clock.dateAt(now, zone);
  const from = input.from === undefined ? today.subtract({ days: 13 }) : clock.date(input.from);
  const through = input.through === undefined ? today : clock.date(input.through);
  const days = from.until(through).days;
  if (days < 0 || days > 30) throw fail('VALIDATION', 'Selecione um período de 1 a 31 dias.');
  const startMs = from.toZonedDateTime(zone).epochMilliseconds;
  const endMs = through.add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds;
  const cutoffMs = Math.min(now, endMs);
  return {
    from: from.toString(),
    through: through.toString(),
    zone,
    startMs,
    endMs,
    cutoffMs,
    now,
    start: new Date(startMs),
    cutoff: new Date(cutoffMs),
  };
}

function selectionFor(input, actor) {
  const ownerId = input.ownerId;
  if (ownerId !== undefined) {
    if (typeof ownerId !== 'string' || !ownerId.trim() || ownerId.length > 36)
      throw fail('VALIDATION', 'Selecione um responsável válido.');
    if (!isSupervisor(actor) && ownerId !== actor.id) throw fail('FORBIDDEN');
  }
  return {
    ownerId,
    professionalId: input.professionalId === undefined ? null : id(input.professionalId),
    serviceId: input.serviceId === undefined ? null : id(input.serviceId),
  };
}

function conversion(rows, cutoff, since = 0) {
  const observable = rows.filter((row) => Number(row.at) >= since);
  const eligible = observable.filter((row) => row.outcomeAtCutoff !== 'duplicate');
  const newRequests = eligible.filter((row) => row.intent !== 'reschedule');
  const mature = newRequests.filter((row) => Number(row.at) + 7 * clock.dayMs <= cutoff);
  return {
    numerator: mature.filter((row) => Number(row.converted) === 1).length,
    denominator: mature.length,
    maturing: newRequests.length - mature.length,
    reschedule: eligible.length - newRequests.length,
    duplicates: observable.length - eligible.length,
    withoutCoverage: rows.length - observable.length,
  };
}

function manualConfirmationAvailable(row, at) {
  return (
    Number(row.confirmationIdentity) === 1 &&
    Number(row.createdMs) < at &&
    [row.contextRetiredMs, row.contactRevokedMs].every((time) => time == null || Number(time) > at)
  );
}

function consultations(rows, cutoff, since = {}) {
  const started = rows.filter((row) => Number(row.at) < cutoff && Number(row.createdMs) < cutoff);
  const attendanceCoverage = started.filter((row) => Number(row.at) >= (since['010'] ?? 0));
  const confirmationCoverage = started.filter((row) => Number(row.at) >= (since['013'] ?? 0));
  const finished = attendanceCoverage.filter((row) => Number(row.endMs) <= cutoff);
  const inForce = confirmationCoverage.filter(
    (row) =>
      row.status !== 'cancelled' ||
      (row.cancelledMs != null && Number(row.cancelledMs) >= Number(row.at)),
  );
  const eligible = inForce.filter(
    (row) => row.confirmationManual !== null || manualConfirmationAvailable(row, Number(row.at)),
  );
  const confirmed = eligible.filter((row) => row.confirmationManual !== null);
  return {
    confirmation: {
      numerator: confirmed.length,
      denominator: eligible.length,
      manual: confirmed.filter((row) => Number(row.confirmationManual) === 1).length,
      cancelled: confirmationCoverage.length - inForce.length,
      withoutIdentity: inForce.length - eligible.length,
      withoutCoverage: started.length - confirmationCoverage.length,
      notStarted: rows.filter((row) => Number(row.at) >= cutoff).length,
    },
    attendance: {
      numerator: finished.filter((row) => row.status === 'no_show').length,
      denominator: finished.filter((row) => ['completed', 'no_show'].includes(row.status)).length,
      pending: finished.filter((row) => row.status === 'scheduled').length,
      withoutCoverage: started.length - attendanceCoverage.length,
      cancelled:
        attendanceCoverage.filter((row) => row.status === 'cancelled').length +
        rows.filter(
          (row) =>
            Number(row.at) >= cutoff &&
            row.status === 'cancelled' &&
            Number(row.createdMs) < cutoff,
        ).length,
    },
  };
}

async function pending(conn, actor, kind, period, selection) {
  if (kind === 'response') {
    const rows = await repository.responseRows(conn, actor, period, selection, { current: true });
    return rows
      .filter((row) => row.humanMs == null && Number(row.actionable) === 1)
      .map((row) => ({ ...row, action: row.sessionId ? 'answer' : 'claim' }));
  }
  if (kind === 'conversion') {
    const rows = await repository.requestRows(conn, actor, period, selection);
    return rows
      .filter(
        (row) =>
          row.state === 'open' && Number(row.activeBooking) === 0 && row.intent !== 'reschedule',
      )
      .map((row) => ({ ...row, action: 'request' }));
  }
  if (kind === 'recovery') {
    if (!isSupervisor(actor)) throw fail('FORBIDDEN');
    const rows = await repository.recoveryRows(conn, period, selection);
    return rows
      .filter(
        (row) =>
          Number(row.manualReview) === 1 ||
          Number(row.pendingOffer) === 1 ||
          (Number(row.startMs) > period.now && Number(row.occupied) === 0),
      )
      .filter((row) => Number(row.manualReview) === 1 || Number(row.currentlyRecovered) === 0)
      .map((row) => ({
        ...row,
        action:
          Number(row.manualReview) === 1 || Number(row.pendingOffer) === 1
            ? 'reviewOffer'
            : 'offer',
      }));
  }
  const rows = await repository.bookingRows(conn, actor, period, selection);
  const current = rows.filter(
    (row) => row.currentStatus === 'scheduled' && Number(row.at) === Number(row.currentStart),
  );
  return kind === 'confirmation'
    ? current
        .filter(
          (row) =>
            Number(row.at) > period.now &&
            row.currentConfirmation == null &&
            manualConfirmationAvailable(row, period.now),
        )
        .map((row) => ({ ...row, action: 'confirm' }))
    : current
        .filter((row) => Number(row.endMs) <= period.now)
        .map((row) => ({ ...row, action: 'attendance' }));
}

function publicRow(row, includeTarget) {
  return {
    id: row.id,
    at: Number(row.at),
    ownerName: row.ownerName ?? null,
    professionalName: row.professionalName ?? null,
    serviceName: row.serviceName ?? null,
    action: row.action,
    ...(includeTarget && {
      sessionId: row.sessionId ?? null,
      professionalId: row.professionalId ?? null,
      serviceId: row.serviceId ?? null,
      startMs: Number(row.startMs ?? row.at),
    }),
  };
}

async function read(db, actor, input, kind, rowId, now = Date.now()) {
  authorize(actor);
  if (kind !== undefined && !types.includes(kind)) throw fail('NOT_FOUND');
  if (kind === 'recovery' && !isSupervisor(actor)) throw fail('FORBIDDEN');
  if (rowId !== undefined) id(rowId);
  const offset = Number(input.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw fail('VALIDATION', 'Página inválida.');
  const selection = selectionFor(input, actor);
  return transaction(
    db,
    async (conn) => {
      // One consistent read snapshot for totals, scope joins and cursor.
      const zone = await settings(conn);
      if (!zone) {
        if (kind) throw fail('CONFLICT', 'Configure o fuso da agenda.');
        return { period: null };
      }
      const period = periodFor(input, zone, now);
      if (kind) {
        const rows = await pending(conn, actor, kind, period, selection);
        if (rowId) {
          const row = rows.find(({ id }) => id === rowId);
          if (!row) throw fail('NOT_FOUND', 'Pendência indisponível no seu acesso ou período.');
          return publicRow(row, true);
        }
        rows.sort((a, b) => Number(a.at) - Number(b.at) || a.id.localeCompare(b.id));
        return {
          pending: rows.slice(offset, offset + pageSize).map((row) => publicRow(row, false)),
          next: rows.length > offset + pageSize ? offset + pageSize : null,
        };
      }
      const options = await repository.options(conn, actor);
      const observed = await repository.responseRows(conn, actor, period, selection);
      const requested = await repository.requestRows(conn, actor, period, selection);
      const bookings = await repository.bookingRows(conn, actor, period, selection);
      const calendars = await repository.calendars(conn, period);
      const since = await repository.availabilitySince(conn);
      const { confirmation, attendance } = consultations(bookings, period.cutoffMs, since);
      const releases = isSupervisor(actor)
        ? await repository.recoveryRows(conn, period, selection)
        : null;
      const recovery = releases?.filter((row) => Number(row.at) >= since['015']);
      return {
        period: {
          from: period.from,
          through: period.through,
          timeZone: zone,
          cutoffMs: period.cutoffMs,
        },
        options,
        response: describeResponse(observed, calendars),
        conversion: conversion(requested, period.cutoffMs, since['009']),
        confirmation,
        attendance,
        recovery: recovery
          ? {
              numerator: recovery.filter((row) => Number(row.recovered) === 1).length,
              denominator: recovery.filter((row) => Number(row.offered) === 1).length,
              released: recovery.length,
              withoutCoverage: releases.length - recovery.length,
            }
          : null,
      };
    },
    { repeatableRead: true },
  );
}

module.exports = { read, periodFor, conversion, consultations };
