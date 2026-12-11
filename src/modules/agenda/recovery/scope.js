'use strict';
const { query } = require('../../../platform/database');
const { fail } = require('../../../platform/security');
const { lockActiveConversation } = require('../../patients');
const { id } = require('../repository');
const { lockDestination, destinationState } = require('../reminders/policy');

// Keep the same active-owner / supervisor history rules as booking lifecycle.
function visibleSession(column) {
  return `(EXISTS (SELECT 1 FROM tab_atendein a WHERE a.sessionid=${column} AND (a.fkto=? OR ?))
    OR (? AND EXISTS (SELECT 1 FROM tab_encerrain h WHERE h.sessionid=${column})) )`;
}

async function scopeContext(conn, actor, contextId) {
  const [context] = await query(
    conn,
    'SELECT id,session_id,patient_id FROM app_conversation_patient_contexts WHERE id=?',
    [id(contextId)],
  );
  if (!context) throw fail('NOT_FOUND', 'Vínculo do paciente indisponível.');
  let conversation = await lockActiveConversation(conn, actor, context.session_id, {
    allowClosed: true,
  });
  if (!conversation) {
    [conversation] = await query(
      conn,
      'SELECT sessionid,mobile FROM tab_encerrain WHERE sessionid=? FOR UPDATE',
      [context.session_id],
    );
    if (!conversation) throw fail('FORBIDDEN');
  }
  return { ...context, destination: await lockDestination(conn, conversation, context.id) };
}

async function contactState(conn, destination) {
  return destination ? (await destinationState(conn, destination)).state : 'link_required';
}

module.exports = { visibleSession, scopeContext, contactState };
