'use strict';
const { createHash, randomUUID } = require('node:crypto');
const { query, transaction } = require('../../platform/database');
const { fail, isSupervisor, text } = require('../../platform/security');
const { lockActiveConversation, lockVerifiedContext } = require('../patients');

const intents = [
  'first_appointment',
  'follow_up',
  'reschedule',
  'cancellation',
  'question',
  'human_handoff',
];
const reviewActions = new Map([
  ['identity_unconfirmed', 'review_identity'],
  ['authority_unconfirmed', 'review_authority'],
  ['off_hours', 'follow_up'],
  ['human_handoff', 'human_handoff'],
]);
const openActions = ['work_request', ...new Set(reviewActions.values())];
const resolvedOutcomes = ['handled', 'answered', 'handed_off'];
const cancelledOutcomes = ['withdrawn', 'duplicate'];

function uuid(value) {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
  )
    throw fail('VALIDATION', 'Identificador inválido.');
  return value;
}

function fields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw fail('VALIDATION', 'Solicitação inválida.');
  return input;
}

async function scope(conn, actor, sessionId, allowClosed = true) {
  const active = await lockActiveConversation(conn, actor, sessionId, { allowClosed });
  if (active) return { ...active, closed: false };
  const [closed] = await query(
    conn,
    'SELECT sessionid,mobile FROM tab_encerrain WHERE sessionid=? FOR UPDATE',
    [text(sessionId, 36)],
  );
  if (!closed) throw fail('FORBIDDEN');
  return { ...closed, closed: true };
}

async function lockedRequest(conn, conversation, requestId) {
  const [row] = await query(
    conn,
    'SELECT * FROM app_attendance_requests WHERE id=? AND session_id=? FOR UPDATE',
    [uuid(requestId), conversation.sessionid],
  );
  if (!row) throw fail('NOT_FOUND', 'Solicitação indisponível.');
  return row;
}

function audit(conn, actor, action, id) {
  return query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
    actor.id,
    action,
    id,
  ]);
}

function summary(row, conversation) {
  return {
    id: row.id,
    sessionId: row.session_id,
    revision: row.revision,
    state: row.state,
    conversationClosed: conversation.closed,
    responsibleId: conversation.closed ? null : conversation.fkto,
  };
}

async function detail(conn, row, conversation) {
  const base = summary(row, conversation);
  if (row.context_id && !(await lockVerifiedContext(conn, conversation, row.context_id)))
    return {
      ...base,
      identityStatus: 'review_required',
      nextAction: row.state === 'open' ? 'review_identity' : 'none',
    };
  return {
    ...base,
    contextId: row.context_id,
    identityStatus: row.context_id ? 'verified' : 'manual_review',
    intent: row.intent,
    reviewReason: row.review_reason,
    nextAction: row.next_action,
    outcome: row.outcome,
  };
}

async function create(db, actor, sessionId, input) {
  const { operationId, intent, reviewReason = null, contextId = null } = fields(input);
  uuid(operationId);
  if (!intents.includes(intent) || (reviewReason !== null && !reviewActions.has(reviewReason)))
    throw fail('VALIDATION', 'Informe a intenção e o motivo de revisão válido.');
  if (contextId !== null) uuid(contextId);
  if (!contextId && !reviewReason)
    throw fail('VALIDATION', 'Selecione o paciente ou encaminhe à revisão.');
  if (contextId && ['identity_unconfirmed', 'authority_unconfirmed'].includes(reviewReason))
    throw fail('VALIDATION', 'Encaminhe identidade ou autoridade incerta sem selecionar paciente.');
  return transaction(db, async (conn) => {
    const conversation = await scope(conn, actor, sessionId, false);
    return writeRequest(conn, actor, conversation, {
      operationId,
      intent,
      reviewReason,
      contextId,
    });
  });
}

