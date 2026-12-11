'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { query } = require('../src/platform/database');
const { tokenHash } = require('../src/platform/security');
const runner = require('../database/migration-runner');
const agenda = require('../src/modules/agenda');
const clock = require('../src/modules/agenda/clock');
const availability = require('../src/modules/agenda/availability');

test('horas locais inexistentes ou repetidas recebem validação explícita e o dia usa o fuso da clínica', () => {
  const zone = 'America/New_York';
  assert.throws(() => clock.blockInstant('2026-03-08T02:15', zone), /inexistente/);
  assert.throws(() => clock.blockInstant('2026-11-01T01:15', zone), /ambíguo/);
  assert.throws(() => clock.blockInstant('2026-11-01T24:00', zone), /inválido/);
  assert.throws(() => clock.date('2026-02-29'), /inválida/);
  assert.throws(() => clock.timeZone('-03:00'), /IANA/);

  const hours = [{ weekday: 7, startMinute: 0, endMinute: 240 }];
  const spring = clock.windowsFor(clock.date('2026-03-08'), hours, zone);
  const fall = clock.windowsFor(clock.date('2026-11-01'), hours, zone);
  assert.equal(spring.bounds.endMs - spring.bounds.startMs, 23 * 60 * clock.minuteMs);
  assert.equal(fall.bounds.endMs - fall.bounds.startMs, 25 * 60 * clock.minuteMs);
  assert.equal(spring.windows[0].endMs - spring.windows[0].startMs, 3 * 60 * clock.minuteMs);
  assert.equal(fall.windows[0].endMs - fall.windows[0].startMs, 5 * 60 * clock.minuteMs);
  const repeatedOffers = availability
    .offersFor(fall.windows, [], 30)
    .filter(({ startMs }) =>
      ['2026-11-01T05:15:00.000Z', '2026-11-01T06:15:00.000Z'].includes(
        new Date(startMs).toISOString(),
      ),
    );
  assert.equal(repeatedOffers.length, 2);
  const missingBoundary = clock.windowsFor(
    clock.date('2026-03-08'),
    [{ weekday: 7, startMinute: 130, endMinute: 180 }],
    zone,
  );
  assert.deepEqual(missingBoundary.windows, []);
  assert.deepEqual(missingBoundary.warnings, ['LIMITE_DE_EXPEDIENTE_INDEFINIDO_NO_FUSO']);

  const skipped = clock.windowsFor(clock.date('2011-12-30'), [], 'Pacific/Apia');
  assert.equal(skipped.bounds.startMs, skipped.bounds.endMs);
  assert.deepEqual(skipped.warnings, ['DATA_INEXISTENTE_NO_FUSO']);
  assert.equal(
    clock.dateAt(Date.parse('2027-08-03T02:59:00Z'), 'America/Sao_Paulo').toString(),
    '2027-08-02',
  );
  assert.equal(
    clock.dateAt(Date.parse('2027-08-03T03:00:00Z'), 'America/Sao_Paulo').toString(),
    '2027-08-03',
  );
});

test('faixas contíguas compõem o expediente e intervalos adjacentes não se sobrepõem', () => {
  assert.deepEqual(
    availability.normalizeHours([
      { weekday: 1, startMinute: 570, endMinute: 600 },
      { weekday: 1, startMinute: 540, endMinute: 570 },
    ]),
    [{ weekday: 1, startMinute: 540, endMinute: 600 }],
  );
  assert.throws(
    () =>
      availability.normalizeHours([
        { weekday: 1, startMinute: 540, endMinute: 600 },
        { weekday: 1, startMinute: 570, endMinute: 630 },
      ]),
    /sobrepõem/,
  );
  const window = { startMs: 0, endMs: 60 * clock.minuteMs };
  const block = { startMs: 30 * clock.minuteMs, endMs: 45 * clock.minuteMs };
  assert.equal(agenda.overlaps({ startMs: 0, endMs: block.startMs }, block), false);
  assert.deepEqual(availability.offersFor([window], [block], 30), [
    { startMs: 0, endMs: 30 * clock.minuteMs, durationMinutes: 30 },
  ]);
  assert.equal(
    agenda.intervalCovered({ startMs: 10, endMs: 30 }, [
      { startMs: 0, endMs: 20 },
      { startMs: 20, endMs: 40 },
    ]),
    true,
  );
  assert.equal(
    agenda.intervalCovered({ startMs: 10, endMs: 30 }, [
      { startMs: 0, endMs: 20 },
      { startMs: 21, endMs: 40 },
    ]),
    false,
  );
});

