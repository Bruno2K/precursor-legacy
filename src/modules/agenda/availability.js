'use strict';
const { fail } = require('../../platform/security');
const { dateAt, windowsFor, minuteMs } = require('./clock');

function normalizeHours(input) {
  if (!Array.isArray(input) || input.length > 56)
    throw fail('VALIDATION', 'Informe até 56 faixas semanais.');
  const hours = input
    .map((period) => {
      const { weekday, startMinute, endMinute } = period ?? {};
      if (
        ![weekday, startMinute, endMinute].every(Number.isInteger) ||
        weekday < 1 ||
        weekday > 7 ||
        startMinute < 0 ||
        endMinute > 1440 ||
        startMinute >= endMinute
      )
        throw fail(
          'VALIDATION',
          'Informe dias e faixas válidos. Divida o expediente da madrugada em dois dias.',
        );
      return { weekday, startMinute, endMinute };
    })
    .sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
  const normalized = [];
  for (const period of hours) {
    const previous = normalized.at(-1);
    if (previous?.weekday === period.weekday) {
      if (previous.endMinute > period.startMinute)
        throw fail('VALIDATION', 'As faixas semanais se sobrepõem.');
      if (previous.endMinute === period.startMinute) {
        previous.endMinute = period.endMinute;
        continue;
      }
    }
    normalized.push(period);
  }
  return normalized;
}

function overlaps(a, b) {
  return a.startMs < b.endMs && b.startMs < a.endMs;
}

function intervalCovered(interval, windows) {
  let cursor = interval.startMs;
  for (const window of windows) {
    if (window.startMs > cursor) return false;
    cursor = Math.max(cursor, window.endMs);
    if (cursor >= interval.endMs) return true;
  }
  return false;
}

function offersFor(windows, blocks, durationMinutes) {
  const stepMs = 15 * minuteMs;
  const lengthMs = durationMinutes * minuteMs;
  const offers = [];
  for (const window of windows) {
    for (let startMs = window.startMs; startMs + lengthMs <= window.endMs; startMs += stepMs) {
      const interval = { startMs, endMs: startMs + lengthMs, durationMinutes };
      if (!blocks.some((block) => overlaps(interval, block))) offers.push(interval);
    }
  }
  return offers;
}

// Check commitments against the part of their interval covered before this revision.
function conflictsFor(intervals, before, revised, zone) {
  const recentDays = new Map();
  return intervals.filter((interval) => {
    const last = dateAt(interval.endMs - 1, zone);
    for (
      let day = dateAt(interval.startMs, zone);
      day.toString() <= last.toString();
      day = day.add({ days: 1 })
    ) {
      const key = day.toString();
      let windows = recentDays.get(key);
      if (!windows) {
        windows = {
          before: windowsFor(day, before, zone).windows,
          revised: windowsFor(day, revised, zone).windows,
        };
        recentDays.set(key, windows);
      }
      if (
        windows.before.some(
          (window) =>
            overlaps(interval, window) &&
            !intervalCovered(
              {
                startMs: Math.max(interval.startMs, window.startMs),
                endMs: Math.min(interval.endMs, window.endMs),
              },
              windows.revised,
            ),
        )
      )
        return true;
    }
    return false;
  });
}

module.exports = { normalizeHours, overlaps, intervalCovered, offersFor, conflictsFor };
