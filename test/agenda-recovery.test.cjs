'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql');
const { query } = require('../src/platform/database');
const { tokenHash } = require('../src/platform/security');
const { assertCompatible } = require('../database/preflight');
const runner = require('../database/migration-runner');
const agenda = require('../src/modules/agenda');
const clock = require('../src/modules/agenda/clock');
const patients = require('../src/modules/patients');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.PREC4_MARIADB_PORT || 0);

test('Sprint 4 valida entradas sem acessar o banco', async () => {
  const db = { getConnection: () => assert.fail('Não deve acessar o banco') };
  const actor = { id: randomUUID(), perfil: 3 };
  await assert.rejects(agenda.recovery.tasks.schedule(db, actor, { dueDate: '2099-02-30' }), {
    code: 'VALIDATION',
  });
  await assert.rejects(
    agenda.recovery.waitlist.createOffer(db, actor, randomUUID(), { validMinutes: 0 }),
    { code: 'VALIDATION' },
  );
  await assert.rejects(
    agenda.recovery.waitlist.enroll(db, actor, { serviceId: randomUUID(), preference: 'invalid' }),
    { code: 'VALIDATION' },
  );
  await assert.rejects(agenda.recovery.views.worklist(db, null), { code: 'FORBIDDEN' });
});

test(
  'PREC-401–404: upgrade, HTTP, concorrência e privacidade no MariaDB',
  {
    skip: !port && 'Requer MariaDB descartável (PREC4_MARIADB_PORT).',
    timeout: 60_000,
  },
  async (t) => {
    const config = {
      host: '127.0.0.1',
      port,
      database: 'prec4_fixture',
      user: 'prec4_fixture',
      password: 'prec4-local-test',
      timezone: 'Z',
      charset: 'utf8mb4',
      multipleStatements: true,
    };
    const db = mysql.createPool(config);
    let runtime;
    t.after(async () => {
      if (runtime) await new Promise((resolve) => runtime.io.close(resolve));
      await new Promise((resolve) => db.end(resolve));
    });
    Object.assign(process.env, {
      LOCAL_TEST_MODE: 'true',
      ENABLE_PROVIDER_SENDS: 'false',
      MESSAGING_PROVIDER: 'otima',
      OTIMA_TEXT_URL: 'http://127.0.0.1:9/disabled',
      OTIMA_TEMPLATE_URL: 'http://127.0.0.1:9/disabled',
    });

    assert.deepEqual(await query(db, 'SHOW TABLES'), [], 'Use apenas base descartável vazia.');
    await query(db, await readFile(path.join(root, 'database/schema.sql'), 'utf8'));
    const migrations = runner.loadMigrations(path.join(root, 'database/migrations'));
    const throughRecovery = migrations.filter(
      ({ filename }) => filename <= '015_agenda_recovery.sql',
    );
    await runner.migrate(db, throughRecovery.slice(0, -1));
    const ledger = await runner.history(db);

    async function account(name, perfil) {
      const actor = { id: randomUUID(), perfil, token: randomBytes(32).toString('hex') };
      await query(
        db,
        'INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,?)',
        [actor.id, name, name, 'fixture-unused', perfil],
      );
      await query(
        db,
        'INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))',
        [tokenHash(actor.token), actor.id],
      );
      return actor;
    }
    const supervisor = await account('Gestão sintética', 2);
    const operator = await account('Recepção A', 3);
    const outsider = await account('Recepção B', 3);
    const sharedNumber = '10004000';
    const sessionId = randomUUID();
    const unauthorizedSession = randomUUID();
    await query(
      db,
      'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname) VALUES (?,?,?,?),(?,?,?,?)',
      [
        sessionId,
        sharedNumber,
        operator.id,
        'Recepção A',
        unauthorizedSession,
        '10004001',
        outsider.id,
        'Recepção B',
      ],
    );
    const link = (displayName, session = sessionId, mobile = sharedNumber) =>
      patients.resolveContext(db, supervisor, {
        sessionId: session,
        contextId: randomUUID(),
        expectedMobile: mobile,
        displayName,
        relationship: 'representative',
        reviewed: true,
      });
    const [patient, sharedPatient] = [await link('Ana Sintética'), await link('Bia Sintética')];
    const releasedPatient = await link('Cris Sintética');
    const hiddenPatient = await link('Dani Sintética', unauthorizedSession, '10004001');
    await query(db, 'INSERT INTO tab_logs (id,sessionid,msgtext) VALUES (?,?,?)', [
      randomUUID(),
      sessionId,
      'CONTEUDO DE OUTRO PACIENTE',
    ]);
    await query(db, 'INSERT INTO crm_customers (mobile,full_name) VALUES (?,?)', [
      sharedNumber,
      'CRM de teste',
    ]);
    const legacy = await query(db, 'SELECT * FROM crm_customers');
    const zone = 'America/Sao_Paulo';
    await agenda.configureZone(db, supervisor, { timeZone: zone });
    const professional = await agenda.createProfessional(db, supervisor, {
      displayName: 'Profissional de teste',
    });
    const service = { id: randomUUID(), revision: professional.revision };
    await query(
      db,
      `INSERT INTO app_agenda_services (id,professional_id,display_name,duration_minutes)
      VALUES (?,?,'Consulta sintética',30)`,
      [service.id, professional.id],
    );
    const today = clock.dateAt(Date.now(), zone);
    const future = today.add({ days: 2 }).toString();
    const before = today.subtract({ days: 7 }).toString();
    const ms = (date, time) => clock.blockInstant(date + 'T' + time, zone);
    await agenda.replaceHours(db, supervisor, professional.id, {
      revision: service.revision,
      hours: Array.from({ length: 7 }, (_, i) => ({
        weekday: i + 1,
        startMinute: 480,
        endMinute: 1080,
      })),
    });
    // Preserve a real 014-era booking in the upgrade fixture.
    const absence = randomUUID();
    await query(
      db,
      `
    INSERT INTO app_agenda_bookings (id,operation_id,operation_hash,professional_id,service_id,patient_id,
        session_id,context_id,duration_minutes,start_ms,end_ms,created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        absence,
        randomUUID(),
        'a'.repeat(64),
        professional.id,
        service.id,
        patient.patientId,
        sessionId,
        patient.contextId,
        30,
        ms(before, '09:00'),
        ms(before, '09:30'),
        operator.id,
      ],
    );
    const preMigration = await query(db, 'SELECT * FROM app_agenda_bookings');
    assert.deepEqual(await runner.migrate(db, throughRecovery), ['015_agenda_recovery.sql']);
    assert.deepEqual(await runner.migrate(db, throughRecovery), []);
    assert.deepEqual((await runner.history(db)).slice(0, -1), ledger);
    assert.deepEqual(await query(db, 'SELECT * FROM crm_customers'), legacy);
    assert.deepEqual(await query(db, 'SELECT * FROM app_agenda_bookings'), preMigration);
    await runner.migrate(db, migrations);
    assert.equal((await assertCompatible(db)).compatible, true);

    runtime = require('../app').createRuntime({ database: db });
    await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    async function http(actor, route, payload, expected = 200, method = payload ? 'POST' : 'GET') {
      const response = await fetch(origin + '/api/agenda' + route, {
        method,
        headers: {
          Origin: origin,
          ...(actor ? { Cookie: 'lm_session=' + actor.token } : {}),
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      const body = await response.json();
      assert.ok([expected].flat().includes(response.status), route + ' ' + JSON.stringify(body));
      return body;
    }
    const base = '/recovery';
    const home = () => http(operator, base);
    const book = (time, who = releasedPatient, expected = 200) =>
      http(
        operator,
        '/bookings',
        {
          operationId: randomUUID(),
          sessionId: who.sessionId,
          contextId: who.contextId,
          startMs: ms(future, time),
          durationMinutes: 30,
          professionalId: professional.id,
          serviceId: service.id,
        },
        expected,
      );
    async function release(time) {
      const { id } = await book(time);
      await http(operator, '/bookings/' + id + '/cancel', {
        revision: 1,
        reason: 'patient_request',
      });
      return base + '/released/' + id;
    }
    const permission = (who, allowed) =>
      http(
        supervisor,
        '/pilot/permission',
        {
          sessionId: who.sessionId,
          contextId: who.contextId,
          allowed,
          reviewed: true,
          origin: 'clinic_record',
        },
        200,
        'PUT',
      );
    const policy = (paused, revision) =>
      http(
        supervisor,
        '/pilot/policy',
        {
          paused,
          revision,
          leadMinutes: 1440,
          windowStart: 0,
          windowEnd: 1440,
        },
        200,
        'PUT',
      );
    await permission(patient, true);
    await permission(sharedPatient, true);
    const offerInput = (entryId) => ({ entryId, validMinutes: 30, reviewed: true });
    const accept = { decision: 'accept', reviewed: true };
    const enroll = (who, availableUntil = '17:00') =>
      http(operator, base + '/waitlist', {
        contextId: who.contextId,
        serviceId: service.id,
        preference: 'selected',
        availableFrom: future + 'T08:30',
        availableUntil: future + 'T' + availableUntil,
      });
    const profile = (who, actor = operator, expected = 200) =>
      http(actor, base + '/profiles/' + who.contextId, undefined, expected);
    await profile(hiddenPatient, operator, 403);
    await profile(patient, outsider, 403);
    await profile(patient, null, 401);
    assert.equal((await home()).contexts.length, 3);
    assert.deepEqual(
      (await http(operator, base + '?patient=Ana')).contexts.map((x) => x.patientName),
      ['Ana Sintética'],
    );

    const first = await enroll(patient);
    const second = await enroll(sharedPatient);
    await enroll(releasedPatient, '08:50');
    const firstSlot = await release('09:00');
    assert.deepEqual(
      (await http(operator, firstSlot + '/candidates')).candidates.map((row) => row.id),
      [first.id, second.id],
    );
    await http(operator, firstSlot + '/offers', offerInput(first.id), 409);
    await policy(false, 1);
    await http(operator, base + '/waitlist/' + first.id + '/withdraw', {});
    assert.deepEqual(
      (await http(operator, firstSlot + '/candidates')).candidates.map((row) => row.id),
      [second.id],
    );

    const responseRoute = (id) => base + '/offers/' + id + '/response';
    const pending = await http(operator, firstSlot + '/offers', offerInput(second.id));
    await query(db, 'UPDATE app_agenda_recovery_offers SET expires_ms=? WHERE id=?', [
      Date.now() - 1000,
      pending.id,
    ]);
    assert.equal((await http(operator, responseRoute(pending.id), accept)).state, 'expired');
    const nextOffer = await http(operator, firstSlot + '/offers', offerInput(second.id));
    const concurrent = await Promise.all([
      http(operator, responseRoute(nextOffer.id), accept),
      http(operator, responseRoute(nextOffer.id), accept),
    ]);
    assert.equal(concurrent[0].state, 'accepted');
    assert.deepEqual(concurrent[0], concurrent[1]);
    assert.equal(
      (
        await query(db, 'SELECT COUNT(*) AS n FROM app_agenda_bookings WHERE operation_id=?', [
          nextOffer.id,
        ])
      )[0].n,
      1,
    );

    const raceEntry = await enroll(sharedPatient);
    const raceSlot = await release('10:00');
    const raceOffer = await http(operator, raceSlot + '/offers', offerInput(raceEntry.id));
    const [assistedRace, directRace] = await Promise.all([
      http(operator, responseRoute(raceOffer.id), accept),
      book('10:00', releasedPatient, [200, 409]),
    ]);
    if (assistedRace.state === 'accepted') {
      assert.equal(directRace.error, 'CONFLICT');
    } else {
      assert.equal(assistedRace.state, 'manual_review');
      assert.ok(directRace.id);
      await http(operator, responseRoute(raceOffer.id), { decision: 'resolve', reviewed: true });
    }
    assert.equal(
      (
        await query(
          db,
          "SELECT COUNT(*) AS n FROM app_agenda_bookings WHERE professional_id=? AND start_ms=? AND status='scheduled'",
          [professional.id, ms(future, '10:00')],
        )
      )[0].n,
      1,
    );

    const third = await enroll(patient);
    const secondSlot = await release('11:00');
    const blocked = await http(operator, secondSlot + '/offers', offerInput(third.id));
    await book('11:00'); // Another desk took the native slot before the assisted reply arrived.
    assert.equal((await http(operator, responseRoute(blocked.id), accept)).state, 'manual_review');
    assert.equal(
      (await http(operator, responseRoute(blocked.id), { decision: 'resolve', reviewed: true }))
        .state,
      'resolved_manually',
    );

    const thirdSlot = await release('12:00');
    const opposed = await http(operator, thirdSlot + '/offers', offerInput(third.id));
    await http(supervisor, '/pilot/opposition', {
      sessionId,
      contextId: patient.contextId,
      reviewed: true,
    });
    assert.deepEqual((await http(operator, thirdSlot + '/candidates')).candidates, []);
    assert.equal((await http(operator, responseRoute(opposed.id), accept)).state, 'ineligible');
    assert.equal(
      (
        await query(db, 'SELECT COUNT(*) AS n FROM app_agenda_bookings WHERE operation_id=?', [
          opposed.id,
        ])
      )[0].n,
      0,
    );

    const attendance = '/bookings/' + absence + '/attendance';
    await http(operator, attendance, { revision: 1, status: 'no_show' });
    await http(operator, attendance, { revision: 1, status: 'no_show' }, 409);
    let task = (await home()).tasks.find((x) => x.kind === 'no_show');
    assert.equal(
      (await http(operator, base + '/tasks/' + task.id, { action: 'preview' })).state,
      'opposed',
    );
    await http(supervisor, attendance, {
      revision: 2,
      status: 'completed',
      reason: 'attendance_record_error',
    });
    assert.equal(
      (await http(operator, base + '/tasks/' + task.id, { action: 'preview' })).state,
      'corrected',
    );
    await http(supervisor, attendance, {
      revision: 3,
      status: 'no_show',
      reason: 'attendance_record_error',
    });
    assert.equal((await home()).tasks.find((x) => x.kind === 'no_show').id, task.id);
    await book('14:00', patient);
    assert.equal(
      (await http(operator, base + '/tasks/' + task.id, { action: 'preview' })).state,
      'rebooked',
    );

    const schedule = { contextId: patient.contextId, operationId: randomUUID(), dueDate: future };
    const follow = await http(operator, base + '/tasks', schedule);
    assert.deepEqual(await http(operator, base + '/tasks', schedule), follow);
    assert.equal(
      (await http(operator, base + '/tasks/' + follow.id, { action: 'preview' })).state,
      'not_due',
    );
    const snapshot = await profile(patient);
    assert.ok(snapshot.events.some((x) => x.kind === 'conversation' && x.action === 'linked'));
    assert.ok(
      snapshot.events.some((x) => x.kind === 'booking' && x.action === 'attendance_corrected'),
    );
    assert.ok(snapshot.events.some((x) => x.kind === 'no_show' && x.action === 'corrected'));
    assert.ok(snapshot.events.some((x) => x.kind === 'no_show' && x.action === 'rebooked'));
    assert.deepEqual(snapshot.next, [{ kind: 'follow_up', dueDate: future }]);
    assert.doesNotMatch(
      JSON.stringify(snapshot),
      /Bia Sintética|CONTEUDO DE OUTRO PACIENTE|10004000/,
    );
    assert.ok((await profile(sharedPatient)).events.every((x) => x.kind !== 'no_show'));

    if (process.env.PREC4_PLAYWRIGHT_MODULE) {
      const browserSession = randomUUID();
      const phone = '10004002';
      await query(db, 'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname) VALUES (?,?,?,?)', [
        browserSession,
        phone,
        operator.id,
        'Recepção A',
      ]);
      const browserPatient = await link('Eva Sintética', browserSession, phone);
      await permission(browserPatient, true);
      await release('15:00');
      const { id: browserPast } = await book('16:00', browserPatient);
      await query(db, 'UPDATE app_agenda_bookings SET start_ms=?,end_ms=? WHERE id=?', [
        ms(before, '10:00'),
        ms(before, '10:30'),
        browserPast,
      ]);

      const { chromium } = require(process.env.PREC4_PLAYWRIGHT_MODULE);
      const browser = await chromium.launch({
        executablePath: process.env.PREC4_CHROMIUM || '/usr/bin/chromium',
        args: ['--no-sandbox'],
      });
      try {
        const browserContext = await browser.newContext();
        await browserContext.addCookies([
          { name: 'lm_session', value: operator.token, url: origin },
        ]);
        const page = await browserContext.newPage();
        page.setDefaultTimeout(8_000);
        await page.goto(origin + '/atendente/agenda.html');
        await page.getByLabel('Data', { exact: true }).fill(before);
        await page.getByRole('button', { name: 'Consultar horários' }).click();
        await page.getByRole('button', { name: 'Reservas', exact: true }).click();
        await page.getByRole('button', { name: /Abrir reserva.*10:00/ }).click();
        await page.getByLabel('Presença após o horário').selectOption('no_show');
        await page.getByRole('button', { name: 'Lançar presença' }).click();
        await page.getByText('Presença registrada.', { exact: true }).waitFor();

        await page.getByRole('button', { name: 'Vagas e retornos', exact: true }).click();
        const panel = page.locator('#agenda-recovery');
        await panel.getByLabel('Filtrar por paciente').waitFor();
        await panel.getByLabel('Filtrar por paciente').fill('Eva');
        await panel.getByRole('button', { name: 'Buscar ou atualizar' }).click();
        await panel
          .getByLabel('Paciente vinculado')
          .getByRole('option', { name: /Eva Sintética/ })
          .waitFor({ state: 'attached' });
        await panel
          .getByLabel('Paciente vinculado')
          .selectOption({ label: 'Eva Sintética · por representante' });
        await panel.getByRole('button', { name: 'Abrir perfil' }).click();
        await panel.getByRole('heading', { name: 'Linha do tempo' }).waitFor();
        assert.match(await panel.locator('[data-profile]').innerText(), /Agendamento · Falta/);
        assert.match(await panel.locator('[data-profile]').innerText(), /Recuperação após falta/);
        await panel.getByRole('button', { name: /^Tarefas ·/ }).click();
        await panel
          .locator('li')
          .filter({ hasText: /Eva Sintética · (Recuperação|Retorno)/ })
          .getByRole('button', { name: 'Conferir política de contato' })
          .click();
        await panel.getByText('Contato elegível agora.', { exact: false }).waitFor();

        await panel.getByRole('button', { name: 'Perfil do paciente', exact: true }).click();
        await panel
          .getByLabel('Serviço e profissional')
          .selectOption({ label: 'Consulta sintética · Profissional de teste' });
        await panel
          .getByLabel('Preferência')
          .selectOption({ label: 'Somente o profissional selecionado' });
        await panel.getByLabel('Disponível a partir de').fill(future + 'T14:30');
        await panel.getByLabel('Disponível até').fill(future + 'T15:45');
        await panel.getByRole('button', { name: 'Incluir na lista' }).click();
        await panel.getByText('Paciente incluído na lista de espera.', { exact: true }).waitFor();
        await panel.getByRole('button', { name: /^Vagas liberadas ·/ }).click();
        const slot = panel.getByLabel('Vaga liberada');
        const label = (await slot.getByRole('option').allTextContents()).find((value) =>
          value.includes('15:00'),
        );
        await slot.selectOption({ label });
        await panel.getByRole('button', { name: 'Consultar candidatos' }).click();
        await panel
          .getByRole('combobox', { name: /^Candidato/ })
          .selectOption({ label: '1. Eva Sintética' });
        await panel.getByLabel('Identidade e canal conferidos', { exact: true }).check();
        await panel.getByRole('button', { name: 'Preparar oferta individual' }).click();
        await panel.getByText('Oferta preparada até', { exact: false }).waitFor();
        await panel
          .getByLabel('Resposta verificada pela recepção')
          .selectOption({ label: 'Aceitou' });
        await panel.getByLabel('Identidade e autoridade conferidas').check();
        await panel.getByRole('button', { name: 'Registrar resposta' }).click();
        await panel.getByText('Aceite registrado. Reserva criada na agenda.').waitFor();
        await panel.getByRole('button', { name: 'Perfil do paciente', exact: true }).click();
        assert.match(
          await panel.locator('[data-profile]').innerText(),
          /Encerrada por reagendamento/,
        );
        assert.equal(
          await panel
            .locator('li')
            .filter({ hasText: /Eva Sintética · Recuperação/ })
            .getByRole('button', { name: 'Conferir política de contato' })
            .count(),
          0,
        );

        await panel
          .getByLabel('Data de retorno na clínica')
          .fill(today.add({ days: 3 }).toString());
        await panel.getByRole('button', { name: 'Programar retorno' }).click();
        await panel.getByText('Retorno administrativo programado.', { exact: true }).waitFor();
        await panel.getByRole('button', { name: /^Tarefas ·/ }).click();
        await panel
          .locator('li')
          .filter({ hasText: /Eva Sintética · (Recuperação|Retorno)/ })
          .getByRole('button', { name: 'Conferir política de contato' })
          .click();
        await panel.getByText('O retorno está programado para uma data futura.').waitFor();
        await page.goto(
          origin +
            '/atendente/agenda.html?origem=solicitacoes#recoveryContext=' +
            browserPatient.contextId,
        );
        await panel
          .locator('[data-profile]')
          .getByRole('heading', { name: 'Eva Sintética' })
          .waitFor();
        t.diagnostic(
          'Chromium: falta na Agenda, perfil por nome, lista de espera, oferta e aceite, supressão após reagendamento e retorno futuro.',
        );
      } catch (error) {
        const page = browser.contexts()[0]?.pages()[0];
        if (page) t.diagnostic(await page.locator('#agenda-recovery').innerText());
        throw error;
      } finally {
        await browser.close();
      }
    }

    await patients.retireContext(db, supervisor, {
      sessionId,
      contextId: patient.contextId,
      reviewed: true,
    });
    await profile(patient, operator, 409);
    const replacement = await patients.resolveContext(db, supervisor, {
      sessionId,
      contextId: randomUUID(),
      expectedMobile: sharedNumber,
      patientId: patient.patientId,
      relationship: 'representative',
      reviewed: true,
    });
    const afterCorrection = await profile(replacement);
    assert.ok(
      afterCorrection.events.some((x) => x.kind === 'conversation' && x.action === 'retired'),
    );
    assert.ok(
      afterCorrection.events.some(
        (x) => x.kind === 'booking' && x.action === 'attendance_corrected',
      ),
    );
    await query(db, 'UPDATE tab_atendein SET fkto=? WHERE sessionid=?', [outsider.id, sessionId]);
    await profile(replacement, operator, 403);
    assert.equal((await profile(replacement, outsider)).patientName, 'Ana Sintética');

    assert.equal((await query(db, 'SELECT COUNT(*) AS n FROM app_outbox'))[0].n, 0);
  },
);
