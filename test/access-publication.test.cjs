'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const mysql = require('mysql');
const { io } = require('socket.io-client');
const { query } = require('../src/platform/database');
const { hashPassword } = require('../src/platform/security');
const access = require('../src/modules/access');
const runner = require('../database/migration-runner');

const port = Number(process.env.PA03_MARIADB_PORT || 0);
test(
  'PA-03: publicação, continuidade, delegação, recuo e rótulos são decisões atômicas',
  {
    skip: !port && 'Use o MariaDB local vazio, isolado e sem envios.',
    timeout: 45000,
  },
  async (t) => {
    assert.equal(process.env.LOCAL_TEST_MODE, 'true');
    assert.equal(process.env.ENABLE_PROVIDER_SENDS, 'false');
    const db = mysql.createPool({
      host: '127.0.0.1',
      port,
      database: 'pa03_fixture',
      user: 'pa03_fixture',
      password: 'pa03-local-test',
      charset: 'utf8mb4',
      multipleStatements: true,
    });
    const q = (sql, params) => query(db, sql, params);
    const oldOrigins = process.env.ALLOWED_ORIGINS;
    let runtime;
    const sockets = [];
    t.after(async () => {
      for (const socket of sockets) socket.close();
      if (runtime) await runtime.stop();
      await new Promise((resolve) => db.end(resolve));
      if (oldOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = oldOrigins;
    });
    assert.deepEqual(await q('SHOW TABLES'), []);
    await q(readFileSync('database/schema.sql', 'utf8'));
    const conn = await new Promise((resolve, reject) =>
      db.getConnection((error, value) => (error ? reject(error) : resolve(value))),
    );
    try {
      const migrations = runner.loadMigrations('database/migrations');
      await runner.migrate(
        conn,
        migrations.filter(({ filename }) => filename < '024'),
      );
      const journal = await runner.history(conn);
      assert.deepEqual(
        await runner.migrate(
          conn,
          migrations.filter(({ filename }) => filename < '025'),
        ),
        ['024_effective_access.sql'],
      );
      assert.deepEqual((await runner.history(conn)).slice(0, journal.length), journal);
      assert.deepEqual(
        await runner.migrate(
          conn,
          migrations.filter(({ filename }) => filename < '025'),
        ),
        [],
      );
      await runner.migrate(conn, migrations);
    } finally {
      conn.release();
    }

    const [a, b, bia, legacy, professional, finance, reception] = Array.from(
      { length: 7 },
      randomUUID,
    );
    const password = 'PA03-sintetica-local-42';
    const hash = await hashPassword(password);
    await q('INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES ?', [
      [
        [a, 'Gestora Um', 'gestora1', hash, 1],
        [b, 'Gestora Dois', 'gestora2', hash, 1],
        [bia, 'Bia', 'bia', hash, 3],
        [legacy, 'Legado', 'legado', hash, 2],
        [professional, 'Lia', 'lia', hash, 4],
      ],
    ]);
    await q('INSERT INTO app_teams (id,name,receives_conversations) VALUES ?', [
      [
        [finance, 'Financeiro', 1],
        [reception, 'Recepção', 1],
      ],
    ]);
    await q('INSERT INTO app_team_members (team_id,user_id) VALUES ?', [
      [
        [finance, bia],
        [reception, bia],
        [finance, professional],
      ],
    ]);

    runtime = require('../app').createRuntime({ database: db });
    await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    const root = '/api/access-profiles';
    const changes = root + '/changes';
    async function login(user, application = 2) {
      const response = await fetch(origin + '/auth/login', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fkname: user, fkpass: password, app: application }),
      });
      assert.equal(response.status, 200);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      const call = async (route, body, method = body ? 'POST' : 'GET') => {
        const response = await fetch(origin + route, {
          method,
          headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
          ...(body && { body: JSON.stringify(body) }),
        });
        return { status: response.status, body: await response.json() };
      };
      call.cookie = cookie;
      return call;
    }
    const one = await login('gestora1');
    const two = await login('gestora2');
    const supervisor = await login('legado');
    const operator = await login('bia', 3);
    async function connect() {
      const socket = io(origin, {
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { Origin: origin, Cookie: operator.cookie },
      });
      sockets.push(socket);
      await new Promise((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      return socket;
    }
    const socket = await connect();
    const work = '/api/team-work';
    const financeView = work + '?team=' + finance;
    const receptionView = work + '?team=' + reception;
    const [fin, rec, waiting] = Array.from({ length: 3 }, randomUUID);
    await q(
      'INSERT INTO tab_atendein (sessionid,mobile,name,protocolo,work_team_id,fkto,fkname) VALUES ?',
      [
        [
          [fin, '550000094001', 'Financeiro sintético', 'FIN-01', finance, '', ''],
          [rec, '550000094002', 'Recepção sintética', 'REC-01', reception, '', ''],
        ],
      ],
    );
    await q(
      'INSERT INTO tab_filain (mobile,name,sessionBotCcs,protocolo,status) VALUES (?,?,?,?,10)',
      ['550000094003', 'Espera sintética', waiting, 'REC-02'],
    );
    await q(
      "INSERT INTO app_work_coverage (kind,work_id,state,original_team_id,team_id,reason,entered_ms) VALUES ('intake',?,'waiting',?,NULL,'no_coverage',1)",
      [waiting, reception],
    );
    const command = (kind, fields) => ({ kind, reason: 'Ensaio sintético PA-03', ...fields });
    async function draft(manager, role, grants) {
      const value = { id: randomUUID(), name: 'Modelo QA', baseRole: role, grants };
      const result = await manager(root, value);
      assert.equal(result.status, 201, JSON.stringify(result));
      return result.body;
    }
    async function preview(manager, body) {
      const result = await manager(changes + '/preview', body);
      assert.equal(result.status, 200, JSON.stringify(result));
      return {
        ...body,
        token: result.body.token,
        policyRevision: result.body.revision,
        operationId: randomUUID(),
      };
    }
    const confirm = (manager, body) => manager(changes + '/confirm', body);
    async function apply(manager, body) {
      const input = await preview(manager, body);
      const result = await confirm(manager, input);
      assert.equal(result.status, 200, JSON.stringify(result));
      assert.deepEqual(await confirm(manager, input), result);
      assert.deepEqual(await manager(changes + '/' + input.operationId), result);
      return result.body;
    }
    const opGrant = (action, teamIds) => ({ action, scope: 'team', teamIds });
    const manageGrant = (action) => ({ action, scope: 'operation' });
    const operatorRole = { id: bia, perfil: 3 };
    const team = (id) => ({ teamId: id, member: true, acceptsConversations: true });
    async function allowed(action, id) {
      return access.permits(operatorRole, action, await access.getEffective(db, bia), team(id));
    }

    assert.equal((await supervisor(changes)).status, 403);
    assert.equal((await operator(changes)).status, 403);
    const permitted = [opGrant('work.queue', [reception]), opGrant('work.claim', [reception])];
    const model = await draft(one, 3, permitted);
    const publish = command('publish', { profileId: model.id, revision: 1 });
    const stale = await preview(one, publish);
    assert.equal(
      (await one(root + '/' + model.id, { ...model, name: 'Recepção piloto' }, 'PUT')).status,
      200,
    );
    assert.equal((await confirm(one, stale)).status, 409);
    assert.equal(
      (await q('SELECT COUNT(*) AS total FROM app_access_profile_revisions'))[0].total,
      0,
    );
    await apply(one, { ...publish, revision: 2 });
    const applyModel = command('assign', { userId: bia, profileId: model.id, revision: 2 });
    await apply(one, applyModel);
    assert.ok(await allowed('work.queue', reception));
    assert.equal(await allowed('work.queue', finance), false);
    assert.ok(await allowed('work.claim', reception));
    assert.equal(await allowed('work.claim', finance), false);
    assert.equal(
      (
        await one(
          changes + '/preview',
          command('delegate', { userId: professional, teamIds: [finance] }),
        )
      ).status,
      403,
    );
    const professionalId = randomUUID();
    await q('INSERT INTO app_agenda_professionals (id,display_name) VALUES (?,?)', [
      professionalId,
      'Lia',
    ]);
    await q('INSERT INTO app_professional_access (user_id,professional_id) VALUES (?,?)', [
      professional,
      professionalId,
    ]);
    const lia = await login('lia', 4);
    const supervision = '/api/professional/supervision';
    assert.deepEqual((await lia(supervision)).body.entries, []);
    const isolated = io(origin + '/professional-supervision', {
      forceNew: true,
      transports: ['websocket'],
      reconnection: false,
      extraHeaders: { Origin: origin, Cookie: lia.cookie },
    });
    sockets.push(isolated);
    await new Promise((resolve, reject) => {
      isolated.once('connect', resolve);
      isolated.once('connect_error', reject);
    });
    const granted = new Promise((resolve) => isolated.once('supervision-changed', resolve));
    await apply(one, command('delegate', { userId: professional, teamIds: [finance] }));
    await granted;
    const visible = await lia(supervision + '?team=' + finance);
    assert.deepEqual(
      visible.body.teams.map(({ id }) => id),
      [finance],
    );
    assert.deepEqual(
      visible.body.entries.map(({ protocol }) => protocol),
      ['FIN-01'],
    );
    assert.deepEqual(Object.keys(visible.body.entries[0]).sort(), ['entered', 'protocol']);
    assert.equal((await lia(supervision + '?team=' + reception)).status, 403);
    assert.equal(
      (await lia(work + '/claim', { teamId: finance, id: fin, revision: 0 })).status,
      401,
    );
    assert.equal((await lia(work + '/coverage')).status, 401);
    assert.equal(
      (
        await lia(work + '/coverage/recover', {
          kind: 'intake',
          id: waiting,
          teamId: finance,
          revision: 0,
        })
      ).status,
      401,
    );
    const supervisionRemoved = new Promise((resolve) =>
      isolated.once('supervision-changed', resolve),
    );
    await apply(one, command('delegate', { userId: professional, teamIds: [] }));
    await supervisionRemoved;
    assert.equal((await lia(supervision + '?team=' + finance)).status, 403);
    assert.deepEqual((await lia(supervision)).body.teams, []);
    await apply(one, command('delegate', { userId: professional, teamIds: [finance] }));
    const professionalClosed = new Promise((resolve) => isolated.once('disconnect', resolve));
    assert.equal(
      (
        await one(
          '/api/team/professionals/' + professionalId + '/accounts/' + professional,
          {},
          'DELETE',
        )
      ).status,
      200,
    );
    await professionalClosed;
    await q('INSERT INTO app_professional_access (user_id,professional_id) VALUES (?,?)', [
      professional,
      professionalId,
    ]);
    const relinked = await login('lia', 4);
    assert.deepEqual((await relinked(supervision)).body.teams, []);
    await apply(one, command('delegate', { userId: bia, teamIds: [finance] }));
    assert.ok(await allowed('work.queue', finance));
    assert.equal(await allowed('work.claim', finance), false);

    const next = (
      await one(
        root + '/' + model.id,
        { ...model, revision: 2, name: 'Recepção 3', grants: permitted },
        'PUT',
      )
    ).body;
    await q('UPDATE tab_usuarios SET bloqueado=? WHERE id=?', ['sim', bia]);
    await apply(one, { ...publish, revision: next.revision });
    assert.equal((await access.getEffective(db, bia)).revision, next.revision);
    await q('UPDATE tab_usuarios SET bloqueado=? WHERE id=?', ['1', bia]);
    assert.equal((await operator(financeView)).body.entries[0].protocol, 'FIN-01');
    assert.deepEqual(
      await socket.timeout(2500).emitWithAck('team-work-watch', { teamId: finance }),
      { ok: true, total: 1 },
    );
    const invalidated = new Promise((resolve) => socket.once('access-policy-changed', resolve));
    await apply(one, command('delegate', { userId: bia, teamIds: [] }));
    await apply(one, command('rollback', { userId: bia, profileId: model.id, revision: 2 }));
    assert.equal(await allowed('work.queue', finance), false);
    assert.ok(await allowed('work.queue', reception));
    assert.ok((await invalidated).revision > 1);
    assert.equal((await operator(financeView + '&q=FIN')).status, 403);
    assert.equal((await operator(financeView + '&entry=' + fin)).status, 403);
    assert.equal(
      (await operator(work + '/claim', { teamId: finance, id: fin, revision: 0 })).status,
      403,
    );
    assert.equal(
      (await socket.timeout(2500).emitWithAck('team-work-watch', { teamId: finance })).code,
      'FORBIDDEN',
    );
    assert.equal((await operator(receptionView)).body.entries[0].protocol, 'REC-01');
    const reconnected = await connect();
    assert.equal(
      (await reconnected.timeout(2500).emitWithAck('team-work-watch', { teamId: finance })).code,
      'FORBIDDEN',
    );
    assert.deepEqual(
      await reconnected.timeout(2500).emitWithAck('team-work-watch', { teamId: reception }),
      { ok: true, total: 1 },
    );

    const previousAccess = await access.getEffective(db, bia);
    const rename = await one(
      root + '/' + model.id,
      { ...model, revision: next.revision, name: 'Recepção renomeada' },
      'PUT',
    );
    assert.equal(rename.status, 200);
    assert.deepEqual(await access.getEffective(db, bia), previousAccess);
    assert.ok(
      (await one(changes)).body.publications.some(({ name }) => name === 'Recepção renomeada'),
    );
    const before = await access.getEffective(db, bia);
    await apply(one, command('label', { userId: bia, label: 'Referência de atendimento' }));
    await apply(one, command('label', { userId: legacy, label: 'Supervisor de atendimento' }));
    const after = await access.getEffective(db, bia);
    assert.deepEqual({ ...after, label: null }, before);
    assert.equal((await q('SELECT perfil FROM tab_usuarios WHERE id=?', [legacy]))[0].perfil, 2);

    const cannot = await draft(
      one,
      1,
      ['teams.read', 'teams.previewRetirement', 'teams.retire'].map(manageGrant),
    );
    assert.equal(
      (await one(changes + '/preview', command('publish', { profileId: cannot.id, revision: 1 })))
        .status,
      403,
    );
    await q(
      'INSERT INTO app_access_profile_revisions (profile_id,revision,base_role,grants) VALUES (?,?,?,?)',
      [cannot.id, 1, 1, JSON.stringify(cannot.grants)],
    );
    assert.equal(
      (
        await one(
          changes + '/preview',
          command('assign', { userId: b, profileId: cannot.id, revision: 1 }),
        )
      ).status,
      403,
    );
    const reduced = await draft(one, 1, ['teams.read', 'teams.write'].map(manageGrant));
    await apply(one, command('publish', { profileId: reduced.id, revision: 1 }));
    const first = await preview(
      one,
      command('assign', { userId: b, profileId: reduced.id, revision: 1 }),
    );
    const second = await preview(
      two,
      command('assign', { userId: a, profileId: reduced.id, revision: 1 }),
    );
    const results = await Promise.all([confirm(one, first), confirm(two, second)]);
    assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
    const winner = results[0].status === 200 ? one : two;
    const loser = results[0].status === 200 ? two : one;
    const last = results[0].status === 200 ? a : b;
    const removed = results[0].status === 200 ? b : a;
    assert.equal(
      (
        await loser(
          changes + '/preview',
          command('assign', { userId: last, profileId: reduced.id, revision: 1 }),
        )
      ).status,
      403,
    );
    assert.equal((await winner(changes)).status, 200);
    assert.equal((await loser(work + '/coverage')).status, 403);
    assert.equal((await winner(work + '/coverage')).status, 200);
    assert.equal(
      (
        await winner(work + '/coverage/recover', {
          kind: 'intake',
          id: waiting,
          teamId: reception,
          revision: 0,
        })
      ).status,
      200,
    );

    const draft2 = (
      await winner(
        root + '/' + reduced.id,
        {
          ...reduced,
          grants: [
            manageGrant('teams.read'),
            manageGrant('teams.write'),
            manageGrant('coverage.read'),
            manageGrant('coverage.recover'),
          ],
        },
        'PUT',
      )
    ).body;
    // The removed manager cannot delegate coverage to lift their own effective access.
    assert.equal(
      (
        await loser(
          changes + '/preview',
          command('publish', { profileId: reduced.id, revision: draft2.revision }),
        )
      ).status,
      403,
    );
    assert.equal((await access.getEffective(db, removed)).revision, 1);
    assert.equal((await q('SELECT COUNT(*) AS total FROM app_outbox'))[0].total, 0);
  },
);
