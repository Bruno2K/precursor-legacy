'use strict';
const { query, transaction } = require('../../../platform/database');
const { fail } = require('../../../platform/security');
const { audit, authorize } = require('../repository');
const { lockActiveConversation, lockVerifiedContext } = require('../../patients');

const template = Object.freeze({
  key: 'retorna_lembrete_administrativo_v1',
  text: 'Olá. Há um lembrete administrativo da clínica. Se precisar de informações, fale com a recepção pelo canal oficial.',
});
const origins = ['in_person', 'phone', 'clinic_record'];
const transactional = { readCommitted: true };

async function readPolicy(conn, lock = false) {
  const [row] = await query(
    conn,
    'SELECT paused,lead_minutes,window_start,window_end,revision FROM app_agenda_reminder_policy WHERE id=1' +
      (lock ? ' FOR UPDATE' : ''),
  );
  if (!row) throw Error('Política de lembrete indisponível.');
  return {
    paused: Boolean(row.paused),
    leadMinutes: Number(row.lead_minutes),
    windowStart: Number(row.window_start),
    windowEnd: Number(row.window_end),
    revision: Number(row.revision),
  };
}

async function configure(db, actor, input) {
  authorize(actor, true);
  const { paused, leadMinutes, windowStart, windowEnd, revision } = input ?? {};
  if (
    typeof paused !== 'boolean' ||
    ![leadMinutes, windowStart, windowEnd, revision].every(Number.isInteger) ||
    leadMinutes < 15 ||
    leadMinutes > 10080 ||
    windowStart < 0 ||
    windowStart >= windowEnd ||
    windowEnd > 1440
  )
    throw fail('VALIDATION', 'Revise a antecedência e a janela local de envio.');
  return transaction(
    db,
    async (conn) => {
      const current = await readPolicy(conn, true);
      if (current.revision !== revision)
        throw fail('CONFLICT', 'Recarregue a política de lembrete.');
      await query(
        conn,
        'UPDATE app_agenda_reminder_policy SET paused=?,lead_minutes=?,window_start=?,window_end=?,revision=revision+1 WHERE id=1',
        [paused, leadMinutes, windowStart, windowEnd],
      );
      await audit(
        conn,
        actor,
        paused ? 'reminder.pilot_paused' : 'reminder.policy_updated',
        'agenda_reminder_policy',
      );
      return readPolicy(conn);
    },
    transactional,
  );
}

async function lockDestination(conn, conversation, contextId) {
  if (!conversation || !contextId) return null;
  const context = await lockVerifiedContext(conn, conversation, contextId);
  if (!context || context.scope !== 'administrative_scheduling') return null;
  const [link] = await query(conn, 'SELECT contact_id FROM app_patient_contact_links WHERE id=?', [
    context.contactLinkId,
  ]);
  return {
    linkId: context.contactLinkId,
    contactId: link.contact_id,
    patientId: context.patientId,
  };
}

async function changeDestination(db, actor, input, write) {
  authorize(actor, true);
  if (input?.reviewed !== true) throw fail('VALIDATION', 'Confirme a revisão do destinatário.');
  return transaction(
    db,
    async (conn) => {
      const conversation = await lockActiveConversation(conn, actor, input.sessionId);
      const destination = await lockDestination(conn, conversation, input.contextId);
      if (!destination)
        throw fail('CONFLICT', 'Confirme o vínculo vigente antes de registrar a decisão.');
      return write(conn, destination);
    },
    transactional,
  );
}

async function destinationState(conn, destination) {
  const [opposition] = await query(
    conn,
    'SELECT 1 FROM app_agenda_reminder_opposition WHERE contact_id=? FOR UPDATE',
    [destination.contactId],
  );
  if (opposition) return { state: 'opposed' };
  const [permission] = await query(
    conn,
    'SELECT allowed,revision FROM app_agenda_reminder_permissions WHERE contact_link_id=? FOR UPDATE',
    [destination.linkId],
  );
  return permission?.allowed
    ? { state: 'allowed', revision: Number(permission.revision) }
    : { state: 'permission_missing' };
}

async function setPermission(db, actor, input) {
  if (typeof input?.allowed !== 'boolean' || !origins.includes(input.origin))
    throw fail('VALIDATION', 'Informe a decisão e a origem da autorização.');
  return changeDestination(db, actor, input, async (conn, destination) => {
    if (input.allowed && (await destinationState(conn, destination)).state === 'opposed')
      throw fail('CONFLICT', 'Há oposição vigente para este contato.');
    await query(
      conn,
      `INSERT INTO app_agenda_reminder_permissions (contact_link_id,allowed,origin,actor_id)
       VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE allowed=VALUES(allowed),origin=VALUES(origin),actor_id=VALUES(actor_id),revision=revision+1`,
      [destination.linkId, input.allowed, input.origin, actor.id],
    );
    await audit(
      conn,
      actor,
      input.allowed ? 'reminder.permission_granted' : 'reminder.permission_revoked',
      destination.linkId,
    );
    return (await destinationState(conn, destination)).state;
  });
}

async function recordOpposition(db, actor, input) {
  return changeDestination(db, actor, input, async (conn, destination) => {
    const result = await query(
      conn,
      'INSERT IGNORE INTO app_agenda_reminder_opposition (contact_id,actor_id) VALUES (?,?)',
      [destination.contactId, actor.id],
    );
    if (result.affectedRows)
      await audit(conn, actor, 'reminder.opposition_recorded', destination.contactId);
    return 'opposed';
  });
}

module.exports = {
  configure,
  readPolicy,
  setPermission,
  recordOpposition,
  lockDestination,
  destinationState,
  template,
};
