'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const mysql = require('mysql');
const { io } = require('socket.io-client');
const { query } = require('../src/platform/database');
const { hashPassword, tokenHash } = require('../src/platform/security');
const { loadConfig } = require('../src/config');
const { channelScope } = require('../src/modules/messaging/journeys/repository');
const { defaults } = require('../src/modules/messaging/journeys/graph');
const runner = require('../database/migration-runner');

const port = Number(process.env.EF04_MARIADB_PORT || 0);
test(
  'EF-04 · impacto atômico, referência publicada, revogação e eventos',
  {
    skip: !port && 'Use MariaDB vazio ef04_fixture em loopback, modo local e envios desligados.',
    timeout: 60000,
  },
  async (t) => {
    assert.equal(process.env.ENABLE_PROVIDER_SENDS, 'false');
    assert.equal(process.env.LOCAL_TEST_MODE, 'true');
    const original = { ...process.env };
    Object.assign(process.env, {
      PROVIDER_ACCOUNT: 'ef04-test',
      WEBHOOK_TOKEN: randomUUID(),
      MESSAGING_PROVIDER: 'otima',
      CCS_MOBILE: '5500000000000',
    });
    const db = mysql.createPool({
      host: '127.0.0.1',
      port,
      user: 'ef04_fixture',
      password: 'ef04-local-test',
      database: 'ef04_fixture',
      multipleStatements: true,
      connectionLimit: 12,
    });
    const peers = [];
    let runtime;
    t.after(async () => {
      for (const peer of peers) peer.close();
      if (runtime) await runtime.stop();
      await new Promise((resolve) => db.end(resolve));
      for (const key of [
        'PROVIDER_ACCOUNT',
        'WEBHOOK_TOKEN',
        'MESSAGING_PROVIDER',
        'CCS_MOBILE',
        'ALLOWED_ORIGINS',
      ]) {
        if (original[key] === undefined) delete process.env[key];
        else process.env[key] = original[key];
      }
    });
    const q = (sql, params) => query(db, sql, params);
    assert.deepEqual(await q('SHOW TABLES'), []);
    await q(readFileSync('database/schema.sql', 'utf8'));
    const conn = await new Promise((resolve, reject) =>
      db.getConnection((error, value) => (error ? reject(error) : resolve(value))),
    );
    try {
      const all = runner.loadMigrations('database/migrations');
      await runner.migrate(
        conn,
        all.filter(({ filename }) => filename < '022'),
      );
      const previous = await runner.history(conn);
      assert.deepEqual(await runner.migrate(conn, all), [
        '022_team_retirement.sql',
        '023_access_profile_drafts.sql',
        '024_effective_access.sql',
        '025_journey_triage.sql',
      ]);
      assert.deepEqual((await runner.history(conn)).slice(0, previous.length), previous);
      assert.deepEqual(await runner.migrate(conn, all), []);
    } finally {
      conn.release();
    }

    const users = {};
    const password = 'EF04-sintetica-local-42';
    const hash = await hashPassword(password);
    for (const [name, role] of [
      ['gestor', 1],
      ['legado', 2],
      ['bia', 3],
      ['rui', 3],
      ['nina', 3],
      ['leo', 3],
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
        [finance, users.bia],
        [reception, users.bia],
        [reception, users.leo],
      ],
    ]);
    const scope = channelScope(process.env.PROVIDER_ACCOUNT);
    const graph = defaults();
    graph.nodes.find(({ id }) => id === 'question').sector = 'Financeiro';
    await q(
      'INSERT INTO app_journey_channels (scope,revision,last_version,published_version) VALUES (?,1,2,2)',
      [scope],
    );
    for (const version of [1, 2]) {
      await q('INSERT INTO app_journey_versions (scope,version,graph) VALUES (?,?,?)', [
        scope,
        version,
        JSON.stringify(graph),
      ]);
      await q("INSERT INTO app_team_journey_mappings VALUES (?,?,'question',?)", [
        scope,
        version,
        finance,
      ]);
    }
    await q('INSERT INTO app_journey_sectors VALUES (?,?,?)', [scope, 'Financeiro', users.bia]);
    await q('UPDATE app_work_contingency SET team_id=?', [finance]);
    const pending = randomUUID(),
      held = randomUUID(),
      external = randomUUID(),
      ruiCase = randomUUID();
    const legacyMobile = '550000041002';
    await q(
      "INSERT INTO tab_filain (mobile,sessionBotCcs,protocolo,status,name) VALUES (?,?,?,10,'Pendente')",
      ['550000041001', pending, 'FIN-01'],
    );
    await q(
      "INSERT INTO app_work_coverage (kind,work_id,state,original_team_id,team_id,reason,entered_ms) VALUES ('intake',?,'ready',?,?,'direct',?)",
      [pending, finance, finance, Date.now() - 95000],
    );
    await q(
      'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname,name,protocolo,dtin,work_team_id) VALUES ?',
      [
        [
          [held, '550000041003', users.bia, 'bia', 'Ativo', 'FIN-ATIVO', new Date(), finance],
          [ruiCase, legacyMobile, users.rui, 'rui', 'Conversa de Rui', 'FIN-RUI', new Date(), null],
          [
            external,
            '550000041004',
            users.nina,
            'nina',
            'Chegada concorrente',
            'FIN-02',
            new Date(),
            null,
          ],
        ],
      ],
    );
    await q(
      "INSERT INTO tab_logs (id,sessionid,msgtype,msgdir,msgtext) VALUES (?,?,'chat','i','Histórico de Rui intacto')",
      [randomUUID(), ruiCase],
    );

    runtime = require('../app').createRuntime({
      database: db,
      config: { ...loadConfig(), port: 0, host: '127.0.0.1' },
    });
    await runtime.start();
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    function socketFor(cookie) {
      const socket = io(origin, {
        transports: ['websocket'],
        extraHeaders: { Cookie: cookie, Origin: origin },
        reconnection: false,
      });
      peers.push(socket);
      return socket;
    }
    async function login(name, app = 3) {
      const response = await fetch(origin + '/auth/login', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fkname: name, fkpass: password, app }),
      });
      assert.equal(response.status, 200);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      const socket = socketFor(cookie);
      await new Promise((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      return {
        cookie,
        socket,
        request: async (path, body) => {
          const result = await fetch(origin + path, {
            headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
            ...(body && { method: 'POST', body: JSON.stringify(body) }),
          });
          return { status: result.status, ...(await result.json()) };
        },
      };
    }
    const [manager, legacy, bia, rui, nina, leo] = await Promise.all([
      login('gestor', 2),
      login('legado', 2),
      login('bia'),
      login('rui'),
      login('nina'),
      login('leo'),
    ]);
    const retirement = '/api/teams/' + finance + '/retirement',
      work = '/api/team-work';
    const stable = async () => ({
      teams: await q('SELECT id,revision,retired_at FROM app_teams ORDER BY id'),
      queue: await q('SELECT * FROM app_work_coverage ORDER BY work_id'),
      active: await q(
        'SELECT sessionid,fkto,work_team_id,work_revision FROM tab_atendein ORDER BY sessionid',
      ),
      graph: await q('SELECT * FROM app_journey_versions ORDER BY version'),
      settings: await q('SELECT * FROM app_work_contingency'),
      mappings: await q('SELECT * FROM app_team_journey_mappings ORDER BY journey_version'),
    });
    const first = await manager.request(retirement);
    assert.equal(first.counts.ready, 1);
    assert.equal(first.counts.active, 1);
    assert.equal(first.counts.published, 1);
    assert.equal(first.counts.historical, 1);
    assert.equal((await legacy.request(retirement)).status, 403);
    const plan = (impact) =>
      impact.items.map((item) => ({
        key: item.key,
        teamId: reception,
        mode: item.state === 'active' ? 'keep' : 'move',
      }));
    const before = await stable();
    const invalid = plan(first);
    invalid.at(-1).teamId = finance;
    assert.equal(
      (await manager.request(retirement, { revision: first.revision, plan: invalid })).status,
      409,
    );
    assert.deepEqual(await stable(), before);
    assert.equal(
      (await manager.request(retirement, { revision: first.revision, plan: [] })).status,
      409,
    );
    assert.deepEqual(await stable(), before);

    // Fail after the per-item writes and the team update. The whole plan must roll back.
    await q(`CREATE TRIGGER fixture_retirement_abort BEFORE INSERT ON app_audit FOR EACH ROW
      BEGIN IF NEW.action='team.retired' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture rollback'; END IF; END`);
    try {
      const rejected = await manager.request(retirement, {
        revision: first.revision,
        plan: plan(first),
      });
      assert.equal(rejected.status, 500);
      assert.deepEqual(await stable(), before);
      assert.equal(
        (await q("SELECT COUNT(*) AS n FROM app_audit WHERE action='work.team_retired'"))[0].n,
        0,
      );
    } finally {
      await q('DROP TRIGGER fixture_retirement_abort');
    }

    const handoff = await nina.request(work + '/' + external + '/handoff', {
      teamId: finance,
      operation: randomUUID(),
      revision: 0,
    });
    assert.equal(handoff.status, 200);
    const intervened = await stable();
    const stale = await manager.request(retirement, {
      revision: first.revision,
      plan: plan(first),
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.impact.counts.active + stale.impact.counts.ready, 3);
    assert.notEqual(stale.impact.revision, first.revision);
    assert.deepEqual(await stable(), intervened);
    const contenders = await Promise.all([
      manager.request(retirement, { revision: stale.impact.revision, plan: plan(stale.impact) }),
      manager.request(retirement, { revision: stale.impact.revision, plan: plan(stale.impact) }),
    ]);
    assert.deepEqual(contenders.map(({ status }) => status).sort(), [200, 409]);
    const after = await stable();
    assert.deepEqual(after.graph, before.graph);
    assert.ok(after.teams.find(({ id }) => id === finance).retired_at);
    assert.ok(after.mappings.every(({ team_id }) => team_id === reception));
    assert.equal(after.active.find(({ sessionid }) => sessionid === held).fkto, users.bia);
    assert.equal(after.active.find(({ sessionid }) => sessionid === held).work_team_id, reception);
    assert.equal(after.queue.find(({ work_id }) => work_id === pending).team_id, reception);
    assert.equal(
      after.queue.find(({ work_id }) => work_id === pending).entered_ms,
      before.queue[0].entered_ms,
    );
    assert.equal(after.settings[0].team_id, reception);

    const workspace = new Promise((resolve) => rui.socket.once('bi-atendein', resolve));
    rui.socket.emit('bi-atendein', {});
    assert.match((await workspace).logs, /Histórico de Rui intacto/);
    const unseen = [];
    for (const event of [
      'receive_chat',
      'receive_queue',
      'sentinel_clients_queue',
      'team-intake-changed',
      'team-work-changed',
    ])
      rui.socket.on(event, (data) => unseen.push([event, data]));
    const disconnected = new Promise((resolve) => rui.socket.once('disconnect', resolve));
    const killed = await manager.socket.timeout(4000).emitWithAck('del_agent', { id: users.rui });
    assert.equal(killed.ok, true);
    await disconnected;
    const checkpoint = unseen.length;
    assert.equal((await rui.request('/auth/me')).status, 401);
    assert.equal((await rui.request(work)).status, 401);
    const oldPeer = socketFor(rui.cookie);
    await new Promise((resolve, reject) => {
      oldPeer.once('connect', () => reject(Error('Sessão antiga reconectou')));
      oldPeer.once('connect_error', (error) => {
        assert.equal(error.message, 'UNAUTHENTICATED');
        resolve();
      });
    });
    const overview = await manager.request(work + '/coverage');
    const ruiWaiting = overview.waiting.find(({ id }) => id === ruiCase);
    assert.equal(ruiWaiting.protocol, 'FIN-RUI');
    const details = await manager.request(work + '/coverage/handoff/' + ruiCase);
    assert.equal(details.status, 200, details.message);
    assert.equal(details.logs[0].msgtext, 'Histórico de Rui intacto');
    assert.equal(details.audit[0].previousOwner, 'rui');
    assert.equal((await legacy.request(work + '/coverage/handoff/' + ruiCase)).status, 403);

    // An expired subscription which is still connected must also fail at delivery time.
    const stalePayload = [];
    leo.socket.on('receive_queue', (data) => stalePayload.push(data));
    await q('DELETE FROM app_sessions WHERE token_hash=?', [tokenHash(leo.cookie.split('=')[1])]);
    let notice = 0;
    manager.socket.on('receive_queue', () => notice++);
    async function inbound(text) {
      const result = await fetch(origin + '/api/v1/message', {
        method: 'POST',
        headers: {
          'X-Webhook-Token': process.env.WEBHOOK_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          {
            message_id: randomUUID(),
            phone: '550000041010',
            username: 'Novo contato sintético',
            date: String(Date.now()),
            payload: { type: 'text', body: text },
          },
        ]),
      });
      assert.ok(result.ok);
    }
    async function until(check) {
      for (let i = 0; i < 80; i++) {
        const result = await check();
        if (result) return result;
        await delay(125);
      }
      assert.fail('Progresso da fila não observado.');
    }
    await inbound('Olá');
    await until(
      async () =>
        (await q('SELECT status FROM tab_filain WHERE mobile=550000041010'))[0]?.status === 8,
    );
    await inbound('4');
    await until(() => notice > 0);
    assert.equal(unseen.length, checkpoint);
    assert.deepEqual(stalePayload, []);
    const deniedSend = await leo.socket.timeout(4000).emitWithAck('send_chat', {
      mobile: legacyMobile,
      message: 'Mensagem que não deve sair',
      clientMessageId: randomUUID(),
    });
    assert.equal(deniedSend.code, 'UNAUTHENTICATED');
    const counters = new Promise((resolve) =>
      manager.socket.once('sentinel_clients_queue', resolve),
    );
    manager.socket.emit('sentinel_clients_queue', {});
    assert.ok((await counters).some(({ tabela }) => tabela === 'filain'));
    const arrival = (await q('SELECT sessionBotCcs FROM tab_filain WHERE mobile=550000041010'))[0];
    assert.equal(
      (
        await q("SELECT team_id FROM app_work_coverage WHERE kind='intake' AND work_id=?", [
          arrival.sessionBotCcs,
        ])
      )[0].team_id,
      reception,
    );
    assert.equal(
      (await manager.request(work + '/coverage/recover', { ...ruiWaiting, teamId: reception }))
        .status,
      200,
    );
    const eligible = await bia.request(work + '?team=' + reception);
    assert.ok(eligible.entries.some(({ id }) => id === ruiCase));
    assert.equal(
      (
        await q("SELECT COUNT(*) AS n FROM app_outbox WHERE state NOT IN ('simulated','blocked')")
      )[0].n,
      0,
    );
  },
);
