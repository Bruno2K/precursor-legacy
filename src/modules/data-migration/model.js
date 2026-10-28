'use strict';
const { parseTimestamp } = require('../../platform/dates');
// Migration v1 is an interchange contract, not a replacement for the operational schema.
const definitions = Object.freeze({
  tab_usuarios: {
    key: 'id',
    kind: 'staff',
    columns: ['id', 'usuario', 'nome', 'perfil', 'status'],
  },
  tab_statusen: {
    key: 'id',
    kind: 'closingReason',
    columns: ['id', 'descricao', 'pedido', 'status'],
  },
  tab_atendebot: {
    key: 'sessionid',
    kind: 'conversation',
    state: 'automated',
    columns: ['sessionid', 'mobile', 'name', 'account', 'fkto', 'dtin', 'dtat', 'status'],
  },
  tab_filain: {
    key: 'mobile',
    kind: 'conversation',
    state: 'queued',
    columns: [
      'mobile',
      'name',
      'account',
      'dtin',
      'status',
      'sessionBot',
      'sessionBotCcs',
      'protocolo',
    ],
  },
  tab_atendein: {
    key: 'sessionid',
    kind: 'conversation',
    state: 'active',
    columns: [
      'sessionid',
      'mobile',
      'name',
      'account',
      'fkto',
      'dtin',
      'dtat',
      'status',
      'sessionBot',
      'sessionBotCcs',
      'protocolo',
      'codigoDoador',
    ],
  },
  tab_encerrain: {
    key: 'sessionid',
    kind: 'conversation',
    state: 'closed',
    columns: [
      'sessionid',
      'mobile',
      'name',
      'account',
      'fkto',
      'dtin',
      'dtat',
      'dten',
      'status',
      'sessionBot',
      'sessionBotCcs',
      'protocolo',
      'codigoDoador',
    ],
  },
  tab_logs: {
    key: 'id',
    kind: 'message',
    columns: [
      'id',
      'sessionid',
      'uid',
      'dt',
      'ack',
      'fromid',
      'fromname',
      'toid',
      'toname',
      'msgdir',
      'msgtype',
      'msgtext',
      'msgurl',
      'msgcaption',
      'infraMobile',
    ],
  },
});
for (const definition of Object.values(definitions)) {
  Object.freeze(definition.columns);
  Object.freeze(definition);
}
const supportedTypes = new Set([
  'chat',
  'image',
  'audio',
  'ptt',
  'video',
  'document',
  'pdf',
  'txt',
  'transfer',
  'vcard',
  'location',
]);
const string = (value) => (value === null || value === undefined ? null : String(value));
function normalize(table, row, { organizationId, sourceId, timeZone }) {
  const definition = definitions[table];
  if (!definition) throw Error('Tabela fora do contrato de migração');
  const key = string(row[definition.key]);
  const issues = [];
  if (!key) issues.push({ code: 'MISSING_KEY', severity: 'error' });
  if (typeof row[definition.key] === 'number' && !Number.isSafeInteger(row[definition.key]))
    issues.push({ code: 'UNSAFE_IDENTIFIER', severity: 'error' });
  const origin = { table, key };
  const record = {
    schemaVersion: 1,
    organizationId,
    sourceId,
    kind: definition.kind,
    origin,
    data: {},
    issues,
  };
  // Allowlisted source fields preserve meaning without exporting passwords, tokens or sessions.
  record.legacy = Object.fromEntries(
    definition.columns.map((column) => [column, row[column] ?? null]),
  );
  const timestamp = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const text = string(value);
    if (parseTimestamp(text) === null)
      issues.push({ code: 'INVALID_TIMESTAMP', severity: 'error' });
    return { value: text, timeZone };
  };
  if (definition.kind === 'staff') {
    record.data = {
      legacyId: key,
      login: string(row.usuario),
      displayName: string(row.nome),
      role: { 1: 'manager', 2: 'supervisor', 3: 'operator' }[row.perfil] || null,
      active: Number(row.status) === 1,
    };
    if (!record.data.login?.trim()) issues.push({ code: 'MISSING_LOGIN', severity: 'error' });
    if (!record.data.role) issues.push({ code: 'UNKNOWN_ROLE', severity: 'error' });
  } else if (definition.kind === 'closingReason') {
    record.data = {
      legacyId: key,
      label: string(row.descricao),
      effective: Number(row.pedido) === 1,
      active: Number(row.status) === 1,
    };
  } else if (definition.kind === 'conversation') {
    const phone = string(row.mobile);
    if (
      !/^\d{8,15}$/.test(phone || '') ||
      (typeof row.mobile === 'number' && !Number.isSafeInteger(row.mobile))
    )
      issues.push({ code: 'INVALID_CONTACT_IDENTIFIER', severity: 'error' });
    record.data = {
      legacySessionId: table === 'tab_filain' ? null : key,
      state: definition.state,
      channel: 'whatsapp',
      account: string(row.account),
      contact: { identifier: phone, displayName: string(row.name) },
      assigneeLegacyId: string(row.fkto),
      startedAt: timestamp(row.dtin),
      assignedAt: timestamp(row.dtat),
      closedAt: timestamp(row.dten),
      protocol: string(row.protocolo),
      donorCode: string(row.codigoDoador),
      closingReasonLegacyId: definition.state === 'closed' ? string(row.status) : null,
      relatedLegacySessions: [row.sessionBot, row.sessionBotCcs]
        .map(string)
        .filter((id) => id && id !== '1'),
    };
  } else {
    const type = string(row.msgtype);
    record.data = {
      legacyId: key,
      conversationLegacyId: string(row.sessionid),
      direction: { i: 'inbound', o: 'outbound' }[row.msgdir] || null,
      type,
      text: string(row.msgtext),
      media: { url: string(row.msgurl), caption: string(row.msgcaption) },
      recordedAt: timestamp(row.dt),
      receipt:
        row.ack === null || row.ack === undefined || !Number.isFinite(Number(row.ack))
          ? null
          : Number(row.ack),
      senderLegacyId: string(row.fromid),
      recipientLegacyId: string(row.toid),
    };
    if (!record.data.direction) issues.push({ code: 'UNKNOWN_DIRECTION', severity: 'error' });
    if (!supportedTypes.has(type)) issues.push({ code: 'UNKNOWN_MESSAGE_TYPE', severity: 'error' });
    if (record.data.media.url && !/^https?:\/\//i.test(record.data.media.url))
      issues.push({ code: 'MEDIA_URL_REQUIRES_REVIEW', severity: 'warning' });
    if (record.data.media.url)
      issues.push({ code: 'MEDIA_AVAILABILITY_NOT_VERIFIED', severity: 'warning' });
  }
  return record;
}
module.exports = { definitions, normalize };
