'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { query } = require('../src/platform/database');
const { tokenHash } = require('../src/platform/security');
const migrationRunner = require('../database/migration-runner');
const clock = require('../src/modules/agenda/clock');
const agenda = require('../src/modules/agenda');
const { transfer } = require('../src/modules/messaging').conversations;

test('PREC-202 exige início inteiro, escopo de identidade e confirmação fora da conversa', async () => {
  const db = { getConnection: () => assert.fail('Ainda não deve consultar o banco.') };
  const actor = { id: randomUUID(), perfil: 3 };
  const input = {
    operationId: randomUUID(),
    professionalId: randomUUID(),
    serviceId: randomUUID(),
    startMs: Date.UTC(2030, 0, 1),
    durationMinutes: 45,
    patientId: randomUUID(),
  };
  await assert.rejects(agenda.createBooking(db, null, input), { code: 'FORBIDDEN' });
  await assert.rejects(agenda.createBooking(db, actor, input), { code: 'VALIDATION' });
  await assert.rejects(
    agenda.createBooking(db, actor, {
      ...input,
      confirmedPatient: true,
      startMs: input.startMs + 1,
    }),
    { code: 'VALIDATION' },
  );
  await assert.rejects(
    agenda.createBooking(db, actor, {
      ...input,
      sessionId: randomUUID(),
      contextId: randomUUID(),
    }),
    { code: 'VALIDATION' },
  );
});

