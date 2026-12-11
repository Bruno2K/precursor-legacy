'use strict';
const { randomUUID } = require('node:crypto');
const { query, transaction } = require('../../../platform/database');
const { fail } = require('../../../platform/security');
const { Temporal } = require('@js-temporal/polyfill');
const { lockPatient } = require('../../patients');
const { authorize, audit, id, requireTimeZone } = require('../repository');
const { date, dateAt } = require('../clock');
const { readPolicy } = require('../reminders/policy');
const { scopeContext, contactState } = require('./scope');

const options = { readCommitted: true };

async function changeState(conn, task, state) {
  if (task.state === state) return;
  await query(conn, 'UPDATE app_agenda_recovery_tasks SET state=? WHERE id=?', [state, task.id]);
  await query(
    conn,
    'INSERT INTO app_agenda_recovery_task_events (task_id,state,due_date) VALUES (?,?,?)',
    [task.id, state, task.due_date],
  );
}

async function createTask(conn, task, state) {
  await query(
    conn,
    `INSERT INTO app_agenda_recovery_tasks (id,patient_id,context_id,booking_id,kind,due_date,state)
     VALUES (?,?,?,?,?,?,?)`,
    [task.id, task.patient_id, task.context_id, task.booking_id, task.kind, task.due_date, state],
  );
  await query(
    conn,
    'INSERT INTO app_agenda_recovery_task_events (task_id,state,due_date) VALUES (?,?,?)',
    [task.id, state, task.due_date],
  );
}

async function hasRebooking(conn, patientId, now) {
  const [found] = await query(
    conn,
    'SELECT id FROM app_agenda_bookings WHERE patient_id=? AND status=? AND start_ms>? LIMIT 1',
    [patientId, 'scheduled', now],
  );
  return Boolean(found);
}

async function syncAttendance(conn, booking, status) {
  const [task] = await query(
    conn,
    `SELECT id,state,DATE_FORMAT(due_date,'%Y-%m-%d') AS due_date
     FROM app_agenda_recovery_tasks WHERE booking_id=? FOR UPDATE`,
    [booking.id],
  );
  if (status !== 'no_show') {
    if (task) await changeState(conn, task, 'corrected');
    return;
  }
  const now = Date.now();
  const state = (await hasRebooking(conn, booking.patient_id, now)) ? 'rebooked' : 'open';
  if (task) return changeState(conn, task, state);
  const zone = await requireTimeZone(conn);
  await createTask(
    conn,
    {
      id: randomUUID(),
      patient_id: booking.patient_id,
      context_id: booking.context_id,
      booking_id: booking.id,
      kind: 'no_show',
      due_date: dateAt(now, zone).toString(),
    },
    state,
  );
}

async function suppressAfterRebooking(conn, patientId) {
  const rows = await query(
    conn,
    `SELECT id,state,DATE_FORMAT(due_date,'%Y-%m-%d') AS due_date
     FROM app_agenda_recovery_tasks
     WHERE patient_id=? AND state='open' AND kind='no_show' ORDER BY id FOR UPDATE`,
    [patientId],
  );
  for (const row of rows) await changeState(conn, row, 'rebooked');
}

