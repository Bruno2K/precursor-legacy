'use strict';
const { randomUUID } = require('node:crypto');
const { query, transaction } = require('../../platform/database');
const { fail, isSupervisor, mobile, text } = require('../../platform/security');

const scope = 'administrative_scheduling';

function uuid(value) {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
  )
    throw fail('VALIDATION', 'Identificador inválido.');
  return value;
}

function requireReview(actor, reviewed) {
  if (!actor?.id || !isSupervisor(actor)) throw fail('FORBIDDEN');
  if (reviewed !== true) throw fail('VALIDATION', 'Confirme a revisão da identidade e do vínculo.');
}

function relationship(value) {
  if (!['self', 'representative'].includes(value))
    throw fail('VALIDATION', 'Informe o tipo de vínculo verificado.');
  return value;
}

async function lockActiveConversation(conn, actor, sessionId, { allowClosed = false } = {}) {
  if (!actor?.id || ![1, 2, 3].includes(Number(actor.perfil))) throw fail('FORBIDDEN');
  const [row] = await query(
    conn,
    'SELECT sessionid, mobile, fkto FROM tab_atendein WHERE sessionid=? FOR UPDATE',
    [text(sessionId, 36)],
  );
  if (isSupervisor(actor) && allowClosed) return row;
  if (!row || (!isSupervisor(actor) && row.fkto !== actor.id)) throw fail('FORBIDDEN');
  return row;
}

async function findContext(conn, sessionId, contextId, lock = false) {
  const [row] = await query(
    conn,
    `SELECT cp.id,cp.session_id,cp.patient_id,cp.contact_link_id,cp.created_patient,cp.retired_at,
            p.display_name,l.relationship,l.scope,l.revoked_at,c.mobile
     FROM app_conversation_patient_contexts cp
     JOIN app_patient_contact_links l ON l.id=cp.contact_link_id AND l.patient_id=cp.patient_id
     JOIN app_patients p ON p.id=cp.patient_id
     JOIN app_patient_contacts c ON c.id=l.contact_id
     WHERE cp.id=? AND cp.session_id=?${lock ? ' FOR UPDATE' : ''}`,
    [contextId, sessionId],
  );
  return row;
}

function viewContext(row, activeMobile) {
  if (!row || row.retired_at) return null;
  if (row.revoked_at || row.mobile !== mobile(activeMobile))
    return { contextId: row.id, status: 'review_required' };
  return {
    contextId: row.id,
    sessionId: row.session_id,
    patientId: row.patient_id,
    displayName: row.display_name,
    contactLinkId: row.contact_link_id,
    relationship: row.relationship,
    scope: row.scope,
    status: 'verified',
  };
}

function audit(conn, actor, action, id) {
  return query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
    actor.id,
    action,
    id,
  ]);
}

async function lockPatient(conn, patientId) {
  const [patient] = await query(conn, 'SELECT id FROM app_patients WHERE id=? FOR UPDATE', [
    patientId,
  ]);
  if (!patient) throw fail('CONFLICT', 'Seleção de paciente indisponível.');
}

async function address(conn, number) {
  await query(
    conn,
    'INSERT INTO app_patient_contacts (id,mobile) VALUES (?,?) ON DUPLICATE KEY UPDATE id=id',
    [randomUUID(), number],
  );
  const [contact] = await query(
    conn,
    'SELECT id FROM app_patient_contacts WHERE mobile=? FOR UPDATE',
    [number],
  );
  return contact.id;
}

async function activeLink(conn, patientId, contactId) {
  const [row] = await query(
    conn,
    `SELECT id,relationship FROM app_patient_contact_links
     WHERE patient_id=? AND contact_id=? AND active_slot=1 FOR UPDATE`,
    [patientId, contactId],
  );
  return row;
}

