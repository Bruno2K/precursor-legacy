'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql');
const { query } = require('../src/platform/database');
const { tokenHash } = require('../src/platform/security');
const runner = require('../database/migration-runner');
const { assertCompatible } = require('../database/preflight');
const agenda = require('../src/modules/agenda');
const patients = require('../src/modules/patients');
const messaging = require('../src/modules/messaging');
const clock = require('../src/modules/agenda/clock');
const {
  businessMinutes,
  describeResponse,
} = require('../src/modules/agenda/indicators/response-time');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.PREC5_MARIADB_PORT || 0);
const zone = 'America/Sao_Paulo';
const working = JSON.stringify({
  zone,
  hours: Array.from({ length: 7 }, (_, i) => ({
    weekday: i + 1,
    startMinute: 480,
    endMinute: 1020,
  })),
  holidays: ['2026-12-10'],
});

test('minutos de trabalho usam o fuso, feriados e revisões observadas do expediente', () => {
  const local = (value) => clock.blockInstant(value, zone);
  const from = local('2026-12-09T16:30');
  const to = local('2026-12-11T08:15');
  assert.equal(businessMinutes(working, from, to), 45);
  const rows = [
    { at: from, humanMs: to, automatic: 1, calendar: working },
    { at: from, humanMs: null, automatic: 2, calendar: working },
    { at: from, humanMs: to, automatic: 0, calendar: null },
  ];
  const suspension = JSON.stringify({ ...JSON.parse(working), closed: true });
  const result = describeResponse(rows, [
    { at: local('2026-12-09T16:45'), calendar: suspension },
    { at: local('2026-12-11T08:05'), calendar: working },
  ]);
  assert.deepEqual(result, {
    numerator: 2,
    denominator: 3,
    awaiting: 1,
    automatic: 3,
    timed: 1,
    withoutCalendar: 1,
    median: 25,
    p90: 25,
  });
  const dst = JSON.stringify({
    zone: 'America/New_York',
    hours: [{ weekday: 7, startMinute: 60, endMinute: 240 }],
    holidays: [],
  });
  assert.equal(
    businessMinutes(dst, Date.parse('2026-03-08T05:00:00Z'), Date.parse('2026-03-08T10:00:00Z')),
    120,
  );
});

