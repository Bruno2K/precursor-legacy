'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { query } = require('../src/platform/database');
const { tokenHash } = require('../src/platform/security');
const runner = require('../database/migration-runner');
const agenda = require('../src/modules/agenda');
const clock = require('../src/modules/agenda/clock');
const patients = require('../src/modules/patients');
const requests = require('../src/modules/attendance-requests');
const conversations = require('../src/modules/messaging').conversations;

test('PREC-203 valida revisão, motivo e desfechos antes de consultar a reserva', async () => {
  const db = { getConnection: () => assert.fail('Não deve acessar a base inválida') };
  const actor = { id: randomUUID(), perfil: 3 },
    booking = randomUUID();
  await assert.rejects(agenda.reschedule(db, actor, booking, { revision: '1', startMs: 0 }), {
    code: 'VALIDATION',
  });
  await assert.rejects(agenda.cancel(db, actor, booking, { revision: 1, reason: 'texto livre' }), {
    code: 'VALIDATION',
  });
  await assert.rejects(
    agenda.recordAttendance(db, actor, booking, {
      revision: 2,
      status: 'scheduled',
      reason: 'attendance_record_error',
    }),
    { code: 'VALIDATION' },
  );
  await assert.rejects(
    agenda.recordAttendance(db, actor, booking, {
      revision: 2,
      status: 'completed',
      reason: 'attendance_record_error',
    }),
    { code: 'FORBIDDEN' },
  );
});

