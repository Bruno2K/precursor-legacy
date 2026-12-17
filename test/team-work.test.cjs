'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const mysql = require('mysql');
const { io } = require('socket.io-client');
const { teamWork } = require('../src/modules/messaging');
const { query } = require('../src/platform/database');
const { hashPassword } = require('../src/platform/security');
const runner = require('../database/migration-runner');

test('EF-02 exige perfil de atendimento antes de consultar ou alterar a fila', async () => {
  for (const perfil of [1, 2, 4]) {
    const actor = { id: randomUUID(), perfil };
    for (const action of [
      () => teamWork.queue(null, actor),
      () => teamWork.preview(null, actor, randomUUID(), () => []),
      () => teamWork.claimEntry(null, actor, {}),
      () => teamWork.handoffStatus(null, actor, randomUUID()),
      () => teamWork.handoff(null, actor, randomUUID(), {}, () => []),
    ])
      await assert.rejects(action, { code: 'FORBIDDEN' });
  }
});

const port = Number(process.env.EF02_MARIADB_PORT || 0);
test(
  'EF-02 e EF-01.4 no HTTP e Socket.IO com MariaDB descartável',
  {
    skip: !port && 'Use uma base MariaDB ef02_fixture vazia e descartável em loopback.',
    timeout: 45000,
  },
  async (t) => {
    const db = mysql.createPool({
      host: '127.0.0.1',
      port,
      user: 'ef02_fixture',
      database: 'ef02_fixture',
      password: 'ef02-local-test',
      multipleStatements: true,
      connectionLimit: 12,
    });
    const directory = path.resolve(__dirname, '../database');
    const peers = [];
    let runtime;
    const original = process.env.ALLOWED_ORIGINS;
    t.after(async () => {
      for (const peer of peers) peer.close();
      if (runtime) await runtime.stop();
      await new Promise((resolve) => db.end(resolve));
      if (original === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = original;
    });
    assert.equal(process.env.ENABLE_PROVIDER_SENDS, 'false');
    assert.equal(process.env.LOCAL_TEST_MODE, 'true');
    const q = (sql, args) => query(db, sql, args);
    assert.deepEqual(await q('SHOW TABLES'), []);
    await q(readFileSync(path.join(directory, 'schema.sql'), 'utf8'));
    const migrations = runner.loadMigrations(path.join(directory, 'migrations'));
    const ddl = await new Promise((ok, reject) =>
      db.getConnection((error, conn) => (error ? reject(error) : ok(conn))),
    );
    try {
      await runner.migrate(
        ddl,
        migrations.filter(({ filename }) => filename < '022'),
      );
      const journal = await runner.history(ddl);
      assert.deepEqual(await runner.migrate(ddl, migrations), [
        '022_team_retirement.sql',
        '023_access_profile_drafts.sql',
        '024_effective_access.sql',
        '025_journey_triage.sql',
      ]);
      assert.deepEqual((await runner.history(ddl)).slice(0, journal.length), journal);
      assert.deepEqual(await runner.migrate(ddl, migrations), []);
    } finally {
      ddl.release();
    }

    const hash = await hashPassword('EF02-sintetica-local-42');
    const users = {};
    for (const [name, role] of [
      ['bia', 3],
      ['rui', 3],
      ['nina', 3],
      ['legacy', 2],
    ]) {
      users[name] = randomUUID();
      await q('INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,?)', [
        users[name],
        name,
        name,
        hash,
        role,
      ]);
    }
    const teams = {};
    for (const [name, members, conversations] of [
      ['Recepção Geral', ['bia', 'nina'], 1],
      ['Financeiro', ['bia', 'rui'], 1],
      ['Suporte', ['nina'], 1],
      ['RH', ['rui'], 0],
    ]) {
      teams[name] = randomUUID();
      await q(
        'INSERT INTO app_teams (id,name,receives_conversations,receives_requests) VALUES (?,?,?,1)',
        [teams[name], name, conversations],
      );
      await q('INSERT INTO app_team_members (team_id,user_id) VALUES ?', [
        members.map((member) => [teams[name], users[member]]),
      ]);
    }
    async function intake(phone, protocol, service) {
      const id = randomUUID();
      await q(
        'INSERT INTO tab_filain (mobile,name,sessionBotCcs,protocolo,optValue) VALUES (?,?,?,?,?)',
        [phone, 'Pessoa sintética', id, protocol, service],
      );
      await q(
        "INSERT INTO tab_logs (id,sessionid,msgdir,msgtype,msgtext) VALUES (?,?,'i','chat',?)",
        [randomUUID(), id, 'Mensagem anterior · ' + protocol],
      );
    }

    runtime = require('../app').createRuntime({ database: db });
    await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    async function login(username, application = 3) {
      const response = await fetch(origin + '/auth/login', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fkname: username,
          fkpass: 'EF02-sintetica-local-42',
          app: application,
        }),
      });
      assert.equal(response.status, 200);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      const socket = io(origin, {
        transports: ['websocket'],
        extraHeaders: { Origin: origin, Cookie: cookie },
      });
      peers.push(socket);
      await new Promise((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      return {
        socket,
        http: async (route = '', body) => {
          const response = await fetch(origin + '/api/team-work' + route, {
            headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
            ...(body && { method: 'POST', body: JSON.stringify(body) }),
          });
          return { status: response.status, ...(await response.json()) };
        },
      };
    }
    const [bia, rui, nina, legacy] = await Promise.all([
      login('bia'),
      login('rui'),
      login('nina'),
      login('legacy', 2),
    ]);
    assert.equal((await legacy.http()).status, 403);
    async function session(id) {
      return (await q('SELECT * FROM tab_atendein WHERE sessionid=?', [id]))[0];
    }
    async function events(id) {
      return q(
        'SELECT action,actor_id,to_team_id FROM app_team_work_events WHERE session_id=? ORDER BY recorded_at',
        [id],
      );
    }

    await intake('550000020101', 'FIN-01', 'Consulta');
    const [entry] = (await bia.http()).entries;
    const claimRace = await Promise.all([bia.http('/claim', entry), nina.http('/claim', entry)]);
    assert.deepEqual(claimRace.map(({ status }) => status).sort(), [200, 409]);
    const claimed = claimRace.find(({ status }) => status === 200);
    const owner = claimRace[0].status === 200 ? bia : nina;
    const ownerName = owner === bia ? 'bia' : 'nina';
    assert.equal((await session(claimed.sessionid)).fkto, users[ownerName]);
    assert.deepEqual(
      (await events(claimed.sessionid)).map(({ action }) => action),
      ['claim'],
    );

    async function prepare(peer, id, destination) {
      const result = await peer.http('/' + id + '/destinations');
      assert.equal(result.status, 200);
      assert.ok(result.teams.some(({ id, covered }) => id === teams[destination] && covered));
      assert.ok(!result.teams.some(({ id }) => id === teams.RH));
      return { teamId: teams[destination], operation: randomUUID(), revision: result.revision };
    }
    const route = '/' + claimed.sessionid + '/handoff';
    const first = await prepare(owner, claimed.sessionid, 'Financeiro');
    await q('UPDATE tab_usuarios SET userLock=0 WHERE id IN (?)', [[users.bia, users.rui]]);
    const unchanged = await owner.http(route, first);
    assert.equal(unchanged.status, 409);
    assert.equal((await session(claimed.sessionid)).fkto, users[ownerName]);
    assert.equal((await events(claimed.sessionid)).length, 1);
    await q('UPDATE tab_usuarios SET userLock=1 WHERE id IN (?)', [[users.bia, users.rui]]);
    assert.equal((await owner.http(route, first)).status, 200);
    assert.equal((await session(claimed.sessionid)).fkto, '');
    assert.equal((await session(claimed.sessionid)).protocolo, 'FIN-01');
    const denied = await owner.socket.timeout(2000).emitWithAck('send_chat', {
      mobile: claimed.mobile,
      message: 'Texto que não pode sair',
      clientMessageId: randomUUID(),
    });
    assert.equal(denied.code, 'FORBIDDEN');
    assert.equal((await owner.http('/handoffs/' + first.operation)).confirmed, true);
    assert.equal((await owner.http(route, first)).replayed, true);
    const finance = await rui.http('?team=' + teams.Financeiro);
    assert.equal(finance.entries[0].id, claimed.sessionid);
    assert.equal((await nina.http('?team=' + teams.Financeiro)).status, 403);
    assert.equal(
      (await nina.http('/claim', { ...finance.entries[0], teamId: teams.Financeiro })).status,
      403,
    );
    assert.equal(
      (await rui.http('/claim', { ...finance.entries[0], teamId: teams.Financeiro })).status,
      200,
    );
    assert.equal((await session(claimed.sessionid)).fkto, users.rui);
    const history = await new Promise((resolve) => {
      rui.socket.once('bi-atendein', resolve);
      rui.socket.emit('bi-atendein', {});
    });
    assert.ok(
      JSON.parse(history.logs).some(({ msgtext }) => msgtext === 'Mensagem anterior · FIN-01'),
    );
    assert.deepEqual(
      (await events(claimed.sessionid)).map(({ action }) => action),
      ['claim', 'handoff', 'claim'],
    );

    await intake('550000020102', 'FIN-02', 'Retorno');
    const [second] = (await bia.http()).entries;
    const ret = await bia.http('/claim', second);
    assert.equal(ret.status, 200);
    const fin = await prepare(bia, ret.sessionid, 'Financeiro');
    const other = await prepare(bia, ret.sessionid, 'Suporte');
    const finRoute = '/' + ret.sessionid + '/handoff';
    const biaSecond = await login('bia');
    const conflict = await Promise.all([bia.http(finRoute, fin), biaSecond.http(finRoute, other)]);
    assert.deepEqual(conflict.map(({ status }) => status).sort(), [200, 409]);
    const winner = conflict[0].status === 200 ? fin : other;
    assert.equal((await session(ret.sessionid)).work_team_id, winner.teamId);
    assert.equal(
      (await events(ret.sessionid)).filter(({ action }) => action === 'handoff').length,
      1,
    );
    // Independently exercise Retorno → Financeiro even when Suporte wins the race.
    await intake('550000020103', 'FIN-03', 'Retorno');
    const [retorno] = (await bia.http()).entries;
    const third = await bia.http('/claim', retorno);
    assert.equal(third.status, 200);
    assert.equal(
      (
        await bia.http(
          '/' + third.sessionid + '/handoff',
          await prepare(bia, third.sessionid, 'Financeiro'),
        )
      ).status,
      200,
    );
    assert.equal((await session(third.sessionid)).optValue, 'Retorno');
    assert.equal((await session(third.sessionid)).work_team_id, teams.Financeiro);
    assert.equal(
      (await q('SELECT COUNT(*) AS n FROM app_team_members WHERE user_id=?', [users.bia]))[0].n,
      2,
    );
    assert.equal((await q('SELECT COUNT(*) AS n FROM app_outbox'))[0].n, 0);
  },
);
