'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: pause } = require('node:timers/promises');
const path = require('node:path');
const { readFile } = require('node:fs/promises');
const mysql = require('mysql');
const { query } = require('../src/platform/database');
const { tokenHash } = require('../src/platform/security');
const runner = require('../database/migration-runner');
const { assertCompatible } = require('../database/preflight');
const agenda = require('../src/modules/agenda');
const { prepare, runSimulator, policy } = agenda.reminders;
const { deliverOutbox } = require('../src/modules/messaging/delivery');

const port = Number(process.env.PREC302_MARIADB_PORT || 0);
const root = path.resolve(__dirname, '..');
const fixtureConfig = {
  host: '127.0.0.1',
  port,
  user: 'root',
  database: 'prec302_fixture',
  charset: 'utf8mb4',
  multipleStatements: true,
};
const upcoming = new Date();
upcoming.setUTCDate(upcoming.getUTCDate() + 8 - upcoming.getUTCDay());
upcoming.setUTCHours(13, 0, 0, 0);
const due = upcoming.getTime();
const start = due + 60 * 60_000;
const supervisor = { id: randomUUID(), perfil: 2 };
const operator = { id: randomUUID(), perfil: 3 };
const phone = '12025550100';

test('Dispatcher de lembretes exige o simulador com envios externos desabilitados', async () => {
  await assert.rejects(runSimulator(null), { code: 'FORBIDDEN' });
});

