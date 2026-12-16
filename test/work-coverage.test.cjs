'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const mysql = require('mysql');
const { io } = require('socket.io-client');
const { query } = require('../src/platform/database');
const { hashPassword } = require('../src/platform/security');
const { loadConfig } = require('../src/config');
const { channelScope } = require('../src/modules/messaging/journeys/repository');
const { defaults } = require('../src/modules/messaging/journeys/graph');
const runner = require('../database/migration-runner');

const port = Number(process.env.EF03_MARIADB_PORT || 0);
test(
  'EF-03 · chegada mapeada, ausência, recuperação e confirmação concorrente',
  {
    skip: !port && 'Use MariaDB ef03_fixture vazio em loopback, em modo local sem envios.',
    timeout: 60000,
  },
  async (t) => {
    assert.equal(process.env.ENABLE_PROVIDER_SENDS, 'false');
    assert.equal(process.env.LOCAL_TEST_MODE, 'true');
    const old = { ...process.env };
    Object.assign(process.env, {
      MAX_ACTIVE_CONVERSATIONS: '1',
      PROVIDER_ACCOUNT: 'ef03-test',
      WEBHOOK_TOKEN: randomUUID(),
      MESSAGING_PROVIDER: 'otima',
      CCS_MOBILE: '5500000000000',
    });
    const db = mysql.createPool({
      host: '127.0.0.1',
      port,
      user: 'ef03_fixture',
      password: 'ef03-local-test',
      database: 'ef03_fixture',
      multipleStatements: true,
      connectionLimit: 12,
    });
    const q = (sql, values) => query(db, sql, values);
    const peers = [];
    let runtime;
    t.after(async () => {
      for (const socket of peers) socket.close();
      if (runtime) await runtime.stop();
      await new Promise((resolve) => db.end(resolve));
      for (const key of [
        'MAX_ACTIVE_CONVERSATIONS',
        'PROVIDER_ACCOUNT',
        'WEBHOOK_TOKEN',
        'MESSAGING_PROVIDER',
        'CCS_MOBILE',
        'ALLOWED_ORIGINS',
      ]) {
        if (old[key] === undefined) delete process.env[key];
        else process.env[key] = old[key];
      }
    });
    assert.deepEqual(await q('SHOW TABLES'), []);
    await q(readFileSync('database/schema.sql', 'utf8'));
    const all = runner.loadMigrations('database/migrations');
    const conn = await new Promise((resolve, reject) =>
      db.getConnection((error, value) => (error ? reject(error) : resolve(value))),
    );
    try {
      await runner.migrate(
        conn,
        all.filter(({ filename }) => filename < '021'),
      );
      const before = await runner.history(conn);
      assert.deepEqual(await runner.migrate(conn, all), [
        '021_work_coverage.sql',
        '022_team_retirement.sql',
        '023_access_profile_drafts.sql',
        '024_effective_access.sql',
        '025_journey_triage.sql',
      ]);
      assert.deepEqual((await runner.history(conn)).slice(0, before.length), before);
      assert.deepEqual(await runner.migrate(conn, all), []);
    } finally {
      conn.release();
    }
    const password = 'EF03-sintetica-local-42';
    const hash = await hashPassword(password);
    const users = {};
    for (const [name, role] of [
      ['bia', 3],
      ['rui', 3],
      ['nina', 3],
      ['leo', 3],
      ['gestor', 1],
      ['legado', 2],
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
    const finance = randomUUID(),
      reception = randomUUID();
    await q('INSERT INTO app_teams (id,name,receives_conversations) VALUES ?', [
      [
        [finance, 'Financeiro', 1],
        [reception, 'Recepção Geral', 1],
      ],
    ]);
    await q('INSERT INTO app_team_members (team_id,user_id) VALUES ?', [
      [
        [finance, users.rui],
        [reception, users.nina],
        [reception, users.leo],
        [reception, users.bia],
      ],
    ]);
    const scope = channelScope(process.env.PROVIDER_ACCOUNT);
    const graph = defaults();
    graph.nodes.find(({ id }) => id === 'question').sector = 'Financeiro';
    graph.nodes.find(({ id }) => id === 'first-appointment').sector = 'Financeiro';
    await q(
      'INSERT INTO app_journey_channels (scope,revision,last_version,published_version) VALUES (?,1,1,1)',
      [scope],
    );
    await q('INSERT INTO app_journey_versions (scope,version,graph) VALUES (?,1,?)', [
      scope,
      JSON.stringify(graph),
    ]);
    await q('INSERT INTO app_journey_sectors VALUES (?,?,?)', [scope, 'Financeiro', users.rui]);
    await q("INSERT INTO app_team_journey_mappings VALUES (?,1,'question',?)", [scope, finance]);
    const firstActive = randomUUID(),
      secondActive = randomUUID();
    await q(
      'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname,name,protocolo,dtin) VALUES ?',
      [
        [
          [firstActive, '550000031001', users.bia, 'bia', 'Contato ativo', 'ATIVO-1', new Date()],
          [
            secondActive,
            '550000031002',
            users.bia,
            'bia',
            'Contato em reserva',
            'ATIVO-2',
            new Date(),
          ],
          [
            randomUUID(),
            '550000031003',
            users.nina,
            'nina',
            'Contato em atendimento',
            'ATIVO-3',
            new Date(),
          ],
        ],
      ],
    );
    await q(
      "INSERT INTO tab_logs (id,sessionid,msgdir,msgtype,msgtext) VALUES (?,?,'i','chat','Histórico intacto')",
      [randomUUID(), firstActive],
    );

    runtime = require('../app').createRuntime({
      database: db,
      config: { ...loadConfig(), port: 0, host: '127.0.0.1' },
    });
    await runtime.start();
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    const operators = new Map();
    async function login(name, app = 3) {
      const response = await fetch(origin + '/auth/login', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fkname: name, fkpass: password, app }),
      });
      assert.equal(response.status, 200);
      const Cookie = response.headers.get('set-cookie').split(';')[0];
      if (app === 3) {
        const socket = io(origin, {
          transports: ['websocket'],
          extraHeaders: { Cookie, Origin: origin },
        });
        peers.push(socket);
        operators.set(name, socket);
        await new Promise((resolve, reject) => {
          socket.once('connect', resolve);
          socket.once('connect_error', reject);
        });
      }
      return async (path = '', body) => {
        const response = await fetch(origin + '/api/team-work' + path, {
          headers: { Cookie, Origin: origin, 'Content-Type': 'application/json' },
          ...(body && { method: 'POST', body: JSON.stringify(body) }),
        });
        return { status: response.status, ...(await response.json()) };
      };
    }
    const [bia, rui, nina, leo, manager, legacy] = await Promise.all([
      login('bia'),
      login('rui'),
      login('nina'),
      login('leo'),
      login('gestor', 2),
      login('legado', 2),
    ]);
    assert.equal((await legacy('/coverage')).status, 403);
    assert.equal((await legacy('/coverage/recover', {})).status, 403);
    assert.equal((await manager('/coverage', { teamId: reception, revision: 0 })).status, 200);
    assert.equal((await manager('/coverage', { teamId: finance, revision: 0 })).status, 409);
    async function inbound(phone, text) {
      const result = await fetch(origin + '/api/v1/message', {
        method: 'POST',
        headers: {
          'X-Webhook-Token': process.env.WEBHOOK_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          {
            message_id: randomUUID(),
            phone,
            username: 'Pessoa fictícia',
            date: String(Date.now()),
            payload: { type: 'text', body: text },
          },
        ]),
      });
      assert.ok(result.ok, await result.text());
    }
    async function until(check) {
      for (let i = 0; i < 80; i++) {
        const result = await check();
        if (result) return result;
        await delay(125);
      }
      assert.fail('Entrada sintética não atingiu o estado esperado.');
    }
    async function arrival(phone, option) {
      await inbound(phone, 'Olá');
      const [row] = await until(async () => {
        const rows = await q(
          'SELECT sessionBotCcs,protocolo FROM tab_filain WHERE mobile=? AND status=8',
          [phone],
        );
        return rows.length && rows;
      });
      const entered = Date.now() - 120000;
      await q('UPDATE app_response_intakes SET entered_ms=? WHERE queue_id=?', [
        entered,
        row.sessionBotCcs,
      ]);
      await inbound(phone, option);
      const [finished] = await until(async () => {
        const rows = await q('SELECT status FROM tab_filain WHERE mobile=? AND status<>8', [phone]);
        return rows.length && rows;
      });
      return { id: row.sessionBotCcs, protocol: row.protocolo, entered, status: finished.status };
    }
    const active = async (id) =>
      (await q('SELECT fkto,work_team_id,protocolo FROM tab_atendein WHERE sessionid=?', [id]))[0];
    const events = async (id) =>
      q("SELECT * FROM app_team_work_events WHERE session_id=? AND action='handoff'", [id]);
    async function absence(actor, absent) {
      assert.equal((await actor('/absence', { absent })).status, 200);
    }

    await absence(rui, true);
    const receptionSocket = operators.get('nina');
    const financeSocket = operators.get('rui');
    assert.equal(
      (await receptionSocket.timeout(2500).emitWithAck('team-work-watch', { teamId: reception }))
        .ok,
      true,
    );
    assert.equal(
      (await financeSocket.timeout(2500).emitWithAck('team-work-watch', { teamId: finance })).ok,
      true,
    );
    const outOfScope = [];
    const saveNotice = (...args) => outOfScope.push(args);
    const topics = ['team-work-changed', 'team-intake-changed', 'receive_queue'];
    for (const event of topics) financeSocket.on(event, saveNotice);
    let receptionNotice = false;
    receptionSocket.once('team-work-changed', () => {
      receptionNotice = true;
    });
    const fallback = await arrival('550000031010', '4');
    assert.equal(fallback.status, 10);
    await until(() => receptionNotice);
    assert.deepEqual(outOfScope, []);
    for (const event of topics) financeSocket.off(event, saveNotice);
    const legacyRoute = await arrival('550000031011', '1');
    assert.equal(legacyRoute.status, 1);
    assert.equal(
      (await q('SELECT COUNT(*) AS n FROM app_work_coverage WHERE work_id=?', [legacyRoute.id]))[0]
        .n,
      0,
    );
    const first = (await nina('?team=' + reception)).entries.find(({ id }) => id === fallback.id);
    assert.equal(first.originalTeam, 'Financeiro');
    assert.equal(first.reason, 'no_coverage');
    assert.equal(first.protocol, fallback.protocol);
    assert.equal(first.entered, fallback.entered);
    assert.equal(
      (await nina('/claim', { ...first, teamId: reception })).status,
      200,
      'Tomada por equipe continua acima do limite legado de 1.',
    );

    await Promise.all([absence(bia, true), absence(nina, true), absence(leo, true)]);
    assert.equal((await active(firstActive)).fkto, users.bia);
    assert.equal(
      (await q('SELECT msgtext FROM tab_logs WHERE sessionid=?', [firstActive]))[0].msgtext,
      'Histórico intacto',
    );
    assert.equal((await bia('/claim', { ...first, teamId: reception })).status, 403);
    const waiting = await arrival('550000031012', '4');
    await inbound('550000031012', '4');
    const pending = (await manager('/coverage')).waiting.find(({ id }) => id === waiting.id);
    assert.equal(pending.entered, waiting.entered);
    assert.equal(pending.protocol, waiting.protocol);
    assert.equal(pending.originalTeam, 'Financeiro');
    assert.equal(
      (await manager('/coverage/recover', { ...pending, teamId: reception })).status,
      409,
    );
    await Promise.all([absence(nina, false), absence(leo, false)]);
    assert.equal(
      (await manager('/coverage/recover', { ...pending, teamId: reception })).status,
      200,
    );
    assert.equal(
      (await manager('/coverage/recover', { ...pending, teamId: reception })).status,
      409,
    );
    const recovered = (await nina('?team=' + reception)).entries.find(
      ({ id }) => id === waiting.id,
    );
    assert.equal(recovered.entered, waiting.entered);
    const race = await Promise.all([
      nina('/claim', { ...recovered, teamId: reception }),
      leo('/claim', { ...recovered, teamId: reception }),
    ]);
    assert.deepEqual(race.map(({ status }) => status).sort(), [200, 409]);
    assert.equal(
      (await active(race.find(({ status }) => status === 200).sessionid)).protocolo,
      waiting.protocol,
    );
    assert.equal(
      (await q('SELECT COUNT(*) AS n FROM tab_atendein WHERE sessionBotCcs=?', [waiting.id]))[0].n,
      1,
    );

    await absence(rui, false);
    const preview = await bia('/' + firstActive + '/destinations');
    assert.ok(preview.teams.some(({ id, covered }) => id === finance && covered));
    await absence(rui, true);
    const path = '/' + firstActive + '/handoff';
    const body = { teamId: finance, revision: preview.revision, operation: randomUUID() };
    const refusal = await bia(path, body);
    assert.equal(refusal.status, 409);
    assert.deepEqual(refusal.alternative, {
      kind: 'contingency',
      teamId: reception,
      name: 'Recepção Geral',
    });
    assert.equal((await active(firstActive)).fkto, users.bia);
    assert.equal((await events(firstActive)).length, 0);
    const attempt = { ...body, operation: randomUUID(), choice: refusal.alternative };
    const confirmations = await Promise.all([bia(path, attempt), bia(path, attempt)]);
    assert.ok(confirmations.every(({ status }) => status === 200));
    assert.equal(confirmations.filter(({ replayed }) => replayed).length, 1);
    assert.equal((await bia(path, { ...attempt, operation: randomUUID() })).status, 409);
    assert.equal((await events(firstActive)).length, 1);
    assert.equal((await active(firstActive)).work_team_id, reception);
    assert.equal(
      (await q('SELECT msgtext FROM tab_logs WHERE sessionid=?', [firstActive]))[0].msgtext,
      'Histórico intacto',
    );

    await Promise.all([absence(nina, true), absence(leo, true)]);
    const off = await bia('/' + secondActive + '/handoff', { ...body, operation: randomUUID() });
    assert.equal(off.alternative.kind, 'waiting');
    assert.equal((await active(secondActive)).fkto, users.bia);
    assert.equal(
      (
        await bia('/' + secondActive + '/handoff', {
          ...body,
          operation: randomUUID(),
          choice: off.alternative,
        })
      ).waiting,
      true,
    );
    assert.ok((await manager('/coverage')).waiting.some(({ id }) => id === secondActive));
    assert.equal((await events(secondActive)).length, 1);
    assert.equal(
      (
        await q("SELECT COUNT(*) AS n FROM app_outbox WHERE state NOT IN ('simulated','blocked')")
      )[0].n,
      0,
    );
  },
);
