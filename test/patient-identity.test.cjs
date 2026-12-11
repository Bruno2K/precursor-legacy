'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { query } = require('../src/platform/database');
const runner = require('../database/migration-runner');
const patients = require('../src/modules/patients');
const customers = require('../src/modules/customers');
const conversations = require('../src/modules/messaging/conversations');

const databaseDir = path.resolve(__dirname, '../database');
const migrations = runner.loadMigrations(path.join(databaseDir, 'migrations'));
const migration = migrations.find(({ filename }) => filename === '006_patient_identity.sql');
const previousMigrations = migrations.filter(({ filename }) => filename < migration.filename);

test('PREC-102 planeja somente a migração pendente e recusa checksum alterado', () => {
  const history = previousMigrations.map(({ filename, checksum }) => ({
    filename,
    checksum,
    state: 'applied',
  }));
  assert.deepEqual(runner.planMigrations([...previousMigrations, migration], history), [migration]);
  history.push({ ...migration, state: 'applied' });
  assert.deepEqual(runner.planMigrations([...previousMigrations, migration], history), []);
  history.at(-1).checksum = '0'.repeat(64);
  assert.throws(
    () => runner.planMigrations([...previousMigrations, migration], history),
    /Checksum alterado: 006_patient_identity/,
  );
});

test('PREC-102 exige revisão de supervisão antes de gravar', async () => {
  const actor = { id: 'fixture', perfil: 3 };
  const db = {
    getConnection() {
      assert.fail('A rejeição deve preceder o acesso ao banco.');
    },
  };
  for (const write of [patients.resolveContext, patients.correctContact, patients.retireContext])
    await assert.rejects(write(db, actor, { reviewed: true }), { code: 'FORBIDDEN' });
  await assert.rejects(patients.resolveContext(db, { ...actor, perfil: 2 }, {}), {
    code: 'VALIDATION',
  });
});