async function writeRequest(
  conn,
  actor,
  conversation,
  { operationId, intent, reviewReason, contextId },
) {
  const hash = createHash('sha256')
    .update(JSON.stringify([contextId, intent, reviewReason]))
    .digest('hex');
  const [existing] = await query(
    conn,
    'SELECT * FROM app_attendance_requests WHERE session_id=? AND operation_id=? FOR UPDATE',
    [conversation.sessionid, operationId],
  );
  if (existing) {
    if (existing.operation_hash !== hash) throw fail('CONFLICT', 'A decisão original é diferente.');
    await audit(conn, actor, 'attendance_request.read', existing.id);
    return detail(conn, existing, conversation);
  }
  if (contextId && !(await lockVerifiedContext(conn, conversation, contextId)))
    throw fail('CONFLICT', 'Revise o vínculo do paciente.');
  const id = randomUUID();
  const nextAction =
    reviewActions.get(reviewReason) ??
    (intent === 'human_handoff' ? 'human_handoff' : 'work_request');
  await query(
    conn,
    `INSERT INTO app_attendance_requests
       (id,session_id,context_id,operation_id,operation_hash,intent,review_reason,next_action)
     VALUES (?,?,?,?,?,?,?,?)`,
    [id, conversation.sessionid, contextId, operationId, hash, intent, reviewReason, nextAction],
  );
  await audit(conn, actor, 'attendance_request.created', id);
  return detail(conn, await lockedRequest(conn, conversation, id), conversation);
}

// Queue claim has already created and locked the conversation in this transaction.
function createFromIntake(conn, conversation, { operationId, intent, reviewReason }) {
  return writeRequest(conn, { id: 'inbox-journey' }, conversation, {
    operationId,
    intent,
    reviewReason,
    contextId: null,
  });
}

async function get(db, actor, sessionId, requestId) {
  return transaction(db, async (conn) => {
    const conversation = await scope(conn, actor, sessionId);
    const row = await lockedRequest(conn, conversation, requestId);
    const result = await detail(conn, row, conversation);
    await audit(conn, actor, 'attendance_request.read', row.id);
    return result;
  });
}

function disposition(input) {
  const { revision, nextAction, outcome = null, contextId = null } = fields(input);
  if (!Number.isSafeInteger(revision) || revision < 1 || revision >= 4294967295)
    throw fail('VALIDATION', 'Revisão inválida.');
  const state =
    outcome === null ? 'open' : resolvedOutcomes.includes(outcome) ? 'resolved' : 'cancelled';
  if (
    state === 'open'
      ? !openActions.includes(nextAction)
      : nextAction !== undefined ||
        (!resolvedOutcomes.includes(outcome) && !cancelledOutcomes.includes(outcome))
  )
    throw fail('VALIDATION', 'Informe uma próxima ação ou um desfecho válido.');
  if (contextId !== null) uuid(contextId);
  if (contextId && state !== 'open')
    throw fail('VALIDATION', 'Confirme o vínculo antes de encerrar.');
  return { revision, state, nextAction: nextAction ?? 'none', outcome, contextId };
}

async function update(db, actor, sessionId, requestId, input) {
  const change = disposition(input);
  return transaction(db, async (conn) => {
    const conversation = await scope(conn, actor, sessionId);
    const row = await lockedRequest(conn, conversation, requestId);
    if (row.revision !== change.revision || row.state !== 'open')
      throw fail('CONFLICT', 'A solicitação mudou. Atualize antes de prosseguir.');
    if (change.contextId && (conversation.closed || row.context_id || !isSupervisor(actor)))
      throw fail('FORBIDDEN', 'O vínculo requer supervisão em uma conversa ativa sem vínculo.');
    const contextId = row.context_id ?? change.contextId;
    const verified = contextId && (await lockVerifiedContext(conn, conversation, contextId));
    if (contextId && !verified && !(change.state === 'cancelled' && isSupervisor(actor)))
      throw fail('CONFLICT', 'Revise o vínculo do paciente.');
    if (
      !verified &&
      (change.nextAction === 'work_request' || ['handled', 'answered'].includes(change.outcome))
    )
      throw fail('CONFLICT', 'Confirme o vínculo antes de prosseguir.');
    if (verified && ['review_identity', 'review_authority'].includes(change.nextAction))
      throw fail('VALIDATION', 'Vínculo confirmado. Escolha a próxima ação administrativa.');
    const reason =
      change.contextId &&
      ['identity_unconfirmed', 'authority_unconfirmed'].includes(row.review_reason)
        ? null
        : row.review_reason;
    await query(
      conn,
      `UPDATE app_attendance_requests
       SET context_id=?,review_reason=?,state=?,next_action=?,outcome=?,revision=revision+1 WHERE id=?`,
      [contextId, reason, change.state, change.nextAction, change.outcome, row.id],
    );
    await audit(
      conn,
      actor,
      change.contextId ? 'attendance_request.context_attached' : 'attendance_request.updated',
      row.id,
    );
    return detail(conn, await lockedRequest(conn, conversation, row.id), conversation);
  });
}

