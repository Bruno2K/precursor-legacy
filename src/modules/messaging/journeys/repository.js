'use strict';
const { createHash } = require('node:crypto');
const { query } = require('../../../platform/database');
const { fail } = require('../../../platform/errors');

const digest = (parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const channelScope = (account) => digest(['inbox-channel', account]);
const nowMs = "TIMESTAMPDIFF(MICROSECOND,'1970-01-01',UTC_TIMESTAMP(3)) DIV 1000";
const eligible = "u.perfil=3 AND u.status=1 AND u.userLock=1 AND u.bloqueado<>'sim'";
const sectorMatch = 's.scope=j.scope AND s.name=j.sector';

async function assertIntakeChannel(conn, queueId, account) {
  if (typeof queueId !== 'string' || queueId.length !== 36) return;
  const [row] = await query(conn, 'SELECT scope FROM app_journey_sessions WHERE queue_id=?', [
    queueId,
  ]);
  if (row && row.scope !== channelScope(account))
    throw fail(
      'CONFLICT',
      'A entrada pertence a outro canal. Revise a conversa no canal de origem.',
    );
}

async function channel(conn, scope) {
  const [row] = await query(conn, 'SELECT * FROM app_journey_channels WHERE scope=?', [scope]);
  return row;
}

async function version(conn, scope, number) {
  const [row] = await query(
    conn,
    'SELECT graph FROM app_journey_versions WHERE scope=? AND version=?',
    [scope, number],
  );
  return row && JSON.parse(row.graph);
}

function metric(conn, row, event, reason) {
  return query(
    conn,
    `INSERT INTO app_journey_metrics (scope,version,mode,day,event,reason)
    VALUES (?,?,?,UTC_DATE(),?,?) ON DUPLICATE KEY UPDATE total=total+1`,
    [row.scope, row.version ?? 0, row.mode, event, reason],
  );
}

async function sectorReady(conn, scope, name) {
  if (!name) return true;
  const [row] = await query(
    conn,
    `SELECT 1 FROM app_journey_sectors s
    JOIN tab_usuarios u ON u.id=s.operator_id AND ${eligible}
    WHERE s.scope=? AND s.name=? AND
      (SELECT COUNT(*) FROM tab_atendein a WHERE a.fkto=u.id) < ? LIMIT 1`,
    [scope, name, Number(process.env.MAX_ACTIVE_CONVERSATIONS || 40)],
  );
  return !!row;
}

function recordAudit(conn, actorId, action, resource) {
  return query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
    actorId,
    'journey.' + action,
    resource,
  ]);
}

module.exports = {
  digest,
  assertIntakeChannel,
  channelScope,
  nowMs,
  eligible,
  sectorMatch,
  channel,
  version,
  metric,
  sectorReady,
  recordAudit,
};