const port = Number(process.env.PREC102_MARIADB_PORT || 0);
test(
  'PREC-102 no MariaDB local: upgrade, escopo, telefone compartilhado, transferência e correção',
  { skip: !port && 'Use um banco MariaDB local, descartável e vazio.' },
  async (t) => {
    const mysql = require('mysql');
    const db = mysql.createPool({
      host: '127.0.0.1',
      port,
      database: 'prec102_fixture',
      user: 'prec102_fixture',
      password: 'prec102-local-test',
      charset: 'utf8mb4',
      multipleStatements: true,
    });
    t.after(
      () => new Promise((resolve, reject) => db.end((err) => (err ? reject(err) : resolve()))),
    );
    const ddl = mysql.createConnection(db.config.connectionConfig);
    t.after(
      () => new Promise((resolve, reject) => ddl.end((err) => (err ? reject(err) : resolve()))),
    );
    assert.deepEqual(await query(ddl, 'SHOW TABLES'), []);
    await query(ddl, readFileSync(path.join(databaseDir, 'schema.sql'), 'utf8'));
    assert.deepEqual(
      await runner.migrate(ddl, previousMigrations),
      previousMigrations.map(({ filename }) => filename),
    );

    const shared = '00000011';
    const corrected = '00000022';
    // The legacy conversation stores BIGINT. Use eight-digit fixture values that survive it.
    const sourcePhone = '10000011';
    const nextPhone = '10000022';
    const operator = { id: randomUUID(), perfil: 3 };
    const teammate = { id: randomUUID(), perfil: 3 };
    const supervisor = { id: randomUUID(), perfil: 2 };
    const sessionId = randomUUID();
    const unrelatedSessionId = randomUUID();
    const addConversation = (id, number, actor) =>
      query(db, 'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname) VALUES (?,?,?,?)', [
        id,
        number,
        actor.id,
        'Operador sintético',
      ]);
    await addConversation(sessionId, sourcePhone, operator);
    await addConversation(unrelatedSessionId, '10000033', teammate);
    await query(db, 'INSERT INTO crm_customers (mobile,full_name) VALUES (?,?)', [
      sourcePhone,
      'CRM sintético',
    ]);
    const oldJournal = await runner.history(ddl);
    assert.deepEqual(await runner.migrate(ddl, [...previousMigrations, migration]), [
      migration.filename,
    ]);
    const journal = await runner.history(ddl);
    assert.deepEqual(journal.slice(0, -1), oldJournal);
    assert.equal(journal.at(-1).checksum, migration.checksum);
    assert.equal(journal.at(-1).state, 'applied');
    assert.deepEqual(await runner.migrate(ddl, [...previousMigrations, migration]), []);
    await assert.rejects(
      runner.migrate(ddl, [...previousMigrations, { ...migration, checksum: 'f'.repeat(64) }]),
      /Checksum alterado: 006_patient_identity/,
    );
    assert.deepEqual(await runner.history(ddl), journal);
    assert.deepEqual(await query(db, 'SELECT id FROM app_patients'), []);
    assert.equal((await customers.load(db, operator, sourcePhone)).nome, 'CRM sintético');
    assert.equal(
      await patients.readContext(db, operator, { sessionId, contextId: randomUUID() }),
      null,
    );

    const first = {
      sessionId,
      contextId: randomUUID(),
      displayName: 'Paciente sintético A',
      reviewed: true,
      relationship: 'self',
      expectedMobile: sourcePhone + '@c.us',
    };
    const second = {
      ...first,
      contextId: randomUUID(),
      displayName: 'Paciente sintético B',
      relationship: 'representative',
    };
    await assert.rejects(
      patients.resolveContext(db, supervisor, { ...first, expectedMobile: shared }),
      { code: 'CONFLICT' },
    );
    await assert.rejects(
      patients.resolveContext(db, supervisor, { ...first, expectedMobile: 'inválido' }),
      { code: 'VALIDATION' },
    );
    await assert.rejects(
      patients.resolveContext(db, supervisor, { ...first, patientId: randomUUID() }),
      { code: 'VALIDATION' },
    );
    const [a, retry] = await Promise.all([
      patients.resolveContext(db, supervisor, first),
      patients.resolveContext(db, supervisor, first),
    ]);
    const b = await patients.resolveContext(db, supervisor, second);
    assert.deepEqual(a, retry);
    assert.notEqual(a.patientId, b.patientId);
    assert.notEqual(a.contactLinkId, b.contactLinkId);
    assert.equal((await query(db, 'SELECT id FROM app_patient_contacts')).length, 1);
    await assert.rejects(
      patients.resolveContext(db, supervisor, { ...second, contextId: first.contextId }),
      { code: 'CONFLICT' },
    );
    await assert.rejects(patients.readContext(db, teammate, first), { code: 'FORBIDDEN' });
    assert.deepEqual(await patients.readContext(db, supervisor, second), b);
    assert.equal(
      await patients.readContext(db, teammate, {
        sessionId: unrelatedSessionId,
        contextId: a.contextId,
      }),
      null,
    );

    await query(db, 'INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,3)', [
      teammate.id,
      'Operador sintético',
      'fixture-prec102',
      'synthetic-disabled-secret',
    ]);
    await conversations.transfer(db, operator, { sessionid: sessionId, targetId: teammate.id });
    await assert.rejects(patients.readContext(db, operator, first), { code: 'FORBIDDEN' });
    assert.deepEqual(await patients.readContext(db, teammate, first), a);
    await assert.rejects(
      patients.correctContact(db, supervisor, {
        ...first,
        contactLinkId: b.contactLinkId,
        replacementMobile: corrected,
      }),
      { code: 'CONFLICT' },
    );
    const correction = { ...first, contactLinkId: a.contactLinkId, replacementMobile: nextPhone };
    const results = await Promise.allSettled([
      patients.correctContact(db, supervisor, correction),
      patients.correctContact(db, supervisor, correction),
    ]);
    const [success] = results.filter(({ status }) => status === 'fulfilled');
    const [conflict] = results.filter(({ status }) => status === 'rejected');
    assert.equal(conflict.reason.code, 'CONFLICT');
    const replacement = success.value;
    assert.equal(replacement.patientId, a.patientId);
    assert.notEqual(replacement.contactLinkId, a.contactLinkId);
    assert.deepEqual(await patients.readContext(db, teammate, first), {
      contextId: a.contextId,
      status: 'review_required',
    });
    assert.deepEqual(await patients.readContext(db, teammate, second), b);
    assert.equal((await customers.load(db, teammate, sourcePhone)).nome, 'CRM sintético');

    const nextSessionId = randomUUID();
    await addConversation(nextSessionId, nextPhone, teammate);
    const nextContext = {
      sessionId: nextSessionId,
      contextId: randomUUID(),
      reviewed: true,
      relationship: 'self',
      expectedMobile: nextPhone,
      patientId: a.patientId,
    };
    assert.equal(
      (await patients.resolveContext(db, supervisor, nextContext)).contactLinkId,
      replacement.contactLinkId,
    );
    await patients.retireContext(db, supervisor, first);
    assert.equal(await patients.readContext(db, teammate, first), null);

    const { insertId: closedStatus } = await query(
      db,
      'INSERT INTO tab_statusen (descricao) VALUES (?)',
      ['Encerramento sintético'],
    );
    await conversations.close(db, teammate, { mobile: sourcePhone, status: closedStatus });
    await assert.rejects(patients.readContext(db, supervisor, second), { code: 'FORBIDDEN' });
    const reusedSessionId = randomUUID();
    await addConversation(reusedSessionId, sourcePhone, teammate);
    assert.equal(
      await patients.readContext(db, teammate, {
        sessionId: reusedSessionId,
        contextId: a.contextId,
      }),
      null,
    );
    const reusedContext = {
      ...first,
      sessionId: reusedSessionId,
      contextId: randomUUID(),
      displayName: 'Paciente sintético C',
    };
    const c = await patients.resolveContext(db, supervisor, reusedContext);
    assert.notEqual(c.patientId, a.patientId);
    assert.notEqual(c.patientId, b.patientId);
    assert.equal((await query(db, 'SELECT id FROM app_patient_contacts')).length, 2);

    const [historical] = await query(
      db,
      `SELECT cp.patient_id,cp.contact_link_id,cp.retired_at,l.revoked_at,c.mobile
       FROM app_conversation_patient_contexts cp
       JOIN app_patient_contact_links l ON l.id=cp.contact_link_id
       JOIN app_patient_contacts c ON c.id=l.contact_id WHERE cp.id=?`,
      [a.contextId],
    );
    assert.equal(historical.patient_id, a.patientId);
    assert.equal(historical.contact_link_id, a.contactLinkId);
    assert.equal(historical.mobile, sourcePhone);
    assert.ok(historical.retired_at);
    assert.ok(historical.revoked_at);
    const [closed] = await query(db, 'SELECT sessionid FROM tab_encerrain WHERE sessionid=?', [
      sessionId,
    ]);
    assert.equal(closed.sessionid, sessionId);

    assert.deepEqual(
      await patients.correctContact(db, supervisor, {
        ...reusedContext,
        contactLinkId: c.contactLinkId,
        replacementMobile: null,
      }),
      { patientId: c.patientId, contactLinkId: null },
    );
    assert.deepEqual(await patients.readContext(db, teammate, reusedContext), {
      contextId: c.contextId,
      status: 'review_required',
    });
    const audit = await query(
      db,
      'SELECT actor_id,action,resource_id FROM app_audit WHERE actor_id=?',
      [supervisor.id],
    );
    assert.ok(
      audit.some(
        (row) => row.action === 'patient_contact.corrected' && row.resource_id === a.contactLinkId,
      ),
    );
    assert.equal(audit.filter((row) => row.action === 'patient_contact.corrected').length, 1);
    assert.ok(audit.every((row) => row.resource_id.length === 36));
  },
);
