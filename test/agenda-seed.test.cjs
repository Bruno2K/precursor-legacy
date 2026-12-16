'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const mysql = require('mysql');
const runner = require('../database/migration-runner');
const { query } = require('../src/platform/database');
const { hashPassword } = require('../src/platform/security');
const { transfer } = require('../src/modules/messaging/conversations');
const agenda = require('../src/modules/agenda');

const exec = promisify(execFile);
const root = path.resolve(__dirname, '..');
const port = Number(process.env.AGENDA_SEED_MARIADB_PORT || 0);
const database = 'precseed_fixture';

test(
  'Seed da agenda recusa base ou modo incorretos e preserva o exercício em MariaDB',
  { skip: !port && 'Use uma base MariaDB local vazia e descartável.', timeout: 30_000 },
  async (t) => {
    const config = {
      host: '127.0.0.1',
      port,
      database,
      user: 'root',
      password: '',
      multipleStatements: true,
      charset: 'utf8mb4',
    };
    const db = mysql.createPool(config);
    t.after(
      () => new Promise((resolve, reject) => db.end((err) => (err ? reject(err) : resolve()))),
    );
    assert.deepEqual(await query(db, 'SHOW TABLES'), [], 'exige uma base descartável vazia');
    await query(db, await readFile(path.join(root, 'database/schema.sql'), 'utf8'));
    const migrations = runner.loadMigrations(path.join(root, 'database/migrations'));
    await runner.migrate(db, migrations.slice(0, -1));
    async function cli(more = [], changeEnv = {}, confirmation = 'AGENDA-SINTETICA') {
      return exec(
        process.execPath,
        [
          'scripts/seed-agenda-homologacao.cjs',
          '--confirm',
          confirmation,
          '--database',
          database,
          '--operator-a',
          'hml-agenda-a',
          '--operator-b',
          'hml-agenda-b',
          '--supervisor',
          'hml-agenda-gestao',
          ...more,
        ],
        {
          cwd: root,
          env: {
            PATH: process.env.PATH,
            TZ: 'America/Los_Angeles',
            DB_HOST: config.host,
            DB_PORT: String(port),
            DB_DATABASE: database,
            DB_USER: config.user,
            DB_PASSWORD: config.password,
            LOCAL_TEST_MODE: 'true',
            ENABLE_PROVIDER_SENDS: 'false',
            ...changeEnv,
          },
        },
      ).then(({ stdout }) => JSON.parse(stdout));
    }
    const total = async (table) => (await query(db, `SELECT COUNT(*) AS n FROM ${table}`))[0].n;
    for (const flags of [
      { LOCAL_TEST_MODE: undefined },
      { ENABLE_PROVIDER_SENDS: undefined },
      { ENABLE_PROVIDER_SENDS: 'true' },
    ])
      await assert.rejects(cli([], flags), /exige LOCAL_TEST_MODE/);
    await assert.rejects(cli([], { DB_DATABASE: 'outra_base' }), /igual a DB_DATABASE/);
    await assert.rejects(cli([], {}, 'incorreta'), /Informe --confirm/);
    await assert.rejects(cli(), /Migrações pendentes:/);
    assert.equal(await total('tab_atendein'), 0);
    assert.equal(await total('app_audit'), 0);
    await runner.migrate(db, migrations);
    const last = migrations.at(-1);
    await query(db, 'UPDATE app_schema_migrations SET checksum=? WHERE filename=?', [
      '0'.repeat(64),
      last.filename,
    ]);
    await assert.rejects(cli(), /[Cc]hecksum/);
    assert.equal(await total('tab_atendein'), 0);
    await query(db, 'UPDATE app_schema_migrations SET checksum=? WHERE filename=?', [
      last.checksum,
      last.filename,
    ]);

    const [a, b, supervisor] = [
      ['hml-agenda-a', 3],
      ['hml-agenda-b', 3],
      ['hml-agenda-gestao', 2],
    ].map(([login, perfil]) => ({ id: randomUUID(), login, perfil }));
    const password =
      process.env.AGENDA_SEED_BROWSER_PASSWORD || randomBytes(24).toString('base64url');
    const hash = await hashPassword(password);
    await query(db, 'INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES ?', [
      [a, b, supervisor].map((actor) => [actor.id, actor.login, actor.login, hash, actor.perfil]),
    ]);
    await query(db, "UPDATE app_agenda_settings SET time_zone='America/Sao_Paulo' WHERE id=1");
    await query(
      db,
      "INSERT INTO tab_outbound (mobile,msg,status) VALUES ('0','fixture isolada',1)",
    );
    await query(
      db,
      "INSERT INTO app_outbox (id,client_key,endpoint,payload,payload_hash,state) VALUES (?,?,?,?,?,'sent')",
      [randomUUID(), 'fixture-test', 'fixture', '{}', 'a'.repeat(64)],
    );
    await query(
      db,
      "INSERT INTO tab_filain (mobile,name) VALUES (12025550100,'Registro de colisão')",
    );
    await assert.rejects(cli(), /Colisão com registro existente em tab_filain/);
    assert.equal(await total('tab_atendein'), 0);
    assert.equal(await total('app_patients'), 0);
    assert.equal(await total('app_audit'), 0);
    await query(db, 'DELETE FROM tab_filain WHERE mobile=12025550100');

    const preview = await cli(['--dry-run']);
    assert.equal(preview.status, 'planned');
    assert.equal(preview.timeZone, 'America/Sao_Paulo');
    assert.equal(await total('app_audit'), 0);
    const outputs = await Promise.all([cli(), cli()]);
    assert.deepEqual(outputs.map((entry) => entry.status).sort(), ['created', 'existing']);
    const created = outputs.find((entry) => entry.status === 'created');
    assert.equal(created.futureDay, preview.futureDay);
    assert.equal(created.pastDay, preview.pastDay);
    for (const [table, expected] of [
      ['tab_atendein', 2],
      ['tab_logs', 4],
      ['app_patients', 2],
      ['app_patient_contact_links', 2],
      ['app_conversation_patient_contexts', 2],
      ['app_attendance_requests', 2],
      ['app_agenda_professionals', 2],
      ['app_agenda_services', 2],
      ['app_agenda_hours', 10],
      ['app_agenda_blocks', 1],
      ['app_agenda_bookings', 1],
      ['app_audit', 1],
    ])
      assert.equal(await total(table), expected, table);
    const current = await query(
      db,
      `SELECT a.sessionid,a.fkto,a.name,p.id AS patient,p.display_name,r.state,r.intent
      FROM tab_atendein a
      JOIN app_conversation_patient_contexts c ON c.session_id=a.sessionid
      JOIN app_patient_contact_links l ON l.id=c.contact_link_id AND l.revoked_at IS NULL
      JOIN app_patients p ON p.id=l.patient_id
      JOIN app_attendance_requests r ON r.context_id=c.id ORDER BY a.name`,
    );
    assert.deepEqual(
      current.map((row) => [row.fkto, row.state, row.intent]),
      [
        [a.id, 'open', 'first_appointment'],
        [b.id, 'open', 'follow_up'],
      ],
    );
    assert.notEqual(current[0].patient, current[1].patient);
    assert.deepEqual(
      current.map(({ name, display_name }) => [name, display_name]),
      [
        ['Aurora Pétala de Giz', 'Aurora Pétala de Giz'],
        ['Bento Rio de Papel', 'Bento Rio de Papel'],
      ],
    );
    await query(db, 'UPDATE app_patients SET display_name=? WHERE id=?', [
      'Aurora · revisão da recepção',
      current[0].patient,
    ]);
    await transfer(db, supervisor, { sessionid: current[0].sessionid, targetId: b.id }, true);
    const [past] = await query(db, 'SELECT id FROM app_agenda_bookings');
    await agenda.recordAttendance(db, b, past.id, { status: 'no_show', revision: 1 });
    await agenda.recordAttendance(db, supervisor, past.id, {
      status: 'completed',
      revision: 2,
      reason: 'attendance_record_error',
    });
    await query(db, 'DELETE FROM tab_logs WHERE sessionid=? ORDER BY dt DESC LIMIT 1', [
      current[0].sessionid,
    ]);
    assert.equal((await cli()).status, 'existing');
    assert.equal(
      (await query(db, 'SELECT display_name FROM app_patients WHERE id=?', [current[0].patient]))[0]
        .display_name,
      'Aurora · revisão da recepção',
    );
    assert.equal(
      (
        await query(db, 'SELECT fkto FROM tab_atendein WHERE sessionid=?', [current[0].sessionid])
      )[0].fkto,
      b.id,
    );
    assert.deepEqual(
      (await query(db, 'SELECT status,revision FROM app_agenda_bookings')).map(
        ({ status, revision }) => [status, revision],
      ),
      [['completed', 3]],
    );
    assert.equal(await total('app_agenda_booking_events'), 2);
    assert.equal(await total('tab_logs'), 3);
    assert.equal(await total('tab_outbound'), 1);
    assert.equal(await total('app_outbox'), 1);

    // Restaura apenas a atribuição pelo fluxo existente para o smoke opcional no Chromium.
    await transfer(db, supervisor, { sessionid: current[0].sessionid, targetId: a.id }, true);
  },
);