const port = Number(process.env.PREC203_MARIADB_PORT || 0);
test(
  'PREC-203 no MariaDB e HTTP: remarcação, rollback, cancelamento, correção e escopo',
  {
    skip: !port && 'Use uma base MariaDB local, vazia e descartável.',
  },
  async (t) => {
    const mysql = require('mysql');
    const config = {
      host: '127.0.0.1',
      port,
      database: 'prec201_fixture',
      user: 'prec201_fixture',
      password: 'prec201-local-test',
      charset: 'utf8mb4',
      multipleStatements: true,
    };
    const db = mysql.createPool(config);
    const ddl = mysql.createConnection(config);
    const close = (handle) =>
      new Promise((resolve, reject) => handle.end((err) => (err ? reject(err) : resolve())));
    const priorOrigin = process.env.ALLOWED_ORIGINS;
    let runtime;
    t.after(async () => {
      if (priorOrigin === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = priorOrigin;
      if (runtime) await new Promise((resolve) => runtime.io.close(resolve));
      await close(db);
      await close(ddl);
    });
    const location = path.resolve(__dirname, '../database');
    const migrations = runner
      .loadMigrations(path.join(location, 'migrations'))
      .filter((migration) => migration.filename <= '010_reservation_lifecycle.sql');
    assert.deepEqual(await query(ddl, 'SHOW TABLES'), []);
    await query(ddl, fs.readFileSync(path.join(location, 'schema.sql'), 'utf8'));
    await runner.migrate(ddl, migrations.slice(0, -1));
    const journal = await runner.history(ddl);
    assert.deepEqual(await runner.migrate(ddl, migrations), ['010_reservation_lifecycle.sql']);
    const migrated = await runner.history(ddl);
    assert.deepEqual(migrated.slice(0, -1), journal);
    assert.equal(migrated.at(-1).checksum, migrations.at(-1).checksum);
    assert.deepEqual(await runner.migrate(ddl, migrations), []);

    await runner.migrate(ddl, runner.loadMigrations(path.join(location, 'migrations')));

    async function account(perfil) {
      const id = randomUUID(),
        token = randomBytes(32).toString('hex');
      await query(
        db,
        'INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,?)',
        [id, 'Pessoa sintética', id.slice(0, 18), 'fixture-unused', perfil],
      );
      await query(
        db,
        'INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))',
        [tokenHash(token), id],
      );
      return { id, perfil, cookie: 'lm_session=' + token };
    }
    const [operator, other, sup] = await Promise.all([account(3), account(3), account(2)]);
    const sessionId = randomUUID(),
      mobile = '10002033';
    await query(db, 'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname) VALUES (?,?,?,?)', [
      sessionId,
      mobile,
      operator.id,
      'Recepção sintética',
    ]);
    const context = await patients.resolveContext(db, sup, {
      sessionId,
      contextId: randomUUID(),
      expectedMobile: mobile,
      displayName: 'Paciente sintético',
      relationship: 'self',
      reviewed: true,
    });
    const request = await requests.create(db, operator, sessionId, {
      operationId: randomUUID(),
      intent: 'first_appointment',
      contextId: context.contextId,
    });
    await agenda.configureZone(db, sup, { timeZone: 'America/Sao_Paulo' });
    const professional = await agenda.createProfessional(db, sup, {
      displayName: 'Profissional sintético',
    });
    const service = await agenda.saveService(db, sup, professional.id, null, {
      revision: professional.revision,
      displayName: 'Serviço sintético',
      durationMinutes: 45,
    });
    const date = clock.dateAt(Date.now(), 'America/Sao_Paulo').add({ days: 7 });
    const time = (hhmm) => clock.blockInstant(date.toString() + 'T' + hhmm, 'America/Sao_Paulo');
    await agenda.replaceHours(db, sup, professional.id, {
      revision: service.revision,
      hours: [{ weekday: date.dayOfWeek, startMinute: 540, endMinute: 1020 }],
    });
    const input = (start, extra) => ({
      operationId: randomUUID(),
      professionalId: professional.id,
      serviceId: service.id,
      durationMinutes: 45,
      startMs: time(start),
      ...extra,
    });
    const linked = { sessionId, contextId: context.contextId, requestId: request.id };
    const desk = { patientId: context.patientId, confirmedPatient: true };
    const createInput = input('09:00', linked);
    const original = await agenda.createBooking(db, operator, createInput);
    const busy = await agenda.createBooking(db, operator, input('10:30', desk));

    runtime = require('../app').createRuntime({ database: db });
    await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    async function http(actor, method, route, data, source = origin) {
      const response = await fetch(origin + '/api/agenda' + route, {
        method,
        headers: {
          Origin: source,
          ...(actor ? { Cookie: actor.cookie } : {}),
          ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: response.status, body: await response.json() };
    }
    const route = '/bookings/' + original.id;
    const apply = (actor, command, input, source) =>
      http(actor, 'POST', route + '/' + command, input, source);
    const get = async (actor, resource = route) => (await http(actor, 'GET', resource)).body;
    const from = (hhmm, revision) => ({ revision, startMs: time(hhmm) });

    assert.equal((await http(null, 'GET', route)).status, 401);
    assert.equal((await apply(other, 'reschedule', from('09:15', 1))).status, 403);
    assert.equal(
      (await apply(operator, 'reschedule', from('09:15', 1), 'https://fixture.invalid')).status,
      403,
    );
    const options = await get(operator, route + '/rescheduling-offers?date=' + date.toString());
    assert.ok(options.offers.some(({ startMs }) => startMs === time('09:15')));
    assert.ok(!options.offers.some(({ startMs }) => startMs === time('10:15')));
    const moved = await apply(operator, 'reschedule', from('09:15', 1));
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.status, 'scheduled');
    assert.equal(moved.body.revision, 2);
    assert.equal(moved.body.startMs, time('09:15'));
    assert.equal(moved.body.endMs, time('10:00'));
    assert.deepEqual(await agenda.createBooking(db, operator, createInput), {
      ...original,
      revision: 2,
      startMs: time('09:15'),
      endMs: time('10:00'),
    });
    assert.equal((await get(operator)).events[0].previousStartMs, time('09:00'));
    assert.equal((await get(operator)).events[0].previousEndMs, time('09:45'));
    assert.equal((await apply(operator, 'reschedule', from('12:00', 1))).status, 409);
    assert.equal((await apply(operator, 'reschedule', from('10:15', 2))).status, 409);
    assert.equal((await get(operator)).startMs, time('09:15'));

    await query(
      ddl,
      `CREATE TRIGGER agenda_fixture_fail BEFORE INSERT ON app_audit FOR EACH ROW
    BEGIN IF NEW.action='agenda.booking_rescheduled'
      THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Falha sintética de auditoria'; END IF; END`,
    );
    try {
      assert.equal((await apply(operator, 'reschedule', from('16:00', 2))).status, 500);
      const unchanged = await get(operator);
      assert.equal(unchanged.revision, 2);
      assert.equal(unchanged.startMs, time('09:15'));
      assert.equal(unchanged.events.length, 1);
    } finally {
      await query(ddl, 'DROP TRIGGER agenda_fixture_fail');
    }

    const race = await Promise.all([
      apply(operator, 'reschedule', from('11:30', 2)),
      apply(operator, 'reschedule', from('12:30', 2)),
    ]);
    assert.deepEqual(race.map(({ status }) => status).sort(), [200, 409]);
    const winner = race.find(({ status }) => status === 200).body;
    assert.equal(winner.revision, 3);
    assert.equal(
      (await apply(operator, 'attendance', { revision: 3, status: 'no_show' })).status,
      409,
    );
    const cancel = { revision: 3, reason: 'patient_request' };
    const cancelled = await apply(operator, 'cancel', cancel);
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.revision, 4);
    assert.deepEqual(await apply(operator, 'cancel', cancel), cancelled);
    assert.equal(
      (await apply(operator, 'cancel', { ...cancel, reason: 'scheduling_error' })).status,
      409,
    );
    assert.equal(
      (
        await apply(sup, 'attendance', {
          revision: 4,
          status: 'completed',
          reason: 'attendance_record_error',
        })
      ).status,
      409,
    );
    assert.deepEqual(await agenda.createBooking(db, operator, createInput), {
      ...original,
      status: 'cancelled',
      revision: 4,
      startMs: winner.startMs,
      endMs: winner.endMs,
    });
    const view = await get(
      operator,
      '/professionals/' + professional.id + '/day?date=' + date.toString(),
    );
    assert.ok(view.offers.some(({ startMs }) => startMs === winner.startMs));
    assert.ok(
      view.manageableBookings.some(
        ({ id, status }) => id === original.id && status === 'cancelled',
      ),
    );
    const otherView = await get(
      other,
      '/professionals/' + professional.id + '/day?date=' + date.toString(),
    );
    assert.equal(otherView.manageableBookings.length, 0);
    assert.ok(otherView.bookings.some(({ startMs }) => startMs === busy.startMs));

    const fresh = await agenda.createBooking(db, operator, {
      ...input('09:00', linked),
      startMs: winner.startMs,
    });
    assert.notEqual(fresh.id, original.id);
    await conversations.transfer(db, operator, { sessionid: sessionId, targetId: other.id });
    const freshRoute = '/bookings/' + fresh.id;
    assert.equal((await http(operator, 'GET', freshRoute)).status, 403);
    assert.equal(
      (
        await http(operator, 'POST', freshRoute + '/cancel', {
          revision: 1,
          reason: 'clinic_request',
        })
      ).status,
      403,
    );
    assert.equal((await http(other, 'GET', freshRoute)).status, 200);
    await query(db, 'INSERT INTO tab_statusen (descricao,pedido,status) VALUES (?,?,?)', [
      'Fim sintético',
      0,
      1,
    ]);
    const [closeReason] = await query(
      db,
      "SELECT id FROM tab_statusen WHERE descricao='Fim sintético'",
    );
    await conversations.close(db, other, { mobile, status: closeReason.id });
    assert.equal((await http(other, 'GET', freshRoute)).status, 403);
    assert.equal(
      (await http(sup, 'POST', freshRoute + '/cancel', { revision: 1, reason: 'clinic_request' }))
        .status,
      200,
    );

    const past = randomUUID(),
      pastStart = Math.floor(Date.now() / clock.minuteMs - 120) * clock.minuteMs;
    await query(
      db,
      `INSERT INTO app_agenda_bookings
     (id,operation_id,operation_hash,professional_id,service_id,patient_id,duration_minutes,start_ms,end_ms,created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        past,
        randomUUID(),
        '0'.repeat(64),
        professional.id,
        service.id,
        context.patientId,
        45,
        pastStart,
        pastStart + 45 * clock.minuteMs,
        operator.id,
      ],
    );
    const pastRoute = '/bookings/' + past,
      attendanceRoute = pastRoute + '/attendance';
    assert.equal(
      (await http(other, 'POST', attendanceRoute, { revision: 1, status: 'no_show' })).status,
      403,
    );
    const missed = await http(operator, 'POST', attendanceRoute, {
      revision: 1,
      status: 'no_show',
    });
    assert.equal(missed.status, 200);
    assert.equal(missed.body.status, 'no_show');
    const correction = { revision: 2, status: 'completed', reason: 'attendance_record_error' };
    assert.equal((await http(operator, 'POST', attendanceRoute, correction)).status, 403);
    const corrected = await http(sup, 'POST', attendanceRoute, correction);
    assert.equal(corrected.status, 200);
    assert.equal(corrected.body.status, 'completed');
    assert.equal(corrected.body.revision, 3);
    assert.equal((await http(sup, 'POST', attendanceRoute, correction)).status, 409);
    const history = await get(sup, pastRoute);
    assert.deepEqual(
      history.events.map(({ action, actorId, revision }) => ({ action, actorId, revision })),
      [
        { action: 'no_show', actorId: operator.id, revision: 2 },
        { action: 'attendance_corrected', actorId: sup.id, revision: 3 },
      ],
    );
    const [oneCancellation] = await query(
      db,
      'SELECT COUNT(*) AS n FROM app_audit WHERE action=? AND resource_id=?',
      ['agenda.booking_cancelled', original.id],
    );
    assert.equal(oneCancellation.n, 1);
    const [audit] = await query(
      db,
      'SELECT actor_id FROM app_audit WHERE action=? AND resource_id=?',
      ['agenda.booking_attendance_corrected', past],
    );
    assert.equal(audit.actor_id, sup.id);
    const [outbox] = await query(db, 'SELECT COUNT(*) AS n FROM app_outbox');
    assert.equal(outbox.n, 0);
  },
);
