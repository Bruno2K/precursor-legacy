'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { query } = require('../src/platform/database');
const { hashPassword } = require('../src/platform/security');
const runner = require('../database/migration-runner');
const { assertCompatible } = require('../database/preflight');
const clock = require('../src/modules/agenda/clock');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.PREC204_MARIADB_PORT || 0);

test(
  'PREC-204 ensaia 007 → 010, dois atendentes e reinício real do app',
  {
    skip: !port && 'Use uma base MariaDB local, vazia e descartável.',
    timeout: 45_000,
  },
  async (t) => {
    const mysql = require('mysql');
    const db = mysql.createConnection({
      host: '127.0.0.1',
      port,
      database: 'prec204_fixture',
      user: 'prec204_fixture',
      password: 'prec204-local-test',
      charset: 'utf8mb4',
      multipleStatements: true,
    });
    const scratch = await mkdtemp(path.join(tmpdir(), 'prec204-cutover-'));
    let app;
    function stop(handle) {
      if (handle.child.exitCode === null && handle.child.signalCode === null)
        handle.child.kill('SIGTERM');
      return handle.finished;
    }
    t.after(async () => {
      if (app) await stop(app);
      await new Promise((resolve, reject) => db.end((err) => (err ? reject(err) : resolve())));
      await rm(scratch, { recursive: true, force: true });
    });
    const lease = createServer();
    await new Promise((resolve, reject) => {
      lease.once('error', reject);
      lease.listen(0, '127.0.0.1', resolve);
    });
    const httpPort = lease.address().port;
    await new Promise((resolve) => lease.close(resolve));
    const origin = 'http://127.0.0.1:' + httpPort;
    const env = {
      PATH: process.env.PATH,
      TZ: 'America/Los_Angeles',
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: String(httpPort),
      DB_HOST: '127.0.0.1',
      DB_PORT: String(port),
      DB_DATABASE: 'prec204_fixture',
      DB_USER: 'prec204_fixture',
      DB_PASSWORD: 'prec204-local-test',
      DB_TIMEZONE_OFFSET: '+00:00',
      ALLOWED_ORIGINS: origin,
      COOKIE_SECURE: 'false',
      LOCAL_TEST_MODE: 'true',
      ENABLE_PROVIDER_SENDS: 'false',
      MESSAGING_PROVIDER: 'otima',
      OTIMA_TEXT_URL: 'http://127.0.0.1:9/disabled',
      OTIMA_TEMPLATE_URL: 'http://127.0.0.1:9/disabled',
      OTIMA_MEDIA_URL: 'http://127.0.0.1:9/disabled',
    };
    function run(file, args = []) {
      const child = spawn(process.execPath, [path.join(root, file), ...args], {
        cwd: scratch,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const result = { child, output: '' };
      child.stdout.on('data', (data) => {
        result.output += data;
      });
      child.stderr.on('data', (data) => {
        result.output += data;
      });
      result.finished = once(child, 'close').then(([code]) => code);
      return result;
    }
    async function migrationCommand(command) {
      const process = run('scripts/database.cjs', [command]);
      assert.equal(await process.finished, 0, process.output);
      return process.output;
    }
    async function ready(handle) {
      for (let attempts = 0; attempts < 150; attempts++) {
        if (handle.child.exitCode !== null)
          assert.fail('App encerrou antes da prontidão: ' + handle.output);
        const response = await fetch(origin + '/health/ready').catch(() => null);
        if (response?.ok) return;
        await pause(100);
      }
      assert.fail('App não passou na prontidão: ' + handle.output);
    }
    async function http(actor, method, route, data) {
      const response = await fetch(origin + route, {
        method,
        headers: {
          Origin: origin,
          ...(actor?.cookie ? { Cookie: actor.cookie } : {}),
          ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      return {
        status: response.status,
        body: await response.json(),
        cookie: response.headers.get('set-cookie')?.split(';')[0],
      };
    }

    const directory = path.join(root, 'database');
    const all = runner.loadMigrations(path.join(directory, 'migrations'));
    const through007 = all.filter(({ filename }) => filename < '008');
    assert.deepEqual(await query(db, 'SHOW TABLES'), []);
    const schema = await readFile(path.join(directory, 'schema.sql'), 'utf8');
    await query(db, schema);
    await runner.migrate(db, through007);
    const priorLedger = await runner.history(db);
    const phone = '10002044';
    const [management, first, second] = [
      { id: randomUUID(), user: 'gestao.fixture', role: 2 },
      { id: randomUUID(), user: 'recepcao.a.fixture', role: 3 },
      { id: randomUUID(), user: 'recepcao.b.fixture', role: 3 },
    ];
    const fixturePassword = 'Somente teste PREC-204';
    const hash = await hashPassword(fixturePassword);
    for (const actor of [management, first, second])
      await query(
        db,
        'INSERT INTO tab_usuarios (id,perfil,nome,usuario,senha) VALUES (?,?,?,?,?)',
        [actor.id, actor.role, 'Equipe sintética', actor.user, hash],
      );
    const activeSession = randomUUID(),
      closedSession = randomUUID();
    await query(
      db,
      'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname,name,protocolo) VALUES (?,?,?,?,?,?)',
      [activeSession, phone, first.id, 'Recepção sintética', 'Contato sintético', 'LEGADO-204'],
    );
    await query(db, 'INSERT INTO crm_customers (mobile,full_name) VALUES (?,?)', [
      phone,
      'CRM sintético',
    ]);
    await query(
      db,
      'INSERT INTO tab_filain (mobile,name,sessionBotCcs,protocolo,origem) VALUES (?,?,?,?,?)',
      ['10002045', 'Fila sintética', randomUUID(), 'FILA-204', 'fixture'],
    );
    await query(
      db,
      'INSERT INTO tab_encerrain (sessionid,mobile,fkto,fkname,name,transfer) VALUES (?,?,?,?,?,0)',
      [closedSession, '10002046', first.id, 'Recepção sintética', 'Histórico sintético'],
    );
    await query(
      db,
      'INSERT INTO tab_logs (id,sessionid,fromid,fromname,toid,toname,msgdir,msgtype,msgtext) VALUES (?,?,?,?,?,?,?,?,?)',
      [
        randomUUID(),
        closedSession,
        '10002046',
        'Contato sintético',
        first.id,
        'Recepção sintética',
        'i',
        'chat',
        'Histórico sanitizado',
      ],
    );
    const patients = [randomUUID(), randomUUID()];
    for (const id of patients)
      await query(db, 'INSERT INTO app_patients (id,display_name) VALUES (?,?)', [
        id,
        'Paciente sintético',
      ]);

    const legacyTables = [
      'crm_customers',
      'tab_atendein',
      'tab_filain',
      'tab_encerrain',
      'tab_logs',
    ];
    const legacy = async () =>
      Promise.all(legacyTables.map((table) => query(db, 'SELECT * FROM ' + table)));
    const before = await legacy();
    const oldStart = run('src/start.js');
    assert.equal(await oldStart.finished, 1, oldStart.output);
    assert.match(oldStart.output, /schema_preflight_failed/);
    const pending = await migrationCommand('status');
    for (const { filename } of all.slice(7)) assert.ok(pending.includes(filename + ': pending'));
    const migrated = await migrationCommand('migrate');
    for (const { filename } of all.slice(7)) assert.ok(migrated.includes(filename));
    const after = await migrationCommand('status');
    for (const { filename } of all) assert.ok(after.includes(filename + ': applied'));
    assert.match(await migrationCommand('migrate'), /Nenhuma migração pendente/);
    const journal = await runner.history(db);
    assert.deepEqual(journal.slice(0, 7), priorLedger);
    assert.throws(() => runner.planMigrations(through007, journal), /ausente no código: 008/);
    assert.deepEqual(await legacy(), before);
    assert.equal((await assertCompatible(db)).compatible, true);
    for (const table of ['app_agenda_bookings', 'app_agenda_blocks'])
      assert.deepEqual(await query(db, 'SELECT id FROM ' + table), []);
    t.diagnostic(
      '007 povoada → 008–010: journal e linhas legadas iguais, pré-verificação íntegra, zero reservas/bloqueios importados.',
    );

    app = run('src/start.js');
    await ready(app);
    for (const actor of [management, first, second]) {
      const login = await http(null, 'POST', '/auth/login', {
        fkname: actor.user,
        fkpass: fixturePassword,
        app: actor.role === 2 ? 2 : 3,
      });
      assert.equal(login.status, 200);
      actor.cookie = login.cookie;
    }
    const socket = require('socket.io-client').io(origin, {
      transports: ['websocket'],
      reconnection: false,
      extraHeaders: { Origin: origin, Cookie: first.cookie },
    });
    try {
      await new Promise((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      async function read(event, payload) {
        const [eventResponse, ack] = await Promise.all([
          once(socket, event),
          socket.timeout(3000).emitWithAck(event, payload),
        ]);
        assert.equal(ack.ok, true);
        return eventResponse[0];
      }
      const assigned = await read('bi-atendein', {});
      assert.ok(
        JSON.parse(assigned.contacts).some((contact) => contact.sessionid === activeSession),
      );
      assert.equal((await read('get_cliInfo', { mobile: phone })).nome, 'CRM sintético');
      const history = await read('bi-historyone', { sessionid: closedSession });
      assert.equal(JSON.parse(history.logs)[0].msgtext, 'Histórico sanitizado');
    } finally {
      socket.close();
    }

    const base = '/api/agenda';
    assert.equal(
      (await http(first, 'PUT', base + '/time-zone', { timeZone: 'America/Sao_Paulo' })).status,
      403,
    );
    assert.equal(
      (await http(management, 'PUT', base + '/time-zone', { timeZone: 'America/Sao_Paulo' }))
        .status,
      200,
    );
    const pro = (
      await http(management, 'POST', base + '/professionals', {
        displayName: 'Profissional sintético',
      })
    ).body;
    const route = base + '/professionals/' + pro.id;
    const service = (
      await http(management, 'POST', route + '/services', {
        revision: 1,
        displayName: 'Serviço sintético',
        durationMinutes: 45,
      })
    ).body;
    const day = clock.dateAt(Date.now(), 'America/Sao_Paulo').add({ days: 7 });
    const hours = await http(management, 'PUT', route + '/hours', {
      revision: service.revision,
      hours: [{ weekday: day.dayOfWeek, startMinute: 540, endMinute: 780 }],
    });
    assert.equal(hours.status, 200);
    const local = (value) => day.toString() + 'T' + value;
    const at = (value) => clock.blockInstant(local(value), 'America/Sao_Paulo');
    const block = await http(management, 'POST', route + '/blocks', {
      revision: hours.body.revision,
      startLocal: local('10:00'),
      endLocal: local('11:00'),
    });
    assert.equal(block.status, 200);
    const intents = patients.map((patientId) => ({
      operationId: randomUUID(),
      professionalId: pro.id,
      serviceId: service.id,
      patientId,
      confirmedPatient: true,
      startMs: at('09:00'),
      durationMinutes: 45,
    }));
    const reserve = (actor, data) => http(actor, 'POST', base + '/bookings', data);
    const actors = [first, second];
    const race = await Promise.all(actors.map((actor, index) => reserve(actor, intents[index])));
    assert.deepEqual(race.map(({ status }) => status).sort(), [200, 409]);
    const won = race.findIndex(({ status }) => status === 200);
    const booking = race[won].body;
    const lost = 1 - won;
    const snapshots = async () =>
      Promise.all([
        query(db, 'SELECT id,status,revision,start_ms,end_ms FROM app_agenda_bookings'),
        query(db, 'SELECT id,start_ms,end_ms,released_at FROM app_agenda_blocks'),
      ]);
    const beforeRestart = await snapshots();
    assert.equal(beforeRestart[0].length, 1);
    assert.equal(beforeRestart[1].length, 1);
    const reservationRoute = base + '/bookings/' + booking.id;

    const previousPid = app.child.pid;
    assert.equal(await stop(app), 0, app.output);
    app = run('src/start.js');
    await ready(app);
    assert.notEqual(app.child.pid, previousPid);
    assert.deepEqual(await snapshots(), beforeRestart);
    assert.deepEqual(await reserve(actors[won], intents[won]), race[won]);
    assert.equal((await reserve(actors[lost], intents[lost])).status, 409);
    assert.equal((await http(actors[lost], 'GET', reservationRoute)).status, 403);
    t.diagnostic(
      'Dois logins reais: HTTP 200/409. SIGTERM e novo processo: mesma reserva e bloqueio; 200 idempotente/409 persistente; consulta fora do escopo 403.',
    );

    const changed = await http(actors[won], 'POST', reservationRoute + '/reschedule', {
      revision: 1,
      startMs: at('11:00'),
    });
    assert.equal(changed.status, 200);
    const replayMoved = await reserve(actors[won], intents[won]);
    assert.deepEqual(replayMoved.body, {
      ...booking,
      startMs: at('11:00'),
      endMs: at('11:45'),
      revision: 2,
    });
    assert.equal(
      (
        await http(actors[won], 'POST', reservationRoute + '/cancel', {
          revision: 2,
          reason: 'patient_request',
        })
      ).status,
      200,
    );
    const replayCancelled = await reserve(actors[won], intents[won]);
    assert.deepEqual(replayCancelled.body, {
      ...replayMoved.body,
      status: 'cancelled',
      revision: 3,
    });
    const audit = await query(
      db,
      'SELECT actor_id,action,resource_id FROM app_audit WHERE action LIKE ? ORDER BY id',
      ['agenda.%'],
    );
    const collisions = audit.filter(({ action }) => action === 'agenda.capacity_conflict_reserved');
    assert.equal(collisions.length, 2);
    assert.ok(
      collisions.every(
        ({ actor_id, resource_id }) => actor_id === actors[lost].id && resource_id === pro.id,
      ),
    );
    assert.equal(audit.filter(({ action }) => action === 'agenda.booking_created').length, 1);
    assert.deepEqual(
      (await snapshots()).map((rows) => rows.length),
      [1, 1],
    );
    for (const table of ['app_inbox', 'app_outbox', 'app_receipts'])
      assert.deepEqual(await query(db, 'SELECT * FROM ' + table), []);
    assert.deepEqual(await legacy(), before);
    t.diagnostic(
      'Legado: carteira, CRM e histórico via Socket.IO. Retry após remarcação e cancelamento devolve a revisão atual; um único agendamento; inbox/outbox/recibos vazios.',
    );
  },
);