test(
  'PREC-501–503 em MariaDB e HTTP com perfis e coortes sintéticas',
  {
    skip: !port && 'Requer MariaDB descartável (PREC5_MARIADB_PORT).',
    timeout: 90_000,
  },
  async (t) => {
    const config = {
      host: '127.0.0.1',
      port,
      database: 'prec5_fixture',
      user: 'prec5_fixture',
      password: 'prec5-local-test',
      timezone: 'Z',
      charset: 'utf8mb4',
      multipleStatements: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
    };
    const db = mysql.createPool(config);
    const ddl = mysql.createConnection(config);
    let runtime;
    t.after(async () => {
      if (runtime) await new Promise((resolve) => runtime.io.close(resolve));
      await new Promise((resolve) => db.end(resolve));
      await new Promise((resolve) => ddl.end(resolve));
    });
    Object.assign(process.env, {
      LOCAL_TEST_MODE: 'true',
      ENABLE_PROVIDER_SENDS: 'false',
      MESSAGING_PROVIDER: 'otima',
      OTIMA_TEXT_URL: 'http://127.0.0.1:9/disabled',
    });
    assert.deepEqual(
      await query(ddl, 'SHOW TABLES'),
      [],
      'Use somente uma base descartável vazia.',
    );
    await query(ddl, await readFile(path.join(root, 'database/schema.sql'), 'utf8'));
    const migrations = runner.loadMigrations(path.join(root, 'database/migrations'));
    const through015 = migrations.filter(({ filename }) => filename <= '015_agenda_recovery.sql');
    await runner.migrate(ddl, through015);
    await assert.rejects(assertCompatible(db));
    const ledger = await runner.history(ddl);
    assert.equal(ledger.at(-1).filename, '015_agenda_recovery.sql');

    async function account(name, perfil) {
      const actor = {
        id: randomUUID(),
        token: randomBytes(32).toString('hex'),
        perfil,
        name,
        nome: name,
      };
      await query(
        db,
        'INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,?)',
        [actor.id, name, actor.id.slice(0, 18), 'fixture-unused', perfil],
      );
      await query(
        db,
        'INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
        [tokenHash(actor.token), actor.id],
      );
      return actor;
    }
    const manager = await account('Gestão sintética', 1);
    const owner = await account('Recepção Azul', 3);
    const other = await account('Recepção Verde', 3);
    async function conversation(actor, phone, name) {
      const sessionId = randomUUID();
      await query(
        db,
        'INSERT INTO tab_atendein (sessionid,mobile,name,fkto,fkname) VALUES (?,?,?,?,?)',
        [sessionId, phone, name, actor.id, actor.name],
      );
      const context = await patients.resolveContext(db, manager, {
        sessionId,
        contextId: randomUUID(),
        expectedMobile: phone,
        displayName: name,
        relationship: 'self',
        reviewed: true,
      });
      return { ...context, sessionId, actor };
    }
    const person = await conversation(owner, '10005001', 'Paciente sintético A');
    const privatePerson = await conversation(other, '10005002', 'Paciente sintético B');

    await agenda.configureZone(db, manager, { timeZone: zone });
    const professional = await agenda.createProfessional(db, manager, {
      displayName: 'Profissional Azul',
    });
    const secondProfessional = await agenda.createProfessional(db, manager, {
      displayName: 'Profissional Verde',
    });
    const first = randomUUID(),
      second = randomUUID(),
      third = randomUUID();
    await query(
      db,
      'INSERT INTO app_agenda_services (id,professional_id,display_name,duration_minutes) VALUES ?',
      [
        [
          [first, professional.id, 'Avaliação Azul', 30],
          [second, professional.id, 'Retorno Azul', 45],
          [third, secondProfessional.id, 'Avaliação Verde', 30],
        ],
      ],
    );
    await query(db, 'INSERT INTO app_quick_replies (user_id,position,message) VALUES (?,?,?)', [
      owner.id,
      1,
      'Preferência de teste existente',
    ]);
    const today = clock.dateAt(Date.now(), zone);
    const localDate = (offset) => today.add({ days: offset }).toString();
    const at = (offset, time = '08:00') => clock.blockInstant(localDate(offset) + 'T' + time, zone);
    const stamp = (offset, time) => new Date(at(offset, time));
    async function booking({
      who = person,
      start,
      made,
      service = first,
      request = null,
      status = 'scheduled',
      revision = 1,
    }) {
      const id = randomUUID();
      await query(
        db,
        `INSERT INTO app_agenda_bookings
      (id,operation_id,operation_hash,professional_id,service_id,patient_id,session_id,context_id,request_id,
        duration_minutes,start_ms,end_ms,created_by,created_at,status,revision)
      VALUES (?,?,?,?,?,?,?,?,?,30,?,?,?,?,?,?)`,
        [
          id,
          randomUUID(),
          'a'.repeat(64),
          service === third ? secondProfessional.id : professional.id,
          service,
          who.patientId,
          who.sessionId,
          who.contextId,
          request,
          start,
          start + 30 * clock.minuteMs,
          who.actor.id,
          made,
          status,
          revision,
        ],
      );
      return id;
    }
    async function request(who, intent, offset, outcome = null) {
      const id = randomUUID();
      await query(
        db,
        `INSERT INTO app_attendance_requests
      (id,session_id,context_id,operation_id,operation_hash,intent,state,outcome,next_action,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          who.sessionId,
          who.contextId,
          randomUUID(),
          'b'.repeat(64),
          intent,
          outcome ? 'cancelled' : 'open',
          outcome,
          outcome ? 'none' : 'work_request',
          stamp(offset),
          stamp(offset),
        ],
      );
      return id;
    }
    async function event(id, revision, action, before, after, from, to, recorded) {
      await query(
        db,
        `INSERT INTO app_agenda_booking_events
      (booking_id,revision,action,previous_status,status,previous_start_ms,previous_end_ms,
       start_ms,end_ms,actor_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          revision,
          action,
          before,
          after,
          from,
          from + 30 * clock.minuteMs,
          to,
          to + 30 * clock.minuteMs,
          manager.id,
          recorded,
        ],
      );
    }

    const existing = await booking({ start: at(-2, '10:00'), made: stamp(-12) });
    const original = await query(db, 'SELECT * FROM app_agenda_bookings');
    const priorPreferences = await query(db, 'SELECT * FROM app_quick_replies');
    const throughIndicators = migrations.filter(({ filename }) => filename < '017');
    assert.deepEqual(await runner.migrate(ddl, throughIndicators), ['016_agenda_indicators.sql']);
    assert.deepEqual(await runner.migrate(ddl, throughIndicators), []);
    assert.deepEqual((await runner.history(ddl)).slice(0, -1), ledger);
    await runner.migrate(ddl, migrations);
    assert.deepEqual(await query(db, 'SELECT * FROM app_agenda_bookings'), original);
    assert.deepEqual(await query(db, 'SELECT * FROM app_quick_replies'), priorPreferences);
    assert.equal((await assertCompatible(db)).compatible, true);
    // Set the fixture's source deployment dates before its synthetic observations.
    await query(db, "UPDATE app_schema_migrations SET applied_at=? WHERE filename<'016'", [
      stamp(-28),
    ]);

    const converted = await request(person, 'first_appointment', -12);
    const ignoredDuplicate = await request(person, 'first_appointment', -12, 'duplicate');
    const pendingRequest = await request(privatePerson, 'follow_up', -12);
    await request(person, 'follow_up', -2);
    await request(person, 'reschedule', -10);
    const originalSlot = at(-4, '11:00');
    const cancelled = await booking({
      start: originalSlot,
      made: stamp(-11),
      request: converted,
      status: 'cancelled',
      revision: 2,
    });
    await event(
      cancelled,
      2,
      'cancelled',
      'scheduled',
      'cancelled',
      originalSlot,
      originalSlot,
      stamp(-10),
    );
    const movedFrom = at(-3, '11:00'),
      movedTo = at(-2, '11:00');
    const moved = await booking({
      start: movedTo,
      made: stamp(-9),
      request: converted,
      status: 'completed',
      revision: 3,
    });
    await event(moved, 2, 'rescheduled', 'scheduled', 'scheduled', movedFrom, movedTo, stamp(-5));
    await event(
      moved,
      3,
      'completed',
      'scheduled',
      'completed',
      movedTo,
      movedTo,
      stamp(-2, '12:00'),
    );
    await query(
      db,
      `INSERT INTO app_agenda_booking_confirmations (booking_id,booking_revision,actor_id,confirmed_at)
    VALUES (?,?,?,?),(?,?,?,?)`,
      [moved, 1, manager.id, stamp(-7), moved, 2, manager.id, stamp(-4)],
    );
    const late = await booking({
      who: privatePerson,
      start: at(3, '10:00'),
      made: stamp(-3),
      service: third,
    });
    const missedSlot = at(-5, '11:00');
    const missed = await booking({
      start: missedSlot,
      made: stamp(-9),
      status: 'completed',
      revision: 3,
    });
    await event(
      missed,
      2,
      'no_show',
      'scheduled',
      'no_show',
      missedSlot,
      missedSlot,
      stamp(-5, '12:00'),
    );
    await event(
      missed,
      3,
      'attendance_corrected',
      'no_show',
      'completed',
      missedSlot,
      missedSlot,
      stamp(-1),
    );
    const lateCancelStart = at(-4, '12:00');
    const lateCancel = await booking({
      start: lateCancelStart,
      made: stamp(-8),
      status: 'cancelled',
      revision: 2,
    });
    await event(
      lateCancel,
      2,
      'cancelled',
      'scheduled',
      'cancelled',
      lateCancelStart,
      lateCancelStart,
      stamp(-4, '13:00'),
    );

    const releaseStart = at(2, '13:00');
    const released = await booking({
      start: releaseStart,
      made: stamp(-9),
      status: 'cancelled',
      revision: 2,
    });
    await event(
      released,
      2,
      'cancelled',
      'scheduled',
      'cancelled',
      releaseStart,
      releaseStart,
      stamp(-2),
    );
    const recovered = await booking({ start: releaseStart, made: stamp(-1) });
    const unofferedStart = at(2, '16:00');
    const unoffered = await booking({
      start: unofferedStart,
      made: stamp(-9),
      status: 'cancelled',
      revision: 2,
    });
    await event(
      unoffered,
      2,
      'cancelled',
      'scheduled',
      'cancelled',
      unofferedStart,
      unofferedStart,
      stamp(-2),
    );
    await query(
      db,
      'INSERT INTO app_agenda_hours (professional_id,weekday,start_minute,end_minute) VALUES ?',
      [Array.from({ length: 7 }, (_, day) => [professional.id, day + 1, 480, 1080])],
    );
    const wait = randomUUID();
    await query(
      db,
      `INSERT INTO app_agenda_wait_entries
    (id,context_id,patient_id,service_name,available_from_ms,available_until_ms,state)
    VALUES (?,?,?,'Avaliação Azul',?,?,'booked')`,
      [wait, person.contextId, person.patientId, at(2), at(3)],
    );
    for (const [state, linked] of [
      ['declined', null],
      ['accepted', recovered],
    ])
      await query(
        db,
        `INSERT INTO app_agenda_recovery_offers
      (id,wait_id,source_id,duration_minutes,expires_ms,state,booking_id,created_at)
      VALUES (?,?,?,30,?,?,?,?)`,
        [randomUUID(), wait, released, at(2, '12:30'), state, linked, stamp(-2, '12:00')],
      );

    // Exercise intake, automatic reply and a replayed human reply through the real write paths.
    const operation = messaging.availability.defaults();
    operation.schedule.enabled = true;
    operation.manual.enabled = true;
    operation.schedule.week.forEach((day) => {
      day.enabled = true;
    });
    await messaging.availability.save(db, operation, 0);
    const intakePhone = '10005003';
    const inbound = randomUUID();
    await query(
      db,
      `INSERT INTO tab_waboxappin
    (id,host,contact_uid,contact_name,contact_type,message_dir,message_type,body_text,status)
    VALUES (?,'fixture',?,'Entrada sintética','User','i','chat','Conteúdo sintético',0)`,
      [inbound, intakePhone],
    );
    await messaging.delivery.processIncoming(db, async () => {});
    await messaging.delivery.processIncoming(db, async () => {});
    const [{ queue_id: queueId }] = await query(db, 'SELECT queue_id FROM app_response_intakes');
    const reply = await query(
      db,
      "SELECT outbox_id FROM app_response_messages WHERE origin='automatic'",
    );
    assert.equal(reply.length, 1);
    const claimed = await messaging.conversations.claim(db, owner);
    const dispatch = {
      mobile: intakePhone,
      message: 'Resposta sintética',
      clientMessageId: randomUUID(),
    };
    const sent = await messaging.conversations.sendText(db, owner, dispatch);
    assert.deepEqual(await messaging.conversations.sendText(db, owner, dispatch), sent);
    assert.equal(
      await query(db, 'SELECT * FROM app_response_messages WHERE queue_id=?', [queueId]).then(
        (x) => x.length,
      ),
      2,
    );
    const [observed] = await query(
      db,
      'SELECT session_id FROM app_response_intakes WHERE queue_id=?',
      [queueId],
    );
    assert.equal(observed.session_id, claimed.sessionid);
    const fixtureCalendar = JSON.stringify({ ...JSON.parse(working), holidays: [] });
    await query(
      db,
      'UPDATE app_response_intakes SET entered_ms=?,work_calendar=? WHERE queue_id=?',
      [at(-8, '09:00'), fixtureCalendar, queueId],
    );
    await query(db, "UPDATE app_outbox SET state='accepted',finished_at=? WHERE id=?", [
      stamp(-8, '09:30'),
      sent.id,
    ]);
    await query(db, "UPDATE app_outbox SET state='accepted',finished_at=? WHERE id=?", [
      stamp(-8, '09:01'),
      reply[0].outbox_id,
    ]);
    const waitingId = randomUUID();
    await query(
      db,
      'INSERT INTO app_response_intakes (queue_id,session_id,entered_ms) VALUES (?,?,?)',
      [waitingId, privatePerson.sessionId, at(-8, '09:00')],
    );

    runtime = require('../app').createRuntime({ database: db });
    await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    async function http(actor, route, { expected = 200, method = 'GET', body } = {}) {
      const response = await fetch(origin + '/api/agenda' + route, {
        method,
        headers: {
          Origin: origin,
          ...(actor && { Cookie: 'lm_session=' + actor.token }),
          ...(body && { 'Content-Type': 'application/json' }),
        },
        body: body && JSON.stringify(body),
      });
      const result = await response.json();
      assert.equal(response.status, expected, JSON.stringify(result));
      return result;
    }

    const retired = await conversation(
      owner,
      '10005004',
      'Paciente sintético com vínculo encerrado',
    );
    const walkIn = { ...person, sessionId: null, contextId: null };
    await booking({ who: walkIn, start: at(-18, '09:00'), made: stamp(-22) });
    await booking({ who: retired, start: at(-18, '11:00'), made: stamp(-22) });
    await booking({ who: retired, start: at(-16, '11:00'), made: stamp(-22) });
    const confirmedBeforeRetirement = await booking({
      who: retired,
      start: at(-16, '13:00'),
      made: stamp(-22),
    });
    await query(
      db,
      `INSERT INTO app_agenda_booking_confirmations
      (booking_id,booking_revision,actor_id,confirmed_at) VALUES (?,1,?,?)`,
      [confirmedBeforeRetirement, manager.id, stamp(-18)],
    );
    await query(db, 'UPDATE app_conversation_patient_contexts SET retired_at=? WHERE id=?', [
      stamp(-17),
      retired.contextId,
    ]);
    const futureWalkIn = await booking({ who: walkIn, start: at(7, '09:00'), made: stamp(-1) });
    const futureRetired = await booking({ who: retired, start: at(7, '11:00'), made: stamp(-19) });
    const futureLinked = await booking({ start: at(7, '13:00'), made: stamp(-1) });
    const future = '?from=' + localDate(7) + '&through=' + localDate(7);
    await http(manager, '/indicators/confirmation/' + futureWalkIn + future);
    await http(manager, '/indicators/confirmation/' + futureRetired + future, { expected: 404 });
    await http(manager, '/bookings/' + futureRetired + '/confirm', {
      method: 'POST',
      expected: 409,
      body: { reviewed: true, revision: 1 },
    });
    await http(owner, '/bookings/' + futureWalkIn + '/confirm', {
      method: 'POST',
      body: { reviewed: true, revision: 1 },
    });
    assert.deepEqual(await query(db, 'SELECT 1 FROM app_agenda_reminder_permissions'), []);
    await http(owner, '/bookings/' + futureLinked + '/confirm', {
      method: 'POST',
      body: { reviewed: true, revision: 1 },
    });
    const eligibilityRange = '?from=' + localDate(-20) + '&through=' + localDate(-14);
    const eligibility = await http(manager, '/indicators' + eligibilityRange);
    assert.deepEqual(eligibility.confirmation, {
      numerator: 1,
      denominator: 3,
      manual: 1,
      cancelled: 0,
      withoutIdentity: 1,
      withoutCoverage: 0,
      notStarted: 0,
    });

    const range = '?from=' + localDate(-13) + '&through=' + localDate(4);
    const indicators = '/indicators';
    await http(null, indicators + range, { expected: 401 });
    const snapshot = await http(manager, indicators + range);
    assert.deepEqual(snapshot.response, {
      numerator: 1,
      denominator: 2,
      awaiting: 1,
      automatic: 1,
      timed: 1,
      withoutCalendar: 0,
      median: 30,
      p90: 30,
    });
    assert.deepEqual(snapshot.conversion, {
      numerator: 1,
      denominator: 2,
      maturing: 1,
      reschedule: 1,
      duplicates: 1,
      withoutCoverage: 0,
    });
    assert.deepEqual(snapshot.confirmation, {
      numerator: 1,
      denominator: 4,
      manual: 1,
      cancelled: 1,
      withoutIdentity: 0,
      withoutCoverage: 0,
      notStarted: 4,
    });
    assert.deepEqual(snapshot.attendance, {
      numerator: 0,
      denominator: 2,
      pending: 1,
      cancelled: 4,
      withoutCoverage: 0,
    });
    assert.deepEqual(snapshot.recovery, {
      numerator: 1,
      denominator: 1,
      released: 3,
      withoutCoverage: 0,
    });
    const historical = await http(
      manager,
      indicators + '?from=' + localDate(-13) + '&through=' + localDate(-3),
    );
    assert.equal(historical.attendance.numerator, 1);
    assert.equal(
      historical.confirmation.numerator,
      0,
      'A confirmação da reserva remarcada só vale no novo início.',
    );
    const team = await http(manager, indicators + range + '&ownerId=' + other.id);
    assert.equal(team.response.awaiting, 1);
    assert.equal(team.conversion.denominator, 1);
    const selectedService = await http(manager, indicators + range + '&serviceId=' + third);
    assert.equal(selectedService.confirmation.notStarted, 1);
    assert.equal(
      selectedService.conversion.denominator,
      2,
      'Mantém o denominador sem serviço atribuído.',
    );
    const operator = await http(owner, indicators + range);
    assert.equal(operator.recovery, null);
    assert.equal(operator.response.awaiting, 0);
    await http(owner, indicators + range + '&ownerId=' + other.id, { expected: 403 });
    await http(owner, indicators + '/recovery' + range, { expected: 403 });
    const responsePending = await http(manager, indicators + '/response' + range);
    assert.equal(responsePending.pending[0].id, waitingId);
    assert.ok(!Object.hasOwn(responsePending.pending[0], 'sessionId'));
    assert.equal(
      (await http(manager, indicators + '/response/' + waitingId + range)).sessionId,
      privatePerson.sessionId,
    );
    await http(owner, indicators + '/response/' + waitingId + range, { expected: 404 });
    await http(owner, indicators + '/conversion/' + pendingRequest + range, { expected: 404 });
    await http(manager, indicators + '/conversion/' + ignoredDuplicate + range, { expected: 404 });
    assert.equal(
      (await http(manager, indicators + '/attendance/' + existing + range)).serviceId,
      first,
    );
    await http(owner, indicators + '/confirmation/' + late + range, { expected: 404 });

    const servicePath = '/professionals/' + professional.id + '/services/';
    const configPath = '/professionals/' + professional.id + '/configuration';
    await http(owner, configPath, { expected: 403 });
    const serviceInput = {
      revision: 1,
      displayName: 'Avaliação Azul',
      consultationType: 'first_appointment',
      durationMinutes: 35,
      adminInstruction: 'Conferir cadastro',
      quickReply: 'Resposta Azul',
      returnDays: 15,
    };
    await http(manager, servicePath + first, { method: 'PUT', body: serviceInput });
    const secondInput = {
      revision: 2,
      displayName: 'Retorno Azul',
      consultationType: 'follow_up',
      durationMinutes: 50,
      adminInstruction: 'Conferir retorno',
      quickReply: 'Resposta Verde',
      returnDays: 30,
    };
    await http(manager, servicePath + second, { method: 'PUT', body: secondInput });
    await http(manager, servicePath + first, { expected: 409, method: 'PUT', body: serviceInput });
    const configuration = await http(manager, configPath);
    assert.deepEqual(
      configuration.services.map(({ id, durationMinutes, quickReply, returnDays }) => [
        id,
        durationMinutes,
        quickReply,
        returnDays,
      ]),
      [
        [first, 35, 'Resposta Azul', 15],
        [second, 50, 'Resposta Verde', 30],
      ],
    );
    assert.deepEqual(await query(db, 'SELECT * FROM app_quick_replies'), priorPreferences);
    assert.deepEqual(
      await query(db, 'SELECT * FROM app_agenda_bookings WHERE id=?', [existing]),
      original,
    );

    if (process.env.PREC5_PLAYWRIGHT_MODULE)
      await checkBrowser(origin, { manager, owner, localDate, professional });
  },
);