const queueColumns = `r.id,r.session_id,r.state,r.revision,r.next_action,r.context_id,
  p.retired_at,l.revoked_at,c.mobile`;
const queueContext = `LEFT JOIN app_conversation_patient_contexts p ON p.id=r.context_id
  LEFT JOIN app_patient_contact_links l ON l.id=p.contact_link_id
  LEFT JOIN app_patient_contacts c ON c.id=l.contact_id`;

function queueItem(row, conversation) {
  const needsReview =
    row.context_id &&
    (row.retired_at || row.revoked_at || row.mobile !== String(conversation.mobile));
  return {
    ...summary(row, conversation),
    nextAction: needsReview && row.state === 'open' ? 'review_identity' : row.next_action,
  };
}

function page(rows, map) {
  const visible = rows.slice(0, 50);
  return { requests: visible.map(map), after: rows.length > 50 ? visible.at(-1).id : null };
}

async function list(db, actor, sessionId, after) {
  const cursor = after === undefined ? '' : uuid(after);
  return transaction(db, async (conn) => {
    const conversation = await scope(conn, actor, sessionId);
    const rows = await query(
      conn,
      `SELECT ${queueColumns} FROM app_attendance_requests r ${queueContext}
       WHERE r.session_id=? AND r.id>? ORDER BY r.id LIMIT 51`,
      [conversation.sessionid, cursor],
    );
    await audit(conn, actor, 'attendance_request.list', conversation.sessionid);
    return { ...page(rows, (row) => queueItem(row, conversation)), closed: conversation.closed };
  });
}

async function pendingClosed(db, actor, after) {
  if (!actor?.id || !isSupervisor(actor)) throw fail('FORBIDDEN');
  const cursor = after === undefined ? '' : uuid(after);
  return transaction(db, async (conn) => {
    const rows = await query(
      conn,
      `SELECT ${queueColumns},s.mobile AS session_mobile
       FROM app_attendance_requests r
       JOIN tab_encerrain s ON s.sessionid=r.session_id
       ${queueContext}
       WHERE r.state='open' AND r.id>? ORDER BY r.id LIMIT 51`,
      [cursor],
    );
    await audit(conn, actor, 'attendance_request.pending_closed', 'attendance_queue');
    return page(rows, (row) => queueItem(row, { closed: true, mobile: row.session_mobile }));
  });
}

async function reviewQueue(db, actor, after) {
  if (!actor?.id || !isSupervisor(actor)) throw fail('FORBIDDEN');
  const cursor = after === undefined ? '' : uuid(after);
  return transaction(db, async (conn) => {
    const rows = await query(
      conn,
      `SELECT ${queueColumns},a.sessionid AS active_session,a.fkto,
              COALESCE(a.mobile,s.mobile) AS session_mobile
       FROM app_attendance_requests r
       LEFT JOIN tab_atendein a ON a.sessionid=r.session_id
       LEFT JOIN tab_encerrain s ON s.sessionid=r.session_id
       ${queueContext}
       WHERE r.state='open' AND r.id>? AND
         ((a.sessionid IS NULL AND s.sessionid IS NOT NULL) OR
          (a.sessionid IS NOT NULL AND (r.context_id IS NULL OR
           r.next_action IN ('follow_up','human_handoff') OR
           p.retired_at IS NOT NULL OR l.revoked_at IS NOT NULL OR c.mobile<>a.mobile)))
       ORDER BY r.id LIMIT 51`,
      [cursor],
    );
    await audit(conn, actor, 'attendance_request.review_queue', 'attendance_queue');
    return page(rows, (row) =>
      queueItem(row, { closed: !row.active_session, mobile: row.session_mobile, fkto: row.fkto }),
    );
  });
}

// The caller locks the active conversation before checking this request.
async function lockLinkedRequest(conn, conversation, requestId, contextId) {
  const row = await lockedRequest(conn, conversation, requestId);
  if (row.context_id !== contextId)
    throw fail('CONFLICT', 'A solicitação pertence a outro contexto.');
  return { id: row.id, state: row.state, intent: row.intent };
}

module.exports = {
  create,
  createFromIntake,
  get,
  update,
  list,
  pendingClosed,
  reviewQueue,
  lockLinkedRequest,
};