test('operador não configura a agenda pelo serviço', async () => {
  const db = { getConnection: () => assert.fail('A rejeição deve anteceder o acesso ao banco.') };
  const actor = { id: randomUUID(), perfil: 3 };
  await assert.rejects(agenda.configureZone(db, actor, { timeZone: 'UTC' }), { code: 'FORBIDDEN' });
  await assert.rejects(agenda.replaceHours(db, actor, randomUUID(), { hours: [] }), {
    code: 'FORBIDDEN',
  });
  await assert.rejects(agenda.catalog(db, null), { code: 'FORBIDDEN' });
});

const port = Number(process.env.PREC201_MARIADB_PORT || 0);
test(
  'PREC-201 no HTTP e MariaDB local: migração, escopo, bloqueio concorrente, duração e revisão de expediente',
  {
    skip: !port && 'Use uma base MariaDB local, vazia e descartável.',
  },
  async (t) => {
    const mysql = require('mysql');
    const params = {
      host: '127.0.0.1',
      port,
      database: 'prec201_fixture',
      user: 'prec201_fixture',
      password: 'prec201-local-test',
      charset: 'utf8mb4',
      multipleStatements: true,
      timezone: '-07:00',
    };
    const db = mysql.createPool(params);
    const ddl = mysql.createConnection(params);
    const close = (connection) =>
      new Promise((resolve, reject) =>
        connection.end((error) => (error ? reject(error) : resolve())),
      );
    let runtime;
    const priorOrigin = process.env.ALLOWED_ORIGINS;
    t.after(async () => {
      if (priorOrigin === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = priorOrigin;
      if (runtime) await new Promise((resolve) => runtime.io.close(resolve));
      await close(db);
      await close(ddl);
    });
    assert.deepEqual(await query(ddl, 'SHOW TABLES'), []);
    const databaseDir = path.resolve(__dirname, '../database');
    const through009 = runner
      .loadMigrations(path.join(databaseDir, 'migrations'))
      .filter(({ filename }) => filename <= '009_native_reservations.sql');
    const through008 = through009.slice(0, -1);
    const prior = through008.slice(0, -1);
    await query(ddl, readFileSync(path.join(databaseDir, 'schema.sql'), 'utf8'));
    await runner.migrate(ddl, prior);
    const before = await runner.history(ddl);
    assert.deepEqual(await runner.migrate(ddl, through008), ['008_native_agenda.sql']);
    const history = await runner.history(ddl);
    assert.deepEqual(history.slice(0, -1), before);
    assert.equal(history.at(-1).checksum, through008.at(-1).checksum);
    assert.deepEqual(await runner.migrate(ddl, through008), []);
    assert.deepEqual(await runner.migrate(ddl, through009), ['009_native_reservations.sql']);
    const through010 = runner
      .loadMigrations(path.join(databaseDir, 'migrations'))
      .filter(({ filename }) => filename <= '010_reservation_lifecycle.sql');
    assert.deepEqual(await runner.migrate(ddl, through010), ['010_reservation_lifecycle.sql']);

    await runner.migrate(ddl, runner.loadMigrations(path.join(databaseDir, 'migrations')));

    async function account(role) {
      const id = randomUUID();
      const token = randomBytes(32).toString('hex');
      await query(
        db,
        'INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,?)',
        [id, 'Usuário sintético', id.slice(0, 18), 'fixture-unused-secret', role],
      );
      await query(
        db,
        'INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))',
        [tokenHash(token), id],
      );
      return { id, cookie: 'lm_session=' + token };
    }
    const supervisor = await account(2);
    const operator = await account(3);
    runtime = require('../app').createRuntime({ database: db });
    // Only the HTTP transport is started in the fixture.
    await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    async function http(actor, method, resource, payload, source = origin) {
      const response = await fetch(origin + '/api/agenda' + resource, {
        method,
        headers: {
          Origin: source,
          ...(actor ? { Cookie: actor.cookie } : {}),
          ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      return {
        status: response.status,
        cache: response.headers.get('cache-control'),
        body: await response.json(),
      };
    }

    assert.equal((await http(null, 'GET', '')).status, 401);
    const unconfigured = await http(operator, 'GET', '');
    assert.deepEqual(unconfigured.body, {
      timeZone: null,
      date: null,
      professionals: [],
      canConfigure: false,
    });
    assert.equal(unconfigured.cache, 'no-store');
    assert.equal(
      (await http(operator, 'PUT', '/time-zone', { timeZone: 'America/Sao_Paulo' })).status,
      403,
    );
    assert.equal(
      (
        await http(
          supervisor,
          'PUT',
          '/time-zone',
          { timeZone: 'America/Sao_Paulo' },
          'https://fixture.invalid',
        )
      ).status,
      403,
    );
    assert.equal(
      (await http(supervisor, 'POST', '/professionals', { displayName: 'Profissional sintético' }))
        .status,
      409,
    );
    assert.equal(
      (await http(supervisor, 'PUT', '/time-zone', { timeZone: 'America/Sao_Paulo' })).status,
      200,
    );
    const pro = (
      await http(supervisor, 'POST', '/professionals', { displayName: 'Profissional sintético' })
    ).body;
    const resource = '/professionals/' + pro.id;
    const other = (
      await http(supervisor, 'POST', '/professionals', {
        displayName: 'Outro profissional sintético',
      })
    ).body;
    const ownerLock = mysql.createConnection(params);
    const waiterLock = mysql.createConnection(params);
    try {
      await query(ownerLock, 'START TRANSACTION');
      await agenda.lockProfessional(ownerLock, pro.id);
      assert.deepEqual(
        await agenda.activeBlocks(ownerLock, pro.id, 0, Number.MAX_SAFE_INTEGER),
        [],
      );
      await query(waiterLock, 'SET SESSION innodb_lock_wait_timeout=1');
      await query(waiterLock, 'START TRANSACTION');
      assert.equal((await agenda.lockProfessional(waiterLock, other.id)).id, other.id);
      await assert.rejects(agenda.lockProfessional(waiterLock, pro.id), {
        code: 'ER_LOCK_WAIT_TIMEOUT',
      });
    } finally {
      await query(waiterLock, 'ROLLBACK');
      await query(ownerLock, 'ROLLBACK');
      await close(waiterLock);
      await close(ownerLock);
    }
    assert.equal((await http(supervisor, 'PUT', '/time-zone', { timeZone: 'UTC' })).status, 409);
    assert.equal((await http(operator, 'GET', resource + '/configuration')).status, 403);
    const renamed = (
      await http(supervisor, 'PUT', resource, {
        revision: pro.revision,
        displayName: 'Profissional de teste',
      })
    ).body;
    assert.equal(renamed.revision, 2);
    const short = (
      await http(supervisor, 'POST', resource + '/services', {
        revision: renamed.revision,
        displayName: 'Serviço curto',
        durationMinutes: 30,
      })
    ).body;
    const long = (
      await http(supervisor, 'POST', resource + '/services', {
        revision: short.revision,
        displayName: 'Serviço longo',
        durationMinutes: 45,
      })
    ).body;

    const today = clock.dateAt(Date.now(), 'America/Sao_Paulo').add({ days: 7 });
    const nextDay = today.add({ days: 1 });
    const hours = [
      { weekday: today.dayOfWeek, startMinute: 540, endMinute: 660 },
      { weekday: today.dayOfWeek, startMinute: 1380, endMinute: 1440 },
      { weekday: nextDay.dayOfWeek, startMinute: 0, endMinute: 60 },
    ];
    const configured = await http(supervisor, 'PUT', resource + '/hours', {
      revision: long.revision,
      hours,
    });
    assert.equal(configured.status, 200);
    const getDay = (service, day = today) =>
      http(
        operator,
        'GET',
        resource + '/day?' + new URLSearchParams({ date: day.toString(), serviceId: service.id }),
      );
    const initialShort = (await getDay(short)).body;
    assert.equal(initialShort.professional.displayName, 'Profissional de teste');
    assert.equal(initialShort.offers[0].durationMinutes, 30);
    assert.equal(
      initialShort.offers[0].startMs,
      clock.blockInstant(today.toString() + 'T09:00', 'America/Sao_Paulo'),
    );
    assert.equal(
      initialShort.offers[0].endMs - initialShort.offers[0].startMs,
      30 * clock.minuteMs,
    );
    assert.equal((await getDay(long)).body.offers[0].durationMinutes, 45);
    const wrongProfessional = await http(
      operator,
      'GET',
      '/professionals/' +
        other.id +
        '/day?' +
        new URLSearchParams({ date: today.toString(), serviceId: short.id }),
    );
    assert.equal(wrongProfessional.status, 404);

    const blockInput = {
      revision: configured.body.revision,
      startLocal: today.toString() + 'T10:00',
      endLocal: today.toString() + 'T10:30',
    };
    assert.equal((await http(operator, 'POST', resource + '/blocks', blockInput)).status, 403);
    const competing = await Promise.all([
      http(supervisor, 'POST', resource + '/blocks', blockInput),
      http(supervisor, 'POST', resource + '/blocks', blockInput),
    ]);
    assert.deepEqual(competing.map(({ status }) => status).sort(), [200, 409]);
    const first = competing.find(({ status }) => status === 200).body;
    const blocked = (await getDay(short)).body;
    assert.ok(blocked.offers.length < initialShort.offers.length);
    assert.ok(blocked.offers.every((offer) => !agenda.overlaps(offer, first)));
    assert.ok(blocked.offers.some((offer) => offer.endMs === first.startMs));
    assert.ok(blocked.offers.some((offer) => offer.startMs === first.endMs));

    const changed = await http(supervisor, 'PUT', resource + '/hours', {
      revision: first.revision,
      hours: [{ ...hours[0], endMinute: 600 }, ...hours.slice(1)],
    });
    assert.equal(changed.status, 200);
    assert.deepEqual(changed.body.conflicts, [
      { id: first.id, startMs: first.startMs, endMs: first.endMs },
    ]);
    assert.equal((await getDay(short)).body.blocks[0].outsideHours, true);
    const longer = await http(supervisor, 'PUT', resource + '/services/' + short.id, {
      revision: changed.body.revision,
      displayName: 'Serviço curto revisado',
      durationMinutes: 40,
    });
    assert.equal(longer.status, 200);
    assert.equal((await getDay(short)).body.offers[0].durationMinutes, 40);
    assert.deepEqual((await getDay(short)).body.blocks[0], {
      id: first.id,
      startMs: first.startMs,
      endMs: first.endMs,
      outsideHours: true,
    });

    const overnight = await http(supervisor, 'POST', resource + '/blocks', {
      revision: longer.body.revision,
      startLocal: today.toString() + 'T23:30',
      endLocal: nextDay.toString() + 'T00:30',
    });
    assert.equal(overnight.status, 200);
    const todayView = (await getDay(short)).body;
    const nextView = (await getDay(short, nextDay)).body;
    assert.equal(todayView.bounds.endMs, nextView.bounds.startMs);
    assert.equal(nextView.date, nextDay.toString());
    assert.ok(todayView.blocks.some(({ id }) => id === overnight.body.id));
    assert.ok(nextView.blocks.some(({ id }) => id === overnight.body.id));
    assert.equal(
      (
        await http(supervisor, 'POST', resource + '/blocks/' + overnight.body.id + '/release', {
          revision: overnight.body.revision,
        })
      ).status,
      200,
    );
    assert.ok(
      !(await getDay(short, nextDay)).body.blocks.some(({ id }) => id === overnight.body.id),
    );

    const audit = await query(db, 'SELECT DISTINCT actor_id FROM app_audit');
    assert.deepEqual(
      audit.map(({ actor_id }) => actor_id),
      [supervisor.id],
    );
    assert.doesNotMatch(JSON.stringify(todayView), /patientId|contactId|requestId|sessionId/);
    assert.deepEqual(await query(db, 'SELECT id FROM app_agenda_bookings'), []);
  },
);
