'use strict';
const crypto = require('node:crypto');
const { definitions, normalize } = require('./model');
function validateContext({ organizationId, sourceId, timeZone }) {
  for (const value of [organizationId, sourceId])
    if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value))
      throw Error('Identifique organização e origem com até 80 caracteres');
  if (
    typeof timeZone !== 'string' ||
    !/^([+-])(0\d|1[0-4]):[0-5]\d$/.test(timeZone) ||
    (/^[-+]14:/.test(timeZone) && !timeZone.endsWith(':00'))
  )
    throw Error('Informe o offset original dos timestamps, por exemplo +00:00');
}
async function prepare({ source, context, writeRecord, writeIssue }) {
  validateContext(context);
  const report = {
    schemaVersion: 1,
    ...context,
    status: 'preparing',
    counts: {},
    errors: 0,
    warnings: 0,
    credentialsExported: false,
    readyForCutover: false,
    mediaDownloaded: false,
    operationalWrites: false,
  };
  const staff = new Set(),
    sessions = new Map(),
    reasons = new Set(),
    relationships = [],
    occupied = new Map();
  const contentHash = crypto.createHash('sha256');
  async function issue(value) {
    report[value.severity === 'error' ? 'errors' : 'warnings']++;
    await writeIssue(value);
  }
  await source.begin();
  try {
    for (const [table, definition] of Object.entries(definitions)) {
      report.counts[table] = 0;
      for await (const row of source.rows(table)) {
        const record = normalize(table, row, context);
        const ref = { table, key: record.origin.key };
        for (const entry of record.issues) await issue({ ...entry, origin: ref });
        if (definition.kind === 'staff') staff.add(String(row.id));
        if (definition.kind === 'closingReason') reasons.add(String(row.id));
        if (definition.kind === 'conversation') {
          if (['queued', 'active'].includes(definition.state)) {
            const contactKey = JSON.stringify([
              record.data.account,
              record.data.contact.identifier,
            ]);
            if (occupied.has(contactKey))
              await issue({
                severity: 'error',
                code: 'DUPLICATE_OPEN_CONTACT',
                origin: ref,
                related: occupied.get(contactKey),
              });
            else occupied.set(contactKey, ref);
          }
          if (record.data.legacySessionId) {
            const key = record.data.legacySessionId;
            if (sessions.has(key))
              await issue({
                severity: 'error',
                code: 'AMBIGUOUS_SESSION',
                origin: ref,
                related: sessions.get(key),
              });
            else sessions.set(key, ref);
          }
          if (
            record.data.assigneeLegacyId &&
            definition.state !== 'automated' &&
            !staff.has(record.data.assigneeLegacyId)
          )
            await issue({ severity: 'error', code: 'ORPHAN_ASSIGNEE', origin: ref });
          if (record.data.closingReasonLegacyId && !reasons.has(record.data.closingReasonLegacyId))
            await issue({ severity: 'warning', code: 'UNKNOWN_CLOSING_REASON', origin: ref });
          for (const id of record.data.relatedLegacySessions)
            relationships.push({ id, origin: ref });
        }
        if (definition.kind === 'message') {
          const id = record.data.conversationLegacyId;
          if (!id || !sessions.has(id))
            await issue({
              severity: id === '1' ? 'warning' : 'error',
              code: id === '1' ? 'LEGACY_SYSTEM_SESSION' : 'ORPHAN_MESSAGE',
              origin: ref,
            });
        }
        const line = JSON.stringify(record) + '\n';
        contentHash.update(line);
        await writeRecord(table, line);
        report.counts[table]++;
      }
    }
    for (const link of relationships)
      if (!sessions.has(link.id))
        await issue({ severity: 'warning', code: 'MISSING_BOT_SESSION', origin: link.origin });
    const duplicates = await source.duplicateLogins();
    for (const entry of duplicates)
      for (const id of entry.ids)
        await issue({
          severity: 'error',
          code: 'DUPLICATE_LOGIN',
          count: Number(entry.total),
          origin: { table: 'tab_usuarios', key: id },
        });
    report.status = report.errors ? 'requires-reconciliation' : 'validated';
    report.contentSha256 = contentHash.digest('hex');
    return report;
  } finally {
    await source.end();
  }
}
module.exports = { prepare, validateContext };