async function checkBrowser(origin, { manager, owner, localDate, professional }) {
  const { chromium } = require(process.env.PREC5_PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({
    executablePath: process.env.PREC5_CHROMIUM || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  });
  try {
    const managerContext = await browser.newContext();
    await managerContext.addCookies([{ name: 'lm_session', value: manager.token, url: origin }]);
    const page = await managerContext.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(origin + '/atendente/indicadores.html');
    await page.getByRole('heading', { name: 'Primeira resposta humana' }).waitFor();
    assert.match(await page.getByText(/Mediana /).innerText(), /30 min úteis.*30 min úteis/);
    await page.getByLabel('Data final (inclusive)').fill(localDate(4));
    await page.getByLabel('Responsável da equipe').selectOption({ label: 'Recepção Verde' });
    await page.getByRole('button', { name: 'Consultar indicadores' }).click();
    await page.getByText(/1 aguardando ao fechamento/).waitFor();
    await page.getByRole('button', { name: 'Ver pendências · Conversão em consulta' }).click();
    await page.getByRole('button', { name: 'Tratar solicitação' }).click();
    await page.getByRole('dialog').getByRole('heading', { name: 'Retorno', exact: true }).waitFor();

    await page.goto(origin + '/atendente/indicadores.html');
    await page.getByRole('button', { name: 'Ver pendências · Faltas' }).click();
    await page.getByRole('button', { name: 'Abrir reserva para lançar desfecho' }).click();
    await page.getByLabel('Presença após o horário').selectOption({ label: 'Realizada' });
    await page
      .locator('form')
      .getByRole('button', { name: 'Lançar presença', exact: true })
      .click();
    await page.getByText('Presença registrada.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Configuração', exact: true }).count(), 0);
    await page.goto(origin + '/supervisor/perfil-profissional?profissional=' + professional.id);
    const configuration = page.locator('#agenda-configuration');
    const service = configuration.getByLabel('Escolher serviço para configurar');
    await service.selectOption({ label: 'Retorno Azul' });
    await configuration
      .getByLabel('Instrução administrativa')
      .fill('Retorno conferido pela gestão');
    await configuration.getByRole('button', { name: 'Salvar serviço' }).click();
    await page.getByText('Serviço salvo.', { exact: true }).waitFor();
    await service.selectOption({ label: 'Avaliação Azul' });
    assert.equal(
      await configuration.getByLabel('Instrução administrativa').inputValue(),
      'Conferir cadastro',
    );
    await service.selectOption({ label: 'Retorno Azul' });
    assert.equal(
      await configuration.getByLabel('Instrução administrativa').inputValue(),
      'Retorno conferido pela gestão',
    );

    await page.goto(origin + '/atendente/indicadores.html');
    await page.getByRole('button', { name: 'Ver pendências · Vagas recuperadas' }).click();
    await page.getByRole('button', { name: 'Abrir vaga para ofertar' }).click();
    const recovery = page.locator('#agenda-recovery');
    await recovery.getByLabel('Vaga liberada').waitFor();
    assert.match(
      await recovery.getByLabel('Vaga liberada').locator('option:checked').innerText(),
      /16:00.*Avaliação Azul/,
    );

    const operatorContext = await browser.newContext();
    await operatorContext.addCookies([{ name: 'lm_session', value: owner.token, url: origin }]);
    const limited = await operatorContext.newPage();
    limited.setDefaultTimeout(8000);
    await limited.goto(origin + '/atendente/indicadores.html');
    await limited.getByText(/Visão das suas conversas ativas/).waitFor();
    assert.equal(await limited.getByRole('heading', { name: 'Vagas recuperadas' }).count(), 0);
    assert.deepEqual(
      await limited.getByLabel('Responsável da equipe').locator('option').allTextContents(),
      ['Todos no meu acesso', 'Recepção Azul'],
    );
    await limited.goto(origin + '/atendente/agenda.html');
    await limited.locator('#agenda-professional').waitFor();
    assert.equal(await limited.locator('#agenda-configuration').isVisible(), false);
  } finally {
    await browser.close();
  }
}
