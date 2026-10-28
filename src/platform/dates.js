'use strict';
function parseTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2})?$/.test(value))
    return null;
  const normalized = value.length === 10 ? value + 'T00:00:00Z' : value.replace(' ', 'T') + 'Z';
  const timestamp = Date.parse(normalized);
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString().slice(0, 19) !== normalized.slice(0, 19)
  )
    return null;
  return timestamp;
}
module.exports = { parseTimestamp };