const port = Number(process.env.PREC202_MARIADB_PORT || 0);
test(
  'PREC-202 no MariaDB e no HTTP: reserva, corridas, retry e contexto vigente',
  { skip: !port && 'Use uma base MariaDB vazia, local e descartável.' },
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
      timezone: '+09:00',
    };
    const db = mysql.createPool(config);
    const ddl = mysql.createConnection(config);
    const close = (handle) =>
      new Promise((resolve, reject) => handle.end((err) => (err ? reject(err) : resolve())));
    const previousOrigin = process.env.ALLOWED_ORIGINS;
    let runtime;
    t.after(async () => {
      if (previousOrigin === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = previousOrigin;
      if (runtime) await new Promise((resolve) => runtime.io.close(resolve));
      await close(db);
      await close(ddl);
    });
    const databasePath = path.resolve(__dirname, '../database');
    const migrations = migrationRunner
      .loadMigrations(path.join(databasePath, 'migrations'))
      .filter(({ filename }) => filename <= '009_native_reservations.sql');
    const prior = migrations.slice(0, -1);
    assert.deepEqual(await query(ddl, 'SHOW TABLES'), []);
    await query(ddl, readFileSync(path.join(databasePath, 'schema.sql'), 'utf8'));
    await migrationRunner.migrate(ddl, prior);
    const journal = await migrationRunner.history(ddl);
    assert.deepEqual(await migrationRunner.migrate(ddl, migrations), [
      '009_native_reservations.sql',
    ]);
    const upgraded = await migrationRunner.history(ddl);
    assert.deepEqual(upgraded.slice(0, -1), journal);
    assert.equal(upgraded.at(-1).checksum, migrations.at(-1).checksum);
    assert.deepEqual(await migrationRunner.migrate(ddl, migrations), []);
    const through010 = migrationRunner
      .loadMigrations(path.join(databasePath, 'migrations'))
      .filter(({ filename }) => filename <= '010_reservation_lifecycle.sql');
    assert.deepEqual(await migrationRunner.migrate(ddl, through010), [
      '010_reservation_lifecycle.sql',
    ]);

    await migrationRunner.migrate(
      ddl,
      migrationRunner.loadMigrations(path.join(databasePath, 'migrations')),
    );

    async function account(perfil) {
      const id = randomUUID(),
        token = randomBytes(32).toString('hex');
      await query(
        db,
        'INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,?)',
        [id, 'Usuário sintético', id.slice(0, 18), 'fixture-unused-secret', perfil],
      );
      await query(
        db,
        'INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))',
        [tokenHash(token), id],
      );
      return { id, perfil, cookie: 'lm_session=' + token };
    }
    const [operator, teammate, supervisor] = await Promise.all([
      account(3),
      account(3),
      account(2),
    ]);
    const [patientA, patientB, patientC] = [randomUUID(), randomUUID(), randomUUID()];
    await query(db, 'INSERT INTO app_patients (id,display_name) VALUES ?', [
      [
        [patientA, 'Paciente sintético A'],
        [patientB, 'Paciente sintético B'],
        [patientC, 'Paciente sintético C'],
      ],
    ]);
    const sessionId = randomUUID(),
      phone = '10000802';
    await query(db, 'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname) VALUES (?,?,?,?)', [
      sessionId,
      phone,
      operator.id,
      'Recepção sintética',
    ]);

    runtime = require('../app').createRuntime({ database: db });
    await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    async function http(actor, method, route, payload, requestOrigin = origin) {
      const response = await fetch(origin + route, {
        method,
        headers: {
          Origin: requestOrigin,
          ...(actor ? { Cookie: actor.cookie } : {}),
          ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      return { status: response.status, body: await response.json() };
    }
    const convo = '/api/conversations/' + sessionId;
    const side = (patientId) =>
      http(supervisor, 'POST', convo + '/patient-contexts', {
        contextId: randomUUID(),
        patientId,
        reviewed: true,
        expectedMobile: phone,
        relationship: 'self',
      });
    const [contextA, contextB] = await Promise.all([side(patientA), side(patientB)]);
    assert.equal(contextA.status, 200);
    assert.equal(contextB.status, 200);
    const request = await http(operator, 'POST', convo + '/requests', {
      contextId: contextA.body.contextId,
      operationId: randomUUID(),
      intent: 'first_appointment',
    });
    assert.equal(request.status, 200);
    const base = '/api/agenda';
    const book = (actor, payload, originOverride) =>
      http(actor, 'POST', base + '/bookings', payload, originOverride);
    assert.equal(
      (await http(supervisor, 'PUT', base + '/time-zone', { timeZone: 'America/Sao_Paulo' }))
        .status,
      200,
    );
    const professional = (
      await http(supervisor, 'POST', base + '/professionals', {
        displayName: 'Profissional sintético',
      })
    ).body;
    const route = base + '/professionals/' + professional.id;
    const createService = (revision, durationMinutes, label) =>
      http(supervisor, 'POST', route + '/services', {
        displayName: label,
        durationMinutes,
        revision,
      });
    const long = (await createService(1, 45, 'Serviço sintético principal')).body;
    const short = (await createService(long.revision, 30, 'Serviço sintético secundário')).body;
    const day = clock.dateAt(Date.now(), 'America/Sao_Paulo').add({ days: 7 });
    const local = (hhmm) => day.toString() + 'T' + hhmm;
    const at = (hhmm) => clock.blockInstant(local(hhmm), 'America/Sao_Paulo');
    const hours = [{ weekday: day.dayOfWeek, startMinute: 540, endMinute: 1020 }];
    const configured = await http(supervisor, 'PUT', route + '/hours', {
      revision: short.revision,
      hours,
    });
    assert.equal(configured.status, 200);
    const display = (service = long) =>
      http(
        operator,
        'GET',
        route + '/day?' + new URLSearchParams({ date: day.toString(), serviceId: service.id }),
      );
    const forTime = (time, service = long) => ({
      operationId: randomUUID(),
      professionalId: professional.id,
      serviceId: service.id,
      startMs: at(time),
      durationMinutes: service.durationMinutes,
    });
    const outside = (time, patientId, service) => ({
      ...forTime(time, service),
      patientId,
      confirmedPatient: true,
    });
    const first = {
      ...forTime('09:00'),
      sessionId,
      contextId: contextA.body.contextId,
      requestId: request.body.id,
    };

    assert.equal((await book(null, first)).status, 401);
    assert.equal((await book(operator, first, 'https://fixture.invalid')).status, 403);
    assert.equal((await book(teammate, first)).status, 403);
    assert.equal(
      (await book(operator, { ...first, contextId: contextB.body.contextId })).status,
      409,
    );
    assert.equal((await book(operator, { ...first, patientId: patientA })).status, 400);
    assert.equal((await book(operator, outside('09:00', randomUUID()))).status, 409);

    const original = await book(operator, first);
    assert.equal(original.status, 200, JSON.stringify(original.body));
    assert.equal(original.body.endMs, at('09:45'));
    assert.equal(original.body.durationMinutes, 45);
    assert.doesNotMatch(
      JSON.stringify(original.body),
      /patientId|contactId|contextId|sessionId|requestId/,
    );
    const equivalent = {
      requestId: first.requestId.toUpperCase(),
      durationMinutes: 45,
      contextId: first.contextId.toUpperCase(),
      professionalId: professional.id.toUpperCase(),
      sessionId: sessionId.toUpperCase(),
      operationId: first.operationId.toUpperCase(),
      serviceId: long.id.toUpperCase(),
      startMs: at('09:00'),
    };
    assert.deepEqual(await book(operator, equivalent), original);
    assert.equal((await book(operator, { ...first, startMs: at('10:00') })).status, 409);
    assert.equal(
      (await book(operator, { ...first, operationId: randomUUID(), startMs: at('10:00') })).status,
      409,
    );
    assert.equal((await book(operator, outside('09:30', patientB))).status, 409);
    const adjacent = await book(teammate, outside('09:45', patientB));
    assert.equal(adjacent.status, 200);
    assert.equal(adjacent.body.startMs, original.body.endMs);

    // Different patient locks and an empty capacity interval.
    const collision = await Promise.all([
      book(operator, outside('11:00', patientA)),
      book(teammate, outside('11:30', patientB)),
    ]);
    assert.deepEqual(collision.map(({ status }) => status).sort(), [200, 409]);
    const same = outside('12:30', patientC, short);
    const identical = await Promise.all([book(operator, same), book(operator, same)]);
    assert.equal(identical[0].status, 200);
    assert.deepEqual(identical[0], identical[1]);
    assert.equal((await book(teammate, same)).status, 409);
    const secondProfessional = (
      await http(supervisor, 'POST', base + '/professionals', {
        displayName: 'Segundo profissional sintético',
      })
    ).body;
    const secondRoute = base + '/professionals/' + secondProfessional.id;
    const altService = (
      await http(supervisor, 'POST', secondRoute + '/services', {
        revision: 1,
        displayName: 'Serviço de outra agenda',
        durationMinutes: 45,
      })
    ).body;
    assert.equal(
      (
        await http(supervisor, 'PUT', secondRoute + '/hours', {
          revision: altService.revision,
          hours,
        })
      ).status,
      200,
    );
    const scopedKey = outside('13:00', patientA);
    const sameKeyOtherCalendar = await Promise.all([
      book(operator, scopedKey),
      book(teammate, {
        ...scopedKey,
        patientId: patientB,
        professionalId: secondProfessional.id,
        serviceId: altService.id,
      }),
    ]);
    assert.deepEqual(sameKeyOtherCalendar.map(({ status }) => status).sort(), [200, 409]);

    const block = (revision, start, end) =>
      http(supervisor, 'POST', route + '/blocks', {
        revision,
        startLocal: local(start),
        endLocal: local(end),
      });
    assert.equal((await block(configured.body.revision, '09:30', '10:00')).status, 409);
    const emptyRace = await Promise.all([
      book(operator, outside('14:00', patientA)),
      block(configured.body.revision, '14:15', '14:30'),
    ]);
    assert.deepEqual(emptyRace.map(({ status }) => status).sort(), [200, 409]);
    const revisionAfterRace =
      emptyRace[1].status === 200 ? emptyRace[1].body.revision : configured.body.revision;
    const standingBlock = await block(revisionAfterRace, '16:00', '16:30');
    assert.equal(standingBlock.status, 200);
    assert.equal((await book(operator, outside('15:45', patientA))).status, 409);

    const slots = await display();
    assert.equal(slots.status, 200);
    for (const offer of slots.body.offers) {
      assert.ok(slots.body.bookings.every((booking) => !agenda.overlaps(booking, offer)));
      assert.ok(slots.body.blocks.every((block) => !agenda.overlaps(block, offer)));
    }
    assert.ok(slots.body.bookings.length);
    for (const booking of slots.body.bookings)
      assert.deepEqual(Object.keys(booking).sort(), ['endMs', 'outsideHours', 'startMs']);

    const reduced = await http(supervisor, 'PUT', route + '/hours', {
      revision: standingBlock.body.revision,
      hours: [{ ...hours[0], startMinute: 600 }],
    });
    assert.equal(reduced.status, 200);
    assert.ok(reduced.body.bookingConflicts.some(({ id }) => id === original.body.id));
    assert.ok(
      (await display()).body.bookings.some(
        ({ startMs, endMs, outsideHours }) =>
          startMs === at('09:00') && endMs === at('09:45') && outsideHours,
      ),
    );
    const changed = await http(supervisor, 'PUT', route + '/services/' + long.id, {
      revision: reduced.body.revision,
      displayName: 'Serviço sintético atualizado',
      durationMinutes: 30,
    });
    assert.equal(changed.status, 200);
    assert.deepEqual(await book(operator, equivalent), original);
    const fresh = await book(operator, outside('16:30', patientC, changed.body));
    assert.equal(fresh.status, 200);
    assert.equal(fresh.body.durationMinutes, 30);
    assert.equal(fresh.body.endMs, at('17:00'));
    assert.equal((await book(operator, outside('15:15', patientC, long))).status, 409);

    await transfer(db, operator, { sessionid: sessionId, targetId: teammate.id });
    assert.equal((await book(operator, first)).status, 403);
    assert.equal((await book(operator, { ...first, operationId: randomUUID() })).status, 403);
    assert.deepEqual(await book(teammate, first), original);
    const revoke = await http(
      supervisor,
      'POST',
      convo + '/patient-contexts/' + contextA.body.contextId + '/contact-correction',
      { contactLinkId: contextA.body.contactLinkId, replacementMobile: null, reviewed: true },
    );
    assert.equal(revoke.status, 200);
    assert.equal((await book(teammate, first)).status, 409);

    const [stored] = await query(
      db,
      'SELECT patient_id,session_id,context_id,request_id,duration_minutes,end_ms FROM app_agenda_bookings WHERE id=?',
      [original.body.id],
    );
    assert.deepEqual(
      { ...stored },
      {
        patient_id: patientA,
        session_id: sessionId,
        context_id: contextA.body.contextId,
        request_id: request.body.id,
        duration_minutes: 45,
        end_ms: at('09:45'),
      },
    );
    const [audit] = await query(
      db,
      'SELECT COUNT(*) AS n FROM app_audit WHERE action=? AND resource_id=?',
      ['agenda.booking_created', original.body.id],
    );
    assert.equal(audit.n, 1);
    const [outbox] = await query(db, 'SELECT COUNT(*) AS n FROM app_outbox');
    assert.equal(outbox.n, 0);
  },
);
