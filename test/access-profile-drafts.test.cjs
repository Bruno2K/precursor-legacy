'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const mysql = require('mysql');
const { query } = require('../src/platform/database');
const { hashPassword } = require('../src/platform/security');
const { assertCompatible } = require('../database/preflight');
const runner = require('../database/migration-runner');

const port = Number(process.env.PA02_MARIADB_PORT || 0);
test(
  'PA-02: copia independente, prévia com escopo e conflito sem alteração no acesso',
  { skip: !port && 'Use um banco MariaDB local vazio com envios desligados.', timeout: 30000 },
  async (t) => {
    assert.equal(process.env.LOCAL_TEST_MODE, 'true');
    assert.equal(process.env.ENABLE_PROVIDER_SENDS, 'false');
    const db = mysql.createPool({
      host: '127.0.0.1',
      port,
      database: 'pa02_fixture',
      user: 'pa02_fixture',
      password: 'pa02-local-test',
      charset: 'utf8mb4',
      multipleStatements: true,
      connectionLimit: 12,
    });
    let runtime;
    const oldOrigins = process.env.ALLOWED_ORIGINS;
    t.after(async () => {
      if (runtime) await runtime.stop();
      await new Promise((resolve) => db.end(resolve));
      if (oldOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = oldOrigins;
    });
    const q = (sql, params) => query(db, sql, params);
    assert.deepEqual(await q('SHOW TABLES'), []);
    await q(readFileSync('database/schema.sql', 'utf8'));
    const migrations = runner.loadMigrations('database/migrations');
    const conn = await new Promise((resolve, reject) =>
      db.getConnection((error, connection) => (error ? reject(error) : resolve(connection))),
    );

    const password = 'PA02-sintetica-local-42';
    const hash = await hashPassword(password);
    const [manager, legacy, bia, rui] = Array.from({ length: 4 }, randomUUID);
    const [reception, finance, hr] = Array.from({ length: 3 }, randomUUID);
    const [rec, fin] = Array.from({ length: 2 }, randomUUID);
    const workshop = () =>
      Promise.all([
        q('SELECT id,perfil,status,userLock,work_absent FROM tab_usuarios ORDER BY id'),
        q('SELECT team_id,user_id FROM app_team_members ORDER BY team_id,user_id'),
        q('SELECT sessionid,fkto,work_team_id,work_revision FROM tab_atendein ORDER BY sessionid'),
        q('SELECT * FROM app_audit ORDER BY id'),
        q('SELECT user_id,token_hash FROM app_sessions ORDER BY user_id,token_hash'),
        q('SELECT * FROM app_team_work_events ORDER BY actor_id,operation_id'),
        q('SELECT COUNT(*) AS total FROM app_outbox'),
      ]);
    try {
      await runner.migrate(
        conn,
        migrations.filter(({ filename }) => filename < '023'),
      );
      await q('INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES ?', [
        [
          [manager, 'Gestora QA', 'gestor', hash, 1],
          [legacy, 'Supervisor legado QA', 'legado', hash, 2],
          [bia, 'Bia de Vidro', 'bia', hash, 3],
          [rui, 'Rui de Papel', 'rui', hash, 3],
        ],
      ]);
      await q('INSERT INTO app_teams (id,name,receives_conversations,receives_requests) VALUES ?', [
        [
          [reception, 'Recepção', 1, 1],
          [finance, 'Financeiro', 1, 1],
          [hr, 'RH', 0, 1],
        ],
      ]);
      await q('INSERT INTO app_team_members (team_id,user_id) VALUES ?', [
        [
          [reception, bia],
          [finance, bia],
          [finance, rui],
        ],
      ]);
      await q(
        'INSERT INTO tab_atendein (sessionid,mobile,name,protocolo,work_team_id,fkto,fkname) VALUES ?',
        [
          [
            [rec, '550000092001', 'Pessoa Recepção', 'REC-01', reception, '', ''],
            [fin, '550000092002', 'Pessoa Financeiro', 'FIN-01', finance, '', ''],
          ],
        ],
      );
      const previous = await runner.history(conn);
      const before = await workshop();
      await assert.rejects(
        assertCompatible(conn),
        /Migrações pendentes: 023_access_profile_drafts/,
      );
      assert.deepEqual(await runner.migrate(conn, migrations), [
        '023_access_profile_drafts.sql',
        '024_effective_access.sql',
        '025_journey_triage.sql',
      ]);
      assert.deepEqual((await runner.history(conn)).slice(0, previous.length), previous);
      assert.deepEqual(await runner.migrate(conn, migrations), []);
      assert.ok((await assertCompatible(conn)).compatible);
      assert.deepEqual(await workshop(), before);
    } finally {
      conn.release();
    }

    runtime = require('../app').createRuntime({ database: db });
    await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    const api = '/api/access-profiles';
    async function login(user, app = 2) {
      const response = await fetch(origin + '/auth/login', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fkname: user, fkpass: password, app }),
      });
      assert.equal(response.status, 200);
      return response.headers.get('set-cookie').split(';')[0];
    }
    async function call(cookie, route = api, input, method = 'POST', requestOrigin = origin) {
      const response = await fetch(origin + route, {
        headers: { Origin: requestOrigin, Cookie: cookie, 'Content-Type': 'application/json' },
        ...(input && { method, body: JSON.stringify(input) }),
      });
      return { status: response.status, body: await response.json() };
    }
    const gestor = await login('gestor');
    const second = await login('gestor');
    const supervisor = await login('legado');
    const operator = await login('bia', 3);
    const queue = '/api/team-work?team=' + finance;
    const queueBefore = await call(operator, queue);
    const before = await workshop();
    const empty = await call(gestor);
    const reference = empty.body.models[0];
    assert.equal(reference.name, 'Recepção');
    assert.equal(reference.status, 'reference');
    assert.equal(empty.body.models.length, 1);
    for (const cookie of [supervisor, operator]) {
      assert.equal((await call(cookie)).status, 403);
      assert.equal((await call(cookie, api + '/preview', reference)).status, 403);
      assert.equal((await call(cookie, api, { ...reference, id: randomUUID() })).status, 403);
    }

    const id = randomUUID();
    const grants = reference.grants.map((grant) =>
      grant.action === 'work.claim' ? { ...grant, teamIds: [reception] } : grant,
    );
    const copy = { id, name: 'Recepção teste', sourceRevision: reference.revision, grants };
    const original = await call(gestor, api + '/recepcao/duplicate', copy);
    assert.equal(original.status, 201);
    assert.equal(original.body.status, 'draft');
    assert.equal(original.body.sourceId, 'recepcao');
    assert.ok(
      original.body.grants.some(
        ({ action, teamIds }) =>
          action === 'work.claim' && teamIds.length === 1 && teamIds[0] === reception,
      ),
    );
    const repeated = await call(gestor, api + '/recepcao/duplicate', copy);
    assert.deepEqual(repeated, original);
    assert.equal(
      (await call(gestor, api + '/recepcao/duplicate', { ...copy, name: 'Outra intenção' })).status,
      409,
    );
    assert.equal(
      (await call(gestor, api, { id: randomUUID(), name: 'Vazio', baseRole: 1, grants: [] }))
        .status,
      201,
    );

    const path = api + '/' + id;
    assert.equal((await call(supervisor, path, original.body, 'PUT')).status, 403);
    assert.equal((await call(gestor, path + '/publish', original.body)).status, 404);
    assert.equal((await call(gestor, path + '/assign', { userId: bia })).status, 404);
    const impact = await call(gestor, path + '/preview', original.body);
    assert.equal(impact.status, 200);
    assert.deepEqual(
      [impact.body.accounts, impact.body.affected, impact.body.gained, impact.body.lost],
      [2, 2, 0, 2],
    );
    assert.deepEqual(
      impact.body.changes.map(({ action, team, gained, lost }) => [action, team.id, gained, lost]),
      [['work.claim', finance, 0, 2]],
    );
    assert.doesNotMatch(JSON.stringify(impact.body), /Bia de Vidro|Rui de Papel/);

    const missing = {
      ...original.body,
      grants: original.body.grants.filter(({ action }) => action !== 'work.queue'),
    };
    for (const [route, method] of [
      [path + '/preview', 'POST'],
      [path, 'PUT'],
    ]) {
      const denied = await call(gestor, route, missing, method);
      assert.equal(denied.status, 422);
      assert.deepEqual(denied.body.issue, { action: 'work.claim', requires: 'work.queue' });
      assert.match(denied.body.message, /Recepção/);
    }
    const wrongTeam = {
      ...original.body,
      grants: [{ action: 'work.queue', scope: 'team', teamIds: [hr] }],
    };
    assert.equal((await call(gestor, path + '/preview', wrongTeam)).status, 403);
    assert.equal((await call(gestor, path, wrongTeam, 'PUT')).status, 403);
    const wrongScope = { ...original.body, grants: [{ action: 'work.queue', scope: 'operation' }] };
    assert.equal((await call(gestor, path + '/preview', wrongScope)).status, 403);
    assert.equal((await call(gestor, path, wrongScope, 'PUT')).status, 403);
    assert.equal(
      (await call(gestor, path, original.body, 'PUT', 'http://127.0.0.1:9')).status,
      403,
    );

    const writes = await Promise.all([
      call(gestor, path, { ...original.body, name: 'Primeira escolha' }, 'PUT'),
      call(second, path, { ...original.body, name: 'Segunda escolha' }, 'PUT'),
    ]);
    assert.deepEqual(writes.map(({ status }) => status).sort(), [200, 409]);
    const saved = writes.find(({ status }) => status === 200).body;
    const conflict = writes.find(({ status }) => status === 409).body;
    assert.equal(saved.revision, 2);
    assert.deepEqual(conflict.current, saved);
    assert.equal((await call(gestor, path + '/preview', original.body)).status, 409);
    assert.equal(
      (await q('SELECT revision FROM app_access_profile_drafts WHERE id=?', [id]))[0].revision,
      2,
    );
    assert.equal((await q('SELECT COUNT(*) AS total FROM app_access_profile_drafts'))[0].total, 2);
    assert.deepEqual((await call(gestor)).body.models[0], reference);
    assert.deepEqual(await call(operator, queue), queueBefore);
    assert.deepEqual(await workshop(), before);
  },
);