async function schedule(db, actor, input) {
  authorize(actor);
  const dueDate = date(input?.dueDate).toString();
  const taskId = id(input?.operationId);
  return transaction(
    db,
    async (conn) => {
      const context = await scopeContext(conn, actor, input.contextId);
      if (!context.destination) throw fail('CONFLICT', 'Confirme o vínculo atual do paciente.');
      const [existing] = await query(
        conn,
        `SELECT context_id,kind,DATE_FORMAT(due_date,'%Y-%m-%d') AS due_date
       FROM app_agenda_recovery_tasks WHERE id=? FOR UPDATE`,
        [taskId],
      );
      if (existing) {
        if (
          existing.context_id === context.id &&
          existing.due_date === dueDate &&
          existing.kind === 'follow_up'
        )
          return { id: taskId };
        throw fail('CONFLICT', 'Atualize a programação de retorno e tente novamente.');
      }
      const zone = await requireTimeZone(conn);
      if (dueDate < dateAt(Date.now(), zone).toString())
        throw fail('VALIDATION', 'Programe o retorno para hoje ou uma data futura da clínica.');
      const [duplicate] = await query(
        conn,
        `SELECT id FROM app_agenda_recovery_tasks
       WHERE patient_id=? AND kind='follow_up' AND due_date=? AND state='open' LIMIT 1`,
        [context.patient_id, dueDate],
      );
      if (duplicate) throw fail('CONFLICT', 'Já existe um retorno aberto para esta data.');
      await createTask(
        conn,
        {
          id: taskId,
          patient_id: context.patient_id,
          context_id: context.id,
          booking_id: null,
          kind: 'follow_up',
          due_date: dueDate,
        },
        'open',
      );
      await audit(conn, actor, 'agenda.follow_up_scheduled', taskId);
      return { id: taskId };
    },
    options,
  );
}

function withinWindow(policy, zone, now) {
  const local = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone);
  const minute = local.hour * 60 + local.minute;
  return minute >= policy.windowStart && minute < policy.windowEnd;
}

async function contactDecision(conn, destination, zone, now) {
  const policy = await readPolicy(conn, true);
  const state = await contactState(conn, destination);
  if (state !== 'allowed') return state;
  if (policy.paused) return 'paused';
  return withinWindow(policy, zone, now) ? 'ready' : 'outside_window';
}

async function handle(db, actor, taskId, input) {
  authorize(actor);
  if (!['preview', 'complete', 'cancel'].includes(input?.action))
    throw fail('VALIDATION', 'Selecione a ação da tarefa.');
  return transaction(
    db,
    async (conn) => {
      const [snapshot] = await query(
        conn,
        `SELECT t.context_id,t.patient_id,b.created_by
       FROM app_agenda_recovery_tasks t LEFT JOIN app_agenda_bookings b ON b.id=t.booking_id
       WHERE t.id=?`,
        [id(taskId)],
      );
      if (!snapshot) throw fail('NOT_FOUND', 'Tarefa indisponível.');
      let destination;
      if (snapshot.context_id) {
        ({ destination } = await scopeContext(conn, actor, snapshot.context_id));
      } else if (Number(actor.perfil) === 3 && snapshot.created_by !== actor.id) {
        throw fail('FORBIDDEN');
      }
      await lockPatient(conn, snapshot.patient_id);
      const [task] = await query(
        conn,
        `SELECT id,kind,state,DATE_FORMAT(due_date,'%Y-%m-%d') AS due_date
       FROM app_agenda_recovery_tasks WHERE id=? FOR UPDATE`,
        [taskId],
      );
      if (task.state !== 'open') return { state: task.state };
      if (input.action === 'cancel') {
        await changeState(conn, task, 'cancelled');
        await audit(conn, actor, 'agenda.recovery_task_cancelled', task.id);
        return { state: 'cancelled' };
      }
      const now = Date.now();
      if (task.kind === 'no_show' && (await hasRebooking(conn, snapshot.patient_id, now))) {
        await changeState(conn, task, 'rebooked');
        return { state: 'rebooked' };
      }
      const zone = await requireTimeZone(conn);
      if (task.due_date > dateAt(now, zone).toString()) return { state: 'not_due' };
      const state = await contactDecision(conn, destination, zone, now);
      if (state !== 'ready' || input.action === 'preview') return { state };
      if (input.reviewed !== true)
        throw fail('VALIDATION', 'Confirme a conferência do canal e da identidade.');
      await changeState(conn, task, 'completed');
      await audit(conn, actor, 'agenda.recovery_task_completed', task.id);
      return { state: 'completed' };
    },
    options,
  );
}

module.exports = { syncAttendance, suppressAfterRebooking, schedule, handle, contactDecision };
