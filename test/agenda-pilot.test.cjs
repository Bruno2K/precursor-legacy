'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql');
const { query } = require('../src/platform/database');
const { hashPassword, tokenHash } = require('../src/platform/security');
const runner = require('../database/migration-runner');
const { transfer } = require('../src/modules/messaging').conversations;

const port = Number(process.env.PREC304_MARIADB_PORT || 0);
const demo = process.env.PREC304_DEMO === 'true';
const fixture = {
  host: '127.0.0.1',
  port,
  user: 'root',
  database: 'prec304_fixture',
  multipleStatements: true,
  charset: 'utf8mb4',
};
const digest = (value) => createHash('sha256').update(value).digest('hex');

test(
  'PREC-304: painel e fila no app, escopo, transferência e concorrência em MariaDB',
  {
    skip: !port && 'Use uma base MariaDB local, vazia e descartável.',
    timeout: demo ? 30 * 60_000 : 30_000,
  },
  async (t) => {
    const db = mysql.createPool(fixture);
    const ddl = mysql.createConnection(fixture);
    const runtime = require('../app').createRuntime({ database: db });
    t.after(() => runtime.stop());
    t.after(() => new Promise((resolve) => db.end(resolve)));
    t.after(() => new Promise((resolve) => ddl.end(resolve)));
    for (const [key, value] of Object.entries({
      LOCAL_TEST_MODE: 'true',
      ENABLE_PROVIDER_SENDS: 'false',
    })) {
      const previous = process.env[key];
      process.env[key] = value;
      t.after(() => {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
      });
    }
    assert.deepEqual(await query(ddl, 'SHOW TABLES'), []);
    const directory = path.join(__dirname, '../database');
    await query(ddl, await readFile(path.join(directory, 'schema.sql'), 'utf8'));
    await runner.migrate(ddl, runner.loadMigrations(path.join(directory, 'migrations')));
    await query(db, "UPDATE app_agenda_settings SET time_zone='America/Sao_Paulo' WHERE id=1");

    const password = demo
      ? process.env.PREC304_DEMO_PASSWORD
      : randomBytes(24).toString('base64url');
    if (demo && (!password || password.length < 20))
      throw Error('Defina uma senha descartável com pelo menos 20 caracteres para o ensaio local.');
    const hash = await hashPassword(password);
    async function account(login, name, perfil) {
      const id = randomUUID();
      const token = randomBytes(32).toString('hex');
      await query(
        db,
        'INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,?)',
        [id, name, login, hash, perfil],
      );
      await query(
        db,
        'INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))',
        [tokenHash(token), id],
      );
      return { id, login, perfil, cookie: 'lm_session=' + token };
    }
    const [a, b, supervisor, backup] = await Promise.all([
      account('ensaio-a', 'Recepção A', 3),
      account('ensaio-b', 'Recepção B', 3),
      account('ensaio-gestao', 'Supervisão A', 2),
      account('ensaio-apoio', 'Supervisão B', 2),
    ]);
    const professional = randomUUID();
    const service = randomUUID();
    await query(
      db,
      "INSERT INTO app_agenda_professionals (id,display_name) VALUES (?,'Equipe fictícia')",
      [professional],
    );
    await query(
      db,
      "INSERT INTO app_agenda_services (id,professional_id,display_name,duration_minutes) VALUES (?,?,'Retorno fictício',30)",
      [service, professional],
    );

    const now = Date.now();
    let sequence = 0;
    async function booking({
      owner = a,
      offset = 24,
      status = 'scheduled',
      confirmed = false,
      opposed = false,
    } = {}) {
      const id = randomUUID(),
        patient = randomUUID(),
        contact = randomUUID(),
        link = randomUUID();
      const sessionId = randomUUID(),
        contextId = randomUUID();
      const phone = '120255501' + String(20 + sequence++).padStart(2, '0');
      const start = now + offset * 3_600_000;
      await query(
        db,
        "INSERT INTO app_patients (id,display_name) VALUES (?,'Nome privado de fixture')",
        [patient],
      );
      await query(db, 'INSERT INTO app_patient_contacts (id,mobile) VALUES (?,?)', [
        contact,
        phone,
      ]);
      await query(
        db,
        "INSERT INTO tab_atendein (sessionid,mobile,name,fkto,fkname) VALUES (?,?,'Nome privado de fixture',?,'Recepção')",
        [sessionId, phone, owner.id],
      );
      await query(
        db,
        `INSERT INTO app_patient_contact_links (id,patient_id,contact_id,relationship,scope,verified_by)
      VALUES (?,?,?,'self','administrative_scheduling',?)`,
        [link, patient, contact, supervisor.id],
      );
      await query(
        db,
        `INSERT INTO app_conversation_patient_contexts
      (id,session_id,patient_id,contact_link_id,created_patient,resolved_by) VALUES (?,?,?,?,1,?)`,
        [contextId, sessionId, patient, link, supervisor.id],
      );
      await query(
        db,
        `INSERT INTO app_agenda_bookings
      (id,operation_id,operation_hash,professional_id,service_id,patient_id,session_id,context_id,duration_minutes,start_ms,end_ms,created_by,status)
      VALUES (?,?,?,?,?,?,?,?,30,?,?,?,?)`,
        [
          id,
          randomUUID(),
          digest(id),
          professional,
          service,
          patient,
          sessionId,
          contextId,
          start,
          start + 1_800_000,
          owner.id,
          status,
        ],
      );
      if (confirmed)
        await query(
          db,
          'INSERT INTO app_agenda_booking_confirmations (booking_id,booking_revision,actor_id) VALUES (?,1,?)',
          [id, owner.id],
        );
      if (opposed)
        await query(
          db,
          'INSERT INTO app_agenda_reminder_opposition (contact_id,actor_id) VALUES (?,?)',
          [contact, supervisor.id],
        );
      return { id, sessionId, contextId };
    }

    const confirmed = await booking({ confirmed: true });
    const pending = await booking();
    const cancelled = await booking({ status: 'cancelled' });
    const overdue = await booking({ offset: -2 });
    const failed = await booking();
    const uncertain = await booking();
    const opposed = await booking({ opposed: true });
    const other = await booking({ owner: b });
    const paused = await booking();
    async function reminder(entry, state, code) {
      const id = randomUUID();
      await query(
        db,
        `INSERT INTO app_outbox (id,client_key,endpoint,payload,payload_hash,state,error_code)
      VALUES (?,?,'AGENDA_REMINDER','{}',?,?,?)`,
        [id, id, digest(id), state, code],
      );
      await query(
        db,
        `INSERT INTO app_agenda_reminder_jobs (outbox_id,booking_id,booking_revision,policy_revision,due_ms)
      VALUES (?,?,1,1,?)`,
        [id, entry.id, now - 10_000],
      );
      return id;
    }
    await reminder(overdue, 'accepted', null);
    await reminder(failed, 'failed', 'TRANSPORT_REJECTED');
    const transferable = await reminder(uncertain, 'uncertain', 'TRANSPORT_OUTCOME_UNKNOWN');
    await reminder(opposed, 'suppressed', 'OPPOSED');
    await reminder(paused, 'suppressed', 'PILOT_PAUSED');
    const unbound = randomUUID();
    await query(
      db,
      `INSERT INTO app_agenda_reminder_responses (id,event_key,intent,disposition,code)
    VALUES (?,?,'unknown','review_required','REFERENCE_REQUIRED')`,
      [unbound, digest(unbound)],
    );

    await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    const oldOrigins = process.env.ALLOWED_ORIGINS;
    process.env.ALLOWED_ORIGINS = origin;
    t.after(() => {
      if (oldOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = oldOrigins;
    });
    if (demo) {
      console.info('Ensaio local em ' + origin + '/atendente/ · Ctrl+C para encerrar.');
      await new Promise((resolve) => process.once('SIGINT', resolve));
      return;
    }
    async function http(actor, route = '', method = 'GET', body) {
      const response = await fetch(origin + '/api/agenda' + route, {
        method,
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          ...(actor ? { Cookie: actor.cookie } : {}),
        },
        body: body == null ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    }
    const dashboard = (actor) => http(actor, '/pilot');
    const close = (actor, kind, id, action = 'close') =>
      http(actor, '/pilot/exceptions/' + kind + '/' + id, 'POST', { action, revision: 1 });
    const staff = await dashboard(a);
    assert.equal(staff.status, 200);
    assert.equal(staff.body.paused, true);
    assert.ok(staff.body.bookings.find((row) => row.id === confirmed.id).confirmed);
    assert.ok(!staff.body.bookings.find((row) => row.id === pending.id).confirmed);
    assert.equal(staff.body.bookings.find((row) => row.id === cancelled.id).status, 'cancelled');
    assert.equal(staff.body.bookings.find((row) => row.id === opposed.id).eligibility, 'opposed');
    assert.ok(!staff.body.bookings.some((row) => row.id === other.id));
    assert.ok(!staff.body.exceptions.some((row) => row.id === unbound));
    assert.ok(staff.body.exceptions.some((row) => row.state === 'no_response'));
    assert.equal(staff.body.exceptions.find((row) => row.bookingId === failed.id).state, 'failed');
    assert.equal(staff.body.exceptions.find((row) => row.id === transferable).owner, 'Recepção A');
    assert.doesNotMatch(
      JSON.stringify(staff.body),
      /1202555|Nome privado|contextId":"|sessionId":"/,
    );
    const management = await dashboard(supervisor);
    assert.equal(management.body.canConfigure, true);
    assert.ok(management.body.exceptions.some((row) => row.id === unbound));
    assert.equal((await http(null, '/pilot')).status, 401);
    assert.equal((await http(a, '/pilot/policy', 'PUT', management.body.policy)).status, 403);
    assert.equal(
      (
        await http(a, '/pilot/permission', 'PUT', {
          ...pending,
          allowed: true,
          reviewed: true,
          origin: 'phone',
        })
      ).status,
      403,
    );
    assert.equal(
      (await http(b, '/bookings/' + pending.id + '/reminder', 'POST', { revision: 1 })).status,
      403,
    );
    assert.equal((await close(a, 'response', unbound, 'claim')).status, 403);

    const firstClaim = await Promise.all([
      close(supervisor, 'response', unbound, 'claim'),
      close(backup, 'response', unbound, 'claim'),
    ]);
    assert.deepEqual(firstClaim.map((entry) => entry.status).sort(), [200, 409]);
    const assignee = firstClaim[0].status === 200 ? supervisor : backup;
    assert.equal((await close(assignee, 'response', unbound)).status, 200);

    await transfer(db, supervisor, { sessionid: uncertain.sessionId, targetId: b.id }, true);
    assert.equal((await close(a, 'reminder', transferable)).status, 403);
    const afterTransfer = await dashboard(b);
    assert.equal(
      afterTransfer.body.exceptions.find((row) => row.id === transferable).owner,
      'Recepção B',
    );
    const closes = await Promise.all([
      close(b, 'reminder', transferable),
      close(b, 'reminder', transferable),
    ]);
    assert.deepEqual(closes.map((entry) => entry.status).sort(), [200, 409]);
    assert.ok(!(await dashboard(b)).body.exceptions.some((row) => row.id === transferable));

    const change = { ...management.body.policy, paused: false };
    assert.equal((await http(supervisor, '/pilot/policy', 'PUT', change)).status, 200);
    assert.equal((await http(supervisor, '/pilot/policy', 'PUT', change)).status, 409);
    const permission = {
      sessionId: pending.sessionId,
      contextId: pending.contextId,
      allowed: true,
      reviewed: true,
      origin: 'phone',
    };
    assert.equal((await http(supervisor, '/pilot/permission', 'PUT', permission)).status, 200);
    assert.equal(
      (await http(a, '/bookings/' + pending.id + '/reminder', 'POST', { revision: 1 })).status,
      200,
    );
    const [prepared] = await query(
      db,
      'SELECT o.state FROM app_outbox o JOIN app_agenda_reminder_jobs j ON j.outbox_id=o.id WHERE j.booking_id=?',
      [pending.id],
    );
    assert.equal(prepared.state, 'pending');
  },
);
