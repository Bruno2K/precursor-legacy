'use strict';
const clock = require('../clock');

function businessMinutes(calendar, from, to) {
  if (!calendar) return null;
  const { zone, hours, holidays, closed } = JSON.parse(calendar);
  if (closed) return 0;
  let elapsed = 0;
  for (let day = clock.dateAt(from, zone); ; day = day.add({ days: 1 })) {
    const { bounds, windows, warnings } = clock.windowsFor(day, hours, zone);
    if (bounds.startMs >= to) break;
    if (holidays.includes(day.toString())) continue;
    if (warnings.length) return null;
    for (const { startMs, endMs } of windows)
      elapsed += Math.max(0, Math.min(endMs, to) - Math.max(startMs, from));
    if (bounds.endMs >= to) break;
  }
  return elapsed / clock.minuteMs;
}

function observedMinutes(row, revisions) {
  const entry = Number(row.at);
  let start = entry;
  const end = Number(row.humanMs);
  let calendar = row.calendar;
  let elapsed = 0;
  for (const revision of revisions) {
    const at = Number(revision.at);
    if (at <= entry) continue;
    if (at >= end) break;
    const minutes = at === start ? 0 : businessMinutes(calendar, start, at);
    if (minutes === null) return null;
    elapsed += minutes;
    start = at;
    calendar = revision.calendar;
  }
  const remaining = businessMinutes(calendar, start, end);
  return remaining === null ? null : elapsed + remaining;
}

function describeResponse(rows, revisions = []) {
  const durations = [];
  let answered = 0,
    automatic = 0;
  for (const row of rows) {
    automatic += Number(row.automatic);
    if (row.humanMs == null) continue;
    answered++;
    const minutes = observedMinutes(row, revisions);
    if (minutes !== null) durations.push(minutes);
  }
  durations.sort((a, b) => a - b);
  const n = durations.length;
  return {
    numerator: answered,
    denominator: rows.length,
    awaiting: rows.length - answered,
    automatic,
    timed: n,
    withoutCalendar: answered - n,
    median: n ? (durations[Math.floor((n - 1) / 2)] + durations[Math.floor(n / 2)]) / 2 : null,
    p90: n ? durations[Math.ceil(n * 0.9) - 1] : null,
  };
}

module.exports = { businessMinutes, describeResponse };
