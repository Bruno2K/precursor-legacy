'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const mysql = require('mysql');
const { io } = require('socket.io-client');
const { query } = require('../src/platform/database');
const { hashPassword } = require('../src/platform/security');
const { requireAccess } = require('../src/modules/access');
const runner = require('../database/migration-runner');

test('PA-01.3 applies the base role ceiling, resolved team link and operation to a model grant', () => {
  const actor = { id: 'bia', perfil: 3, operationId: 'pilot' };
  const model = {
    operationId: 'pilot',
    grants: [
      { action: 'work.claim', scope: 'team', teamIds: ['finance'] },
      { action: 'coverage.recover', scope: 'operation' },
    ],
  };
  const resource = {
    operationId: 'pilot',
    teamId: 'finance',
    member: true,
    acceptsConversations: true,
  };
  requireAccess(actor, 'work.claim', { model, resource });
  for (const change of [
    { teamId: 'reception' },
    { member: false },
    { acceptsConversations: false },
    { operationId: 'other' },
  ])
    assert.throws(
      () => requireAccess(actor, 'work.claim', { model, resource: { ...resource, ...change } }),
      {
        code: 'FORBIDDEN',
      },
    );
  for (const action of ['coverage.recover', 'work.handoff', 'clinical.read']) {
    assert.throws(() => requireAccess(actor, action, { model, resource }), { code: 'FORBIDDEN' });
  }
  assert.throws(() => requireAccess({ ...actor, perfil: 4 }, 'work.claim', { model, resource }), {
    code: 'FORBIDDEN',
  });
});