async function grant(conn, actor, patientId, contactId, relation, replacesId = null) {
  const id = randomUUID();
  await query(
    conn,
    `INSERT INTO app_patient_contact_links
       (id,patient_id,contact_id,relationship,scope,verified_by,replaces_id) VALUES (?,?,?,?,?,?,?)`,
    [id, patientId, contactId, relation, scope, actor.id, replacesId],
  );
  await audit(conn, actor, 'patient_contact.verified', id);
  return id;
}

async function readContext(db, actor, { sessionId, contextId }) {
  return transaction(db, async (conn) => {
    const conversation = await lockActiveConversation(conn, actor, sessionId);
    const view = viewContext(
      await findContext(conn, conversation.sessionid, uuid(contextId)),
      conversation.mobile,
    );
    if (view?.status === 'verified')
      await audit(conn, actor, 'conversation_patient.read', view.contextId);
    return view;
  });
}

async function resolveContext(db, actor, input) {
  requireReview(actor, input.reviewed);
  const contextId = uuid(input.contextId);
  const number = mobile(input.expectedMobile);
  const relation = relationship(input.relationship);
  if ((input.patientId == null) === (input.displayName == null))
    throw fail('VALIDATION', 'Selecione um paciente ou informe um novo nome.');
  const creating = input.patientId == null;
  const patientId = creating ? randomUUID() : uuid(input.patientId);
  const name = creating ? text(input.displayName, 100).trim() : null;
  if (creating && !name) throw fail('VALIDATION', 'Informe o nome do paciente.');
  return transaction(db, async (conn) => {
    const conversation = await lockActiveConversation(conn, actor, input.sessionId);
    if (number !== mobile(conversation.mobile))
      throw fail('CONFLICT', 'O telefone do atendimento mudou. Revise o vínculo.');
    const previous = await findContext(conn, conversation.sessionid, contextId);
    if (previous) {
      const samePatient = creating
        ? Boolean(previous.created_patient) && previous.display_name === name
        : !previous.created_patient && previous.patient_id === patientId;
      const view = viewContext(previous, number);
      if (samePatient && previous.relationship === relation && view?.status === 'verified')
        return view;
      throw fail('CONFLICT', 'Identificador de contexto já utilizado.');
    }
    if (creating)
      await query(conn, 'INSERT INTO app_patients (id,display_name) VALUES (?,?)', [
        patientId,
        name,
      ]);
    else await lockPatient(conn, patientId);

    const [attached] = await query(
      conn,
      `SELECT id FROM app_conversation_patient_contexts
       WHERE session_id=? AND patient_id=? AND active_slot=1 FOR UPDATE`,
      [conversation.sessionid, patientId],
    );
    if (attached) throw fail('CONFLICT', 'Paciente já vinculado ao atendimento.');

    const contactId = await address(conn, number);
    const link = await activeLink(conn, patientId, contactId);
    if (link && link.relationship !== relation)
      throw fail('CONFLICT', 'O vínculo atual requer correção explícita.');
    const linkId = link?.id ?? (await grant(conn, actor, patientId, contactId, relation));
    try {
      await query(
        conn,
        `INSERT INTO app_conversation_patient_contexts
           (id,session_id,patient_id,contact_link_id,created_patient,resolved_by) VALUES (?,?,?,?,?,?)`,
        [contextId, conversation.sessionid, patientId, linkId, creating, actor.id],
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY')
        throw fail('CONFLICT', 'Identificador de contexto já utilizado.');
      throw error;
    }
    await audit(conn, actor, 'conversation_patient.resolved', contextId);
    return viewContext(await findContext(conn, conversation.sessionid, contextId), number);
  });
}

async function correctContact(db, actor, input) {
  requireReview(actor, input.reviewed);
  const contextId = uuid(input.contextId);
  const expectedLinkId = uuid(input.contactLinkId);
  const withdrawing = input.replacementMobile === null;
  const number = withdrawing ? null : mobile(input.replacementMobile);
  const relation = withdrawing ? null : relationship(input.relationship);
  return transaction(db, async (conn) => {
    const conversation = await lockActiveConversation(conn, actor, input.sessionId);
    const previous = await findContext(conn, conversation.sessionid, contextId);
    if (
      viewContext(previous, conversation.mobile)?.status !== 'verified' ||
      previous.contact_link_id !== expectedLinkId
    )
      throw fail('CONFLICT', 'O vínculo selecionado precisa ser revisto.');
    await lockPatient(conn, previous.patient_id);
    const [oldLink] = await query(
      conn,
      'SELECT contact_id,revoked_at FROM app_patient_contact_links WHERE id=? FOR UPDATE',
      [expectedLinkId],
    );
    if (oldLink.revoked_at || (previous.mobile === number && previous.relationship === relation))
      throw fail('CONFLICT', 'O vínculo já mudou ou a correção não altera o cadastro.');

    const contactId =
      number === previous.mobile ? oldLink.contact_id : number && (await address(conn, number));
    if (
      contactId &&
      contactId !== oldLink.contact_id &&
      (await activeLink(conn, previous.patient_id, contactId))
    )
      throw fail('CONFLICT', 'Já existe vínculo ativo para o telefone escolhido.');
    await query(
      conn,
      'UPDATE app_patient_contact_links SET revoked_at=CURRENT_TIMESTAMP(3) WHERE id=?',
      [expectedLinkId],
    );
    const linkId = contactId
      ? await grant(conn, actor, previous.patient_id, contactId, relation, expectedLinkId)
      : null;
    await audit(
      conn,
      actor,
      withdrawing ? 'patient_contact.revoked' : 'patient_contact.corrected',
      expectedLinkId,
    );
    return { patientId: previous.patient_id, contactLinkId: linkId };
  });
}

async function retireContext(db, actor, input) {
  requireReview(actor, input.reviewed);
  return transaction(db, async (conn) => {
    const conversation = await lockActiveConversation(conn, actor, input.sessionId);
    const contextId = uuid(input.contextId);
    const result = await query(
      conn,
      `UPDATE app_conversation_patient_contexts SET retired_at=CURRENT_TIMESTAMP(3)
       WHERE id=? AND session_id=? AND retired_at IS NULL`,
      [contextId, conversation.sessionid],
    );
    if (!result.affectedRows) throw fail('CONFLICT', 'Contexto indisponível para correção.');
    await audit(conn, actor, 'conversation_patient.retired', contextId);
  });
}

async function listContexts(db, actor, { sessionId, after }) {
  const cursor = after === undefined ? '' : uuid(after);
  return transaction(db, async (conn) => {
    const conversation = await lockActiveConversation(conn, actor, sessionId);
    const number = mobile(conversation.mobile);
    const rows = await query(
      conn,
      `SELECT cp.id FROM app_conversation_patient_contexts cp
       JOIN app_patient_contact_links l ON l.id=cp.contact_link_id
       JOIN app_patient_contacts c ON c.id=l.contact_id
       WHERE cp.session_id=? AND cp.id>? AND cp.retired_at IS NULL AND l.revoked_at IS NULL AND c.mobile=?
       ORDER BY cp.id LIMIT 51`,
      [conversation.sessionid, cursor, number],
    );
    await audit(conn, actor, 'conversation_patient.list', conversation.sessionid);
    const contextIds = rows.slice(0, 50).map(({ id }) => id);
    const review = isSupervisor(actor) ? { expectedMobile: number } : null;
    return { contextIds, review, after: rows.length > 50 ? contextIds.at(-1) : null };
  });
}

// The caller already holds the session lock. Check the current revision under the patient lock.
async function lockVerifiedContext(conn, conversation, contextId) {
  const context = await findContext(conn, conversation.sessionid, uuid(contextId));
  if (!context) return null;
  await lockPatient(conn, context.patient_id);
  const current = await findContext(conn, conversation.sessionid, contextId, true);
  const view = viewContext(current, conversation.mobile);
  return view?.status === 'verified' ? view : null;
}

module.exports = {
  readContext,
  resolveContext,
  correctContact,
  retireContext,
  lockActiveConversation,
  lockVerifiedContext,
  lockPatient,
  listContexts,
};