test(
  'PREC-301–303 em MariaDB: autorização, despacho recuperável e respostas por revisão',
  { skip: !port && 'Use uma base MariaDB vazia, local e descartável.', timeout: 30_000 },
  async (t) => {
    const db = mysql.createPool(fixtureConfig);
    t.after(
      () => new Promise((resolve, reject) => db.end((err) => (err ? reject(err) : resolve()))),
    );
    const ddl = mysql.createConnection(fixtureConfig);
    t.after(() => new Promise((resolve) => ddl.end(resolve)));
    assert.deepEqual(await query(ddl, 'SHOW TABLES'), []);
    await query(ddl, await readFile(path.join(root, 'database/schema.sql'), 'utf8'));
    const migrations = runner.loadMigrations(path.join(root, 'database/migrations'));
    await runner.migrate(
      ddl,
      migrations.filter((entry) => entry.filename <= '010_reservation_lifecycle.sql'),
    );
    const initialLedger = await runner.history(ddl);
    assert.deepEqual(await runner.migrate(ddl, migrations), [
      '011_agenda_reminder_policy.sql',
      '012_agenda_reminder_jobs.sql',
      '013_agenda_reminder_responses.sql',
      '014_agenda_pilot_queue.sql',
      '015_agenda_recovery.sql',
      '016_agenda_indicators.sql',
      '017_inbox_journeys.sql',
      '018_professional_access.sql',
    ]);
    assert.deepEqual((await runner.history(ddl)).slice(0, initialLedger.length), initialLedger);
    assert.deepEqual(await runner.migrate(ddl, migrations), []);
    assert.equal((await assertCompatible(db)).compatible, true);

    const professional = randomUUID();
    const service = randomUUID();
    const contact = randomUUID();
    await query(db, "UPDATE app_agenda_settings SET time_zone='America/Sao_Paulo' WHERE id=1");
    await query(
      db,
      "INSERT INTO app_agenda_professionals (id,display_name) VALUES (?,'Pessoa Fictícia')",
      [professional],
    );
    await query(
      db,
      "INSERT INTO app_agenda_services (id,professional_id,display_name,duration_minutes) VALUES (?,?,'Agenda fictícia',30)",
      [service, professional],
    );
    await query(db, 'INSERT INTO app_patient_contacts (id,mobile) VALUES (?,?)', [contact, phone]);
    await query(
      db,
      'INSERT INTO app_agenda_hours (professional_id,weekday,start_minute,end_minute) VALUES (?,1,540,960)',
      [professional],
    );

    const sessionId = randomUUID();
    await query(db, 'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname) VALUES (?,?,?,?)', [
      sessionId,
      phone,
      operator.id,
      'Recepção fictícia',
    ]);
    async function identity({ contactId = contact, session = sessionId } = {}) {
      const patient = randomUUID();
      const link = randomUUID();
      const contextId = randomUUID();
      await query(
        db,
        "INSERT INTO app_patients (id,display_name) VALUES (?,'Identidade fictícia')",
        [patient],
      );
      await query(
        db,
        `INSERT INTO app_patient_contact_links (id,patient_id,contact_id,relationship,scope,verified_by)
        VALUES (?,?,?,'representative','administrative_scheduling',?)`,
        [link, patient, contactId, supervisor.id],
      );
      await query(
        db,
        `INSERT INTO app_conversation_patient_contexts
        (id,session_id,patient_id,contact_link_id,created_patient,resolved_by) VALUES (?,?,?,?,1,?)`,
        [contextId, session, patient, link, supervisor.id],
      );
      return { sessionId: session, contextId, patient, reviewed: true, origin: 'in_person' };
    }
    const a = await identity();
    const b = await identity();

    async function reservation(person, linked = true) {
      const id = randomUUID();
      await query(
        db,
        `INSERT INTO app_agenda_bookings
        (id,operation_id,operation_hash,professional_id,service_id,patient_id,session_id,context_id,duration_minutes,start_ms,end_ms,created_by)
        VALUES (?,?,?,?,?,?,?,?,30,?,?,?)`,
        [
          id,
          randomUUID(),
          'a'.repeat(64),
          professional,
          service,
          person.patient,
          linked ? person.sessionId : null,
          linked ? person.contextId : null,
          start,
          start + 30 * 60_000,
          operator.id,
        ],
      );
      return id;
    }
    async function schedule(person, linked = true) {
      const booking = await reservation(person, linked);
      const result = await prepare(db, { bookingId: booking, revision: 1, now: due - 30_000 });
      return { booking, ...result };
    }
    const configure = async (change) =>
      policy.configure(db, supervisor, { ...(await policy.readPolicy(db)), ...change });
    const allow = (person, allowed = true) =>
      policy.setPermission(db, supervisor, { ...person, allowed });

    assert.equal((await schedule(a)).code, 'PILOT_PAUSED');
    await assert.rejects(policy.setPermission(db, operator, { ...a, allowed: true }), {
      code: 'FORBIDDEN',
    });
    await assert.rejects(
      policy.setPermission(db, supervisor, { ...a, reviewed: false, allowed: true }),
      { code: 'VALIDATION' },
    );
    await configure({ paused: false, leadMinutes: 60, windowStart: 540, windowEnd: 1080 });
    assert.equal((await schedule(a, false)).code, 'VERIFIED_LINK_REQUIRED');
    assert.equal((await schedule(a)).code, 'PERMISSION_REQUIRED');
    await allow(a);
    await allow(b);

    const revoked = await schedule(a);
    const regranted = await schedule(b);
    const stale = await schedule(a);
    const suppressed = await schedule(a);
    await allow(a, false);
    await allow(b, false);
    await allow(b);
    assert.equal(
      (
        await agenda.reschedule(db, operator, stale.booking, {
          revision: 1,
          startMs: start + 60 * 60_000,
        })
      ).revision,
      2,
    );
    assert.equal(
      (
        await agenda.cancel(db, operator, suppressed.booking, {
          revision: 1,
          reason: 'patient_request',
        })
      ).status,
      'cancelled',
    );
    const localFlag = process.env.LOCAL_TEST_MODE;
    const sendsFlag = process.env.ENABLE_PROVIDER_SENDS;
    t.after(() => {
      for (const [key, value] of [
        ['LOCAL_TEST_MODE', localFlag],
        ['ENABLE_PROVIDER_SENDS', sendsFlag],
      ]) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    process.env.LOCAL_TEST_MODE = 'true';
    process.env.ENABLE_PROVIDER_SENDS = 'false';

    const calls = [];
    const transport = {
      simulated: true,
      templateApproved: true,
      channelWindowOpen: true,
      send(message) {
        calls.push(message);
        return { state: 'accepted', providerId: 'fake:' + message.messageId };
      },
    };
    const run = (change = {}, at = due) =>
      runSimulator(db, { transport: { ...transport, ...change }, now: () => at, timeoutMs: 30 });
    async function state(job) {
      const [row] = await query(
        db,
        'SELECT state,error_code,provider_id FROM app_outbox WHERE id=?',
        [job.id],
      );
      return [row.state, row.error_code, row.provider_id];
    }
    await run({}, due - 1);
    assert.deepEqual(await state(stale), ['suppressed', 'STALE_BOOKING', null]);
    assert.deepEqual(await state(suppressed), ['suppressed', 'STALE_BOOKING', null]);
    await run();
    assert.deepEqual(await state(revoked), ['suppressed', 'PERMISSION_REQUIRED', null]);
    assert.deepEqual(await state(regranted), ['suppressed', 'PERMISSION_CHANGED', null]);
    assert.equal(calls.length, 0);

    const accepted = await schedule(b);
    const repeats = await Promise.all(
      [1, 2].map(() => prepare(db, { bookingId: accepted.booking, revision: 1, now: due })),
    );
    assert.deepEqual(
      repeats.map((entry) => entry.id),
      [accepted.id, accepted.id],
    );
    process.env.ENABLE_PROVIDER_SENDS = 'true';
    await deliverOutbox(db, () => {
      assert.fail('worker legado recebeu lembrete');
    });
    process.env.ENABLE_PROVIDER_SENDS = 'false';
    assert.equal((await state(accepted))[0], 'pending');
    await run();
    await run();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].mobile, phone);
    assert.doesNotMatch(calls[0].template.text, /Identidade fictícia|2030|12025550100/);
    assert.deepEqual(await state(accepted), ['accepted', null, 'fake:' + accepted.id]);
    const [persisted] = await query(db, 'SELECT payload FROM app_outbox WHERE id=?', [accepted.id]);
    assert.deepEqual(JSON.parse(persisted.payload), { bookingId: accepted.booking, revision: 1 });

    const noTemplate = await schedule(b);
    await run({ templateApproved: false });
    assert.deepEqual(await state(noTemplate), ['suppressed', 'TEMPLATE_NOT_APPROVED', null]);
    const noChannel = await schedule(b);
    await run({ channelWindowOpen: false });
    assert.deepEqual(await state(noChannel), ['suppressed', 'CHANNEL_WINDOW_CLOSED', null]);
    await configure({ windowStart: 660 });
    const outsideWindow = await schedule(b);
    await run();
    assert.deepEqual(await state(outsideWindow), ['suppressed', 'CLINIC_WINDOW_CLOSED', null]);
    await configure({ windowStart: 540 });
    const paused = await schedule(b);
    await configure({ paused: true });
    await run();
    assert.deepEqual(await state(paused), ['suppressed', 'PILOT_PAUSED', null]);
    await configure({ paused: false });

    const rejected = await schedule(b);
    await run({ send: () => ({ state: 'rejected' }) });
    assert.deepEqual(await state(rejected), ['failed', 'TRANSPORT_REJECTED', null]);

    const concurrent = await schedule(b);
    const entered = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const dispatch = runSimulator(db, {
      transport: {
        ...transport,
        send() {
          entered.resolve();
          return finish.promise;
        },
      },
      now: () => due,
    });
    await entered.promise;
    let pausedDuringDispatch = false;
    const pausing = configure({ paused: true }).then(() => {
      pausedDuringDispatch = true;
    });
    await pause(20);
    const blockedByDispatch = !pausedDuringDispatch;
    finish.resolve({ state: 'accepted', providerId: 'fake:concurrent' });
    await Promise.all([dispatch, pausing]);
    assert.equal(blockedByDispatch, true);
    assert.deepEqual(await state(concurrent), ['accepted', null, 'fake:concurrent']);
    await configure({ paused: false });

    const timeout = await schedule(b);
    let timeoutAttempts = 0;
    await run({
      send() {
        timeoutAttempts++;
        return new Promise(() => {});
      },
    });
    assert.deepEqual(await state(timeout), ['uncertain', 'TRANSPORT_OUTCOME_UNKNOWN', null]);
    await run();
    assert.equal(timeoutAttempts, 1);
    assert.equal(calls.length, 1);

    const interrupted = await schedule(b);
    await assert.rejects(
      promisify(execFile)(
        process.execPath,
        [
          '-e',
          `
        const db = require('mysql').createPool(${JSON.stringify(fixtureConfig)});
        require('./src/modules/agenda').reminders.runSimulator(db, {
          now: () => ${due},
          transport: { simulated:true, templateApproved:true, channelWindowOpen:true, send(){process.exit(23)} }
        }).catch(() => process.exit(2));
      `,
        ],
        {
          cwd: root,
          env: { PATH: process.env.PATH, LOCAL_TEST_MODE: 'true', ENABLE_PROVIDER_SENDS: 'false' },
        },
      ),
      { code: 23 },
    );
    assert.deepEqual(await state(interrupted), ['sending', null, null]);
    await run();
    assert.deepEqual(await state(interrupted), ['uncertain', 'INTERRUPTED', null]);
    assert.equal(calls.length, 1);

    const expiredLink = await identity();
    await allow(expiredLink);
    const needsLink = await schedule(expiredLink);
    await query(
      db,
      'UPDATE app_conversation_patient_contexts SET retired_at=CURRENT_TIMESTAMP WHERE id=?',
      [expiredLink.contextId],
    );
    await run();
    assert.deepEqual(await state(needsLink), ['suppressed', 'VERIFIED_LINK_REQUIRED', null]);

    await allow(a);
    const opposed = await schedule(a);
    const alsoOpposed = await schedule(b);
    assert.equal(await policy.recordOpposition(db, supervisor, b), 'opposed');
    await run();
    assert.deepEqual(await state(opposed), ['suppressed', 'OPPOSED', null]);
    assert.deepEqual(await state(alsoOpposed), ['suppressed', 'OPPOSED', null]);
    assert.equal(calls.length, 1);
    await assert.rejects(allow(a), { code: 'CONFLICT' });

    const sender = '12025550101';
    const clinic = '12025550102';
    const responseContact = randomUUID();
    const responseSession = randomUUID();
    await query(db, 'INSERT INTO app_patient_contacts (id,mobile) VALUES (?,?)', [
      responseContact,
      sender,
    ]);
    await query(db, 'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname) VALUES (?,?,?,?)', [
      responseSession,
      sender,
      operator.id,
      'Recepção fictícia',
    ]);
    const person = await identity({ contactId: responseContact, session: responseSession });
    await allow(person);
    const appointment = await schedule(person);
    const receive = agenda.reminders.createResponseSimulator(db, { now: () => due + 5000 });
    const reply = {
      eventId: 'synthetic-1',
      clinicMobile: clinic,
      channel: 'simulated',
      senderMobile: sender,
      reference: 'fake:' + appointment.id,
      occurredMs: due + 100,
      simulatedAuthenticity: true,
      intent: 'confirm',
    };
    const early = await receive({ ...reply, eventId: 'early' });
    assert.equal(early.code, 'REFERENCE_NOT_FOUND');
    await run({ clinicMobile: clinic });
    assert.deepEqual(await receive({ ...reply, eventId: 'early' }), early);
    for (const [name, change, code] of [
      ['before-acceptance', { occurredMs: due - 1 }, 'RESPONSE_OUT_OF_ORDER'],
      ['future', { occurredMs: due + 5001 }, 'RESPONSE_OUT_OF_ORDER'],
      ['clinic', { clinicMobile: phone }, 'REFERENCE_NOT_FOUND'],
      ['channel', { channel: 'other' }, 'CHANNEL_MISMATCH'],
      ['sender', { senderMobile: phone }, 'SENDER_MISMATCH'],
      ['ref-required', { reference: null }, 'REFERENCE_REQUIRED'],
    ]) {
      const response = await receive({ ...reply, ...change, eventId: name });
      assert.deepEqual([response.disposition, response.code], ['review_required', code]);
    }
    assert.equal(
      (await receive({ ...reply, simulatedAuthenticity: false })).code,
      'AUTHENTICITY_REQUIRED',
    );
    assert.equal(
      (await agenda.readBooking(db, operator, appointment.booking)).confirmationStatus,
      'pending',
    );
    for (const intent of ['cancel', 'reschedule']) {
      const task = await receive({ ...reply, eventId: 'synthetic-' + intent, intent });
      assert.equal(task.disposition, 'action_required');
      assert.equal(
        (await agenda.readBooking(db, operator, appointment.booking)).status,
        'scheduled',
      );
    }
    await query(db, 'INSERT INTO app_receipts (account,provider_id,ack) VALUES (?,?,3)', [
      'simulated',
      reply.reference,
    ]);
    assert.equal(
      (await agenda.readBooking(db, operator, appointment.booking)).confirmationStatus,
      'pending',
    );

    const deliveries = await Promise.all([receive(reply), receive(reply)]);
    assert.deepEqual(deliveries[0], deliveries[1]);
    assert.equal(deliveries[0].disposition, 'confirmed');
    assert.equal(
      (await receive({ ...reply, eventId: 'synthetic-reconfirm' })).disposition,
      'already_confirmed',
    );
    assert.equal(
      (await agenda.readBooking(db, operator, appointment.booking)).confirmationStatus,
      'confirmed',
    );
    assert.equal((await state(appointment))[0], 'accepted');
    assert.equal(
      (
        await agenda.reschedule(db, operator, appointment.booking, {
          revision: 1,
          startMs: start + 120 * 60_000,
        })
      ).revision,
      2,
    );
    assert.equal((await receive({ ...reply, eventId: 'synthetic-stale' })).code, 'STALE_BOOKING');
    assert.equal(
      (await agenda.readBooking(db, operator, appointment.booking)).confirmationStatus,
      'pending',
    );

    const secondBooking = await schedule(person);
    await run({ clinicMobile: clinic });
    const conflictingPatient = await identity({
      contactId: responseContact,
      session: responseSession,
    });
    const sharedResponse = { ...reply, reference: 'fake:' + secondBooking.id };
    assert.equal((await receive({ ...sharedResponse, eventId: 'shared' })).code, 'SHARED_CONTACT');
    await query(
      db,
      'UPDATE app_conversation_patient_contexts SET retired_at=CURRENT_TIMESTAMP WHERE id=?',
      [person.contextId],
    );
    assert.equal(
      (await receive({ ...sharedResponse, eventId: 'link-changed' })).code,
      'LINK_CHANGED',
    );
    await allow(conflictingPatient);
    const thirdBooking = await schedule(conflictingPatient);
    await run({
      clinicMobile: clinic,
      send: () => ({ state: 'accepted', providerId: sharedResponse.reference }),
    });
    assert.equal(
      (await receive({ ...sharedResponse, eventId: 'two-appointments' })).code,
      'AMBIGUOUS_REFERENCE',
    );
    assert.equal(
      (await agenda.readBooking(db, operator, thirdBooking.booking)).confirmationStatus,
      'pending',
    );

    async function session(actor) {
      const token = randomBytes(32).toString('hex');
      await query(
        db,
        "INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,'Equipe fictícia',?,'fixture',3)",
        [actor.id, actor.id.slice(0, 16)],
      );
      await query(
        db,
        'INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))',
        [tokenHash(token), actor.id],
      );
      return 'lm_session=' + token;
    }
    const authorized = await session(operator);
    const unauthorized = await session({ id: randomUUID() });
    const runtime = require('../app').createRuntime({ database: db });
    t.after(() => runtime.stop());
    await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    const origins = process.env.ALLOWED_ORIGINS;
    process.env.ALLOWED_ORIGINS = origin;
    t.after(() => {
      if (origins === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = origins;
    });
    function manual(cookie, options = {}) {
      return fetch(origin + '/api/agenda/bookings/' + thirdBooking.booking + '/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: options.origin ?? origin,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify({ revision: options.revision ?? 1, reviewed: true }),
      });
    }
    assert.equal((await manual()).status, 401);
    assert.equal((await manual(unauthorized)).status, 403);
    assert.equal((await manual(authorized, { origin: 'http://127.0.0.1:1' })).status, 403);
    assert.equal((await manual(authorized, { revision: 2 })).status, 409);
    assert.equal((await manual(authorized)).status, 200);
    assert.equal((await manual(authorized)).status, 200);
    const confirmed = await agenda.readBooking(db, operator, thirdBooking.booking);
    assert.equal(confirmed.confirmationStatus, 'confirmed');
    assert.equal(confirmed.status, 'scheduled');
    const counts = await query(
      db,
      'SELECT COUNT(*) AS total FROM app_agenda_booking_confirmations WHERE booking_id IN (?,?)',
      [appointment.booking, thirdBooking.booking],
    );
    assert.equal(counts[0].total, 2);
    const audits = await query(
      db,
      "SELECT actor_id FROM app_audit WHERE resource_id=? AND action='agenda.booking_confirmed_manually'",
      [thirdBooking.booking],
    );
    assert.deepEqual(
      audits.map((row) => row.actor_id),
      [operator.id],
    );
  },
);