const port = Number(process.env.PA01_MARIADB_PORT || 0);
test(
  'PA-01 normal queue, direct detail, search, count, claim and socket delivery share a scope',
  {
    skip: !port && 'Use os dois schemas PA-01 vazios em MariaDB local e sem envios.',
    timeout: 45000,
  },
  async (t) => {
    assert.equal(process.env.ENABLE_PROVIDER_SENDS, 'false');
    assert.equal(process.env.LOCAL_TEST_MODE, 'true');
    const repo = path.resolve(__dirname, '../database');
    const password = 'PA01-sintetica-local-42';
    const passwordHash = await hashPassword(password);
    const previousOrigins = process.env.ALLOWED_ORIGINS;
    const sockets = [];
    const deployments = [];
    t.after(async () => {
      for (const socket of sockets) socket.close();
      for (const { runtime, db } of deployments) {
        if (runtime) await runtime.stop();
        await new Promise((resolve) => db.end(resolve));
      }
      if (previousOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = previousOrigins;
    });

    async function install(database) {
      const db = mysql.createPool({
        host: '127.0.0.1',
        port,
        database,
        user: 'pa01_fixture',
        password: 'pa01-local-test',
        charset: 'utf8mb4',
        multipleStatements: true,
        connectionLimit: 12,
      });
      const q = (sql, args) => query(db, sql, args);
      const deployment = { db, q };
      deployments.push(deployment);
      assert.deepEqual(await q('SHOW TABLES'), []);
      await q(readFileSync(path.join(repo, 'schema.sql'), 'utf8'));
      const conn = await new Promise((resolve, reject) =>
        db.getConnection((error, connection) => (error ? reject(error) : resolve(connection))),
      );
      try {
        await runner.migrate(conn, runner.loadMigrations(path.join(repo, 'migrations')));
      } finally {
        conn.release();
      }
      deployment.runtime = require('../app').createRuntime({ database: db });
      await new Promise((resolve) => deployment.runtime.server.listen(0, '127.0.0.1', resolve));
      deployment.origin = 'http://127.0.0.1:' + deployment.runtime.server.address().port;
      return deployment;
    }

    const pilot = await install('pa01_fixture');
    const other = await install('pa01_other_fixture');
    process.env.ALLOWED_ORIGINS = [pilot.origin, other.origin].join(',');
    const q = pilot.q;
    const finance = randomUUID(),
      reception = randomUUID(),
      hr = randomUUID();
    const fin = randomUUID(),
      rec = randomUUID(),
      privateHr = randomUUID(),
      inbound = randomUUID();
    const users = Object.fromEntries(
      ['bia', 'nina', 'eva', 'lia', 'gestor', 'legado'].map((name) => [name, randomUUID()]),
    );
    for (const [name, role] of [
      ['bia', 3],
      ['nina', 3],
      ['eva', 3],
      ['lia', 4],
      ['gestor', 1],
      ['legado', 2],
    ])
      await q('INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,?)', [
        users[name],
        name,
        name,
        passwordHash,
        role,
      ]);
    await other.q('INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,3)', [
      users.bia,
      'Outra operação',
      'outra',
      passwordHash,
    ]);
    const professional = randomUUID();
    await q('INSERT INTO app_agenda_professionals (id,display_name) VALUES (?,?)', [
      professional,
      'Lia',
    ]);
    await q('INSERT INTO app_professional_access (user_id,professional_id) VALUES (?,?)', [
      users.lia,
      professional,
    ]);
    await q('INSERT INTO app_teams (id,name,receives_conversations,receives_requests) VALUES ?', [
      [
        [finance, 'Financeiro', 1, 1],
        [reception, 'Recepção', 1, 1],
        [hr, 'RH', 0, 1],
      ],
    ]);
    await other.q('INSERT INTO app_teams (id,name,receives_conversations) VALUES (?,?,1)', [
      finance,
      'Financeiro da outra operação',
    ]);
    await q('INSERT INTO app_team_members (team_id,user_id) VALUES ?', [
      [
        [finance, users.bia],
        [reception, users.bia],
        [reception, users.nina],
        [finance, users.eva],
        [hr, users.nina],
        [finance, users.lia],
      ],
    ]);
    await other.q('INSERT INTO app_team_members (team_id,user_id) VALUES (?,?)', [
      finance,
      users.bia,
    ]);
    await q(
      'INSERT INTO tab_atendein (sessionid,mobile,name,protocolo,work_team_id,fkto,fkname) VALUES ?',
      [
        [
          [fin, '550000071001', 'Pessoa Financeiro', 'FIN-01', finance, '', ''],
          [rec, '550000071002', 'Pessoa Recepção', 'REC-01', reception, '', ''],
          [privateHr, '550000071003', 'Pessoa RH', 'RH-01', hr, '', ''],
          [inbound, '550000071004', 'Pessoa Repasse', 'FIN-02', reception, users.nina, 'nina'],
        ],
      ],
    );
    await q(
      "INSERT INTO tab_logs (id,sessionid,msgdir,msgtype,msgtext) VALUES (?,?,'i','chat',?)",
      [randomUUID(), fin, 'Histórico reservado do Financeiro'],
    );

    function connect(origin, cookie) {
      const socket = io(origin, {
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { Origin: origin, Cookie: cookie },
      });
      sockets.push(socket);
      return socket;
    }

    function request(origin, cookie, route, body, method = 'POST') {
      return fetch(origin + route, {
        headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
        ...(body && { method, body: JSON.stringify(body) }),
      }).then(async (response) => ({
        status: response.status,
        body: await response.json(),
      }));
    }

    async function login(deployment, username, app = 3) {
      const { origin } = deployment;
      const response = await fetch(origin + '/auth/login', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fkname: username, fkpass: password, app }),
      });
      assert.equal(response.status, 200);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      const socket = connect(origin, cookie);
      await new Promise((resolve, reject) => {
        if (app === 4) {
          socket.once('connect', () =>
            reject(new Error('A sessão profissional abriu o socket de atendimento.')),
          );
          socket.once('connect_error', (error) => {
            assert.equal(error.message, 'UNAUTHENTICATED');
            resolve();
          });
        } else {
          socket.once('connect', resolve);
          socket.once('connect_error', reject);
        }
      });
      return {
        cookie,
        socket,
        call: (route, body, method) => request(origin, cookie, route, body, method),
        watch: (teamId) => socket.timeout(2500).emitWithAck('team-work-watch', { teamId }),
      };
    }

    const bia = await login(pilot, 'bia');
    const nina = await login(pilot, 'nina');
    const eva = await login(pilot, 'eva');
    const lia = await login(pilot, 'lia', 4);
    const manager = await login(pilot, 'gestor', 2);
    const legacy = await login(pilot, 'legado', 2);
    const foreign = await login(other, 'outra');
    const work = '/api/team-work';
    const route = (team, params = {}) => work + '?' + new URLSearchParams({ team, ...params });
    const claim = (actor, teamId, id) => actor.call(work + '/claim', { teamId, id, revision: 0 });
    async function snapshot() {
      return [
        await q(
          'SELECT sessionid,work_team_id,work_revision,fkto FROM tab_atendein ORDER BY sessionid',
        ),
        await q('SELECT * FROM app_team_work_events ORDER BY actor_id,operation_id'),
        await q("SELECT * FROM app_audit WHERE action LIKE 'work.%' ORDER BY id"),
      ];
    }
    const before = await snapshot();
    const list = await bia.call(route(finance));
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.teams.map(({ id }) => id).sort(), [finance, reception].sort());
    assert.deepEqual(
      list.body.entries.map(({ protocol }) => protocol),
      ['FIN-01'],
    );
    assert.equal(list.body.total, 1);
    const filtered = await bia.call(route(finance, { q: 'fin-01', entry: fin }));
    assert.equal(filtered.body.entries[0].protocol, 'FIN-01');
    assert.equal(filtered.body.total, 1);
    for (const q of ['RH-01', '%', '_'])
      assert.equal((await bia.call(route(finance, { q }))).body.total, 0);
    const denied = [
      await nina.call(route(finance, { q: 'FIN', entry: fin })),
      await bia.call(route(hr, { q: 'RH-01', entry: privateHr })),
      await bia.call(route(reception, { entry: fin })),
      await claim(nina, finance, fin),
      await claim(bia, hr, privateHr),
    ];
    for (const response of denied) {
      assert.equal(response.status, 403, JSON.stringify(response));
      assert.doesNotMatch(
        JSON.stringify(response.body),
        /FIN-01|RH-01|Pessoa Financeiro|Pessoa RH|entries|total/,
      );
    }
    assert.equal(
      (await claim(nina, reception, fin)).status,
      (await claim(nina, reception, randomUUID())).status,
    );
    assert.deepEqual((await foreign.call(route(finance, { q: 'FIN-01' }))).body.entries, []);
    assert.equal((await foreign.call(route(finance, { entry: fin }))).status, 403);
    assert.equal((await claim(foreign, finance, fin)).status, 409);
    assert.equal((await request(pilot.origin, foreign.cookie, route(finance))).status, 401);
    const foreignSocket = connect(pilot.origin, foreign.cookie);
    await new Promise((resolve, reject) => {
      foreignSocket.once('connect', () => reject(new Error('Sessão externa conectou.')));
      foreignSocket.once('connect_error', (error) => {
        assert.equal(error.message, 'UNAUTHENTICATED');
        resolve();
      });
    });
    assert.deepEqual(await snapshot(), before);

    assert.deepEqual(await bia.watch(finance), { ok: true, total: 1 });
    assert.equal((await bia.watch(hr)).code, 'FORBIDDEN');
    assert.equal((await nina.watch(finance)).code, 'FORBIDDEN');
    assert.equal((await lia.call(route(finance))).status, 401);
    assert.equal((await claim(lia, finance, fin)).status, 401);
    assert.deepEqual(await bia.watch(finance), { ok: true, total: 1 });
    assert.deepEqual(await nina.watch(reception), { ok: true, total: 1 });
    assert.deepEqual(await eva.watch(finance), { ok: true, total: 1 });
    assert.deepEqual(await foreign.watch(finance), { ok: true, total: 0 });
    const accessChanged = new Promise((resolve) =>
      eva.socket.once('team-work-changed', (...args) => resolve(args)),
    );
    assert.equal(
      (
        await manager.call(
          '/api/teams/' + finance,
          {
            name: 'Financeiro',
            conversations: true,
            requests: true,
            revision: 1,
            members: [users.bia, users.lia],
          },
          'PUT',
        )
      ).status,
      200,
    );
    assert.deepEqual(await accessChanged, []);
    assert.deepEqual(await snapshot(), before);

    const unexpected = [];
    for (const actor of [eva, nina, foreign, lia])
      for (const event of [
        'team-work-changed',
        'team-intake-changed',
        'receive_queue',
        'receive_chat',
      ])
        actor.socket.on(event, (...args) => unexpected.push([event, args]));

    const legacyCounters = new Promise((resolve) =>
      legacy.socket.once('sentinel_clients_queue', resolve),
    );
    await legacy.socket.timeout(2500).emitWithAck('sentinel_clients_queue', {});
    assert.ok((await legacyCounters).some(({ tabela }) => tabela === 'atendein'));
    assert.equal((await legacy.call(route(finance))).status, 403);

    const ownCounters = new Promise((resolve) =>
      nina.socket.once('sentinel_clients_queue', resolve),
    );
    await nina.socket.timeout(2500).emitWithAck('sentinel_clients_queue', {});
    assert.deepEqual(await ownCounters, [{ tabela: 'filain', total: 0 }]);
    const notNotified = bia.socket.timeout(3000).emitWithAck('bi-livehistory', { sessionid: fin });
    assert.equal((await notNotified).code, 'FORBIDDEN');

    const changed = new Promise((resolve) =>
      bia.socket.once('team-work-changed', (...args) => resolve(args)),
    );
    assert.equal(
      (
        await nina.call(work + '/' + inbound + '/handoff', {
          teamId: finance,
          revision: 0,
          operation: randomUUID(),
        })
      ).status,
      200,
    );
    assert.deepEqual(await changed, []);
    assert.equal((await eva.call(route(finance))).status, 403);
    assert.equal((await bia.call(route(finance, { q: 'FIN' }))).body.total, 2);

    const taken = await claim(bia, finance, fin);
    assert.equal(taken.status, 200);
    assert.equal(taken.body.protocol, 'FIN-01');
    assert.equal(taken.body.sessionid, fin);
    const history = new Promise((resolve) => bia.socket.once('bi-livehistory', resolve));
    assert.ok(
      (await bia.socket.timeout(2500).emitWithAck('bi-livehistory', { sessionid: fin })).ok,
    );
    assert.match((await history).logs, /Histórico reservado do Financeiro/);
    assert.equal(
      (await nina.socket.timeout(2500).emitWithAck('bi-livehistory', { sessionid: fin })).code,
      'FORBIDDEN',
    );
    const [claimed] = await q(
      'SELECT fkto,work_team_id,work_revision FROM tab_atendein WHERE sessionid=?',
      [fin],
    );
    assert.deepEqual({ ...claimed }, { fkto: users.bia, work_team_id: finance, work_revision: 1 });
    assert.equal(
      (
        await q(
          "SELECT COUNT(*) AS total FROM app_team_work_events WHERE session_id=? AND action='claim'",
          [fin],
        )
      )[0].total,
      1,
    );
    assert.deepEqual(unexpected, []);
    await q(
      'INSERT INTO tab_atendein (sessionid,mobile,name,protocolo,work_team_id,fkto,fkname) VALUES ?',
      [
        Array.from({ length: 51 }, (_, index) => [
          randomUUID(),
          String(550000072000 + index),
          'Pessoa lote sintético',
          'LOT-' + index,
          finance,
          '',
          '',
        ]),
      ],
    );
    const page = (await bia.call(route(finance, { q: 'LOT-' }))).body;
    assert.equal(page.entries.length, 50);
    assert.equal(page.total, 51);
    assert.equal((await nina.call(route(reception, { q: 'LOT-' }))).body.total, 0);
    assert.equal((await manager.call(work + '/coverage')).status, 200);
    assert.equal((await q('SELECT COUNT(*) AS total FROM app_outbox'))[0].total, 0);
  },
);
