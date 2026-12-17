'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const mysql = require('mysql');
const { io } = require('socket.io-client');
const { query } = require('../src/platform/database');
const { hashPassword } = require('../src/platform/security');
const { loadConfig } = require('../src/config');
const { channelScope } = require('../src/modules/messaging/journeys/repository');
const { advance, prepare, validate } = require('../src/modules/messaging/journeys/graph');
const runner = require('../database/migration-runner');

function graph(finance, reception) {
  return {
    triage: true,
    greeting: 'Olá, como podemos ajudar?',
    unknown: 'Escolha uma opção.',
    start: 'entrada',
    attempts: 2,
    steps: 5,
    idleMinutes: 10,
    nodes: [
      {
        id: 'entrada',
        name: 'Entrada',
        type: 'menu',
        text: 'Selecione uma opção.',
        options: [
          { label: 'Agendar', aliases: ['marcar consulta'], to: 'agenda' },
          { label: 'Segunda via', aliases: ['financeiro'], to: 'segunda-via' },
          { label: 'Falar com uma pessoa', aliases: ['falar com pessoa'], to: 'humano' },
        ],
      },
      {
        id: 'agenda',
        type: 'route',
        name: 'Agenda',
        intent: 'first_appointment',
        teamId: reception,
      },
      {
        id: 'segunda-via',
        type: 'route',
        name: 'Segunda via',
        intent: 'question',
        teamId: finance,
      },
      { id: 'humano', type: 'route', name: 'Pessoa', intent: 'human_handoff' },
    ],
  };
}

test('TR-01 e TR-02: opções explícitas normalizam, ambiguidade e ramos quebrados indicam a etapa', () => {
  const sample = graph(randomUUID(), randomUUID());
  const model = validate(prepare(sample), []);
  const state = { node_key: 'entrada', attempts: 0, steps: 0 };
  for (const input of ['2', 'segunda via', '  SEGUNDA VIA  '])
    assert.deepEqual(advance(model, state, input), advance(model, state, '2'));
  assert.equal(advance(model, state, 'quero alterar meu horário hoje').reason, 'free_text');
  assert.equal(advance(model, { ...state, attempts: 1 }, '9').reason, 'attempt_limit');
  assert.equal(advance(model, state, '9').attempts, 1);
  sample.nodes[0].options[0].to = '';
  assert.doesNotThrow(() => prepare(sample, { draft: true }));
  // A broken draft still identifies its menu when publish validation exposes the bad edge.
  sample.nodes[0].options[0].to = 'ausente';
  assert.throws(() => validate(prepare(sample), []), { nodeId: 'entrada' });
  sample.nodes[0].options[0].to = 'agenda';
  sample.nodes[0].options[0].aliases = ['segunda via'];
  assert.throws(() => validate(prepare(sample), []), { nodeId: 'entrada' });
});

test('uma intenção personalizada precisa constar no catálogo para ser usada no encaminhamento', () => {
  const draft = graph(randomUUID(), randomUUID());
  const intent = { id: 'custom_0123456789abcdef', name: 'Segunda via' };
  draft.nodes.find(({ id }) => id === 'segunda-via').intent = intent.id;
  assert.throws(() => prepare(draft, { draft: true }), { nodeId: 'segunda-via' });
  const model = validate(prepare(draft, { customIntents: [intent] }), []);
  const result = advance(model, { node_key: 'entrada', attempts: 0, steps: 0 }, '2');
  assert.equal(result.intent, intent.id);
  assert.equal(result.reason, 'routed');
});

test('uma pergunta preserva linhas sem aceitar outros caracteres de controle', () => {
  const draft = graph(randomUUID(), randomUUID());
  draft.nodes[0].text = 'Qual serviço?\r\nEscolha uma opção.';
  const prepared = validate(prepare(draft), []);
  assert.equal(prepared.nodes[0].text, 'Qual serviço?\nEscolha uma opção.');
  draft.nodes[0].text = 'Qual serviço?\tEscolha.';
  assert.throws(() => prepare(draft), { code: 'VALIDATION' });
});

const port = Number(process.env.TR_MARIADB_PORT || 0);
test(
  'TR-01 a TR-04: jornada, contingência, tomada, recibos e métricas no fluxo HTTP',
  {
    skip: !port && 'Use MariaDB descartável sem provedor.',
    timeout: process.env.TR_PLAYWRIGHT_MODULE ? 180000 : 90000,
  },
  async (t) => {
    assert.equal(process.env.LOCAL_TEST_MODE, 'true');
    assert.equal(process.env.ENABLE_PROVIDER_SENDS, 'false');
    const db = mysql.createPool({
      host: '127.0.0.1',
      port,
      database: 'pa04_a_fixture',
      user: 'pa04_a_fixture',
      password: 'pa04_a-local-test',
      charset: 'utf8mb4',
      multipleStatements: true,
    });
    const q = (sql, parameters) => query(db, sql, parameters);
    const peers = [];
    let runtime;
    t.after(async () => {
      for (const peer of peers) peer.close();
      if (runtime) await runtime.stop();
      await delay(120);
      await new Promise((resolve) => db.end(resolve));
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
        migrations.filter(({ filename }) => filename < '025'),
      );
      const history = await runner.history(conn);
      assert.deepEqual(await runner.migrate(conn, migrations), [
        '025_journey_triage.sql',
        '026_journey_intents.sql',
        '027_journey_draft_history.sql',
        '028_journey_attachment.sql',
      ]);
      assert.deepEqual((await runner.history(conn)).slice(0, history.length), history);
      assert.deepEqual(await runner.migrate(conn, migrations), []);
    } finally {
      conn.release();
    }

    const [manager, bia, rui, finance, reception, disabled, profile] = Array.from(
      { length: 7 },
      randomUUID,
    );
    const password = 'TR-ficticia-local-42';
    const hash = await hashPassword(password);
    await q('INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES ?', [
      [
        [manager, 'Gestor', 'gestor', hash, 1],
        [bia, 'Bia', 'bia', hash, 3],
        [rui, 'Rui', 'rui', hash, 3],
      ],
    ]);
    await q('INSERT INTO app_teams (id,name,receives_conversations,receives_requests) VALUES ?', [
      [
        [finance, 'Financeiro', 1, 1],
        [reception, 'Recepção', 1, 1],
        [disabled, 'RH', 0, 1],
      ],
    ]);
    await q('INSERT INTO app_team_members VALUES ?', [
      [
        [finance, bia],
        [reception, bia],
        [reception, rui],
      ],
    ]);
    await q('UPDATE app_work_contingency SET team_id=? WHERE singleton=1', [reception]);
    process.env.WEBHOOK_TOKEN = randomUUID();
    const scope = channelScope(process.env.PROVIDER_ACCOUNT);
    runtime = require('../app').createRuntime({
      database: db,
      config: { ...loadConfig(), host: '127.0.0.1', port: 0 },
    });
    await runtime.start();
    const origin = 'http://127.0.0.1:' + runtime.server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    const journey = '/api/inbox-journey';
    async function call(path, body, expected = 200, cookie) {
      const response = await fetch(origin + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'X-Webhook-Token': process.env.WEBHOOK_TOKEN,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = response.headers.get('content-type')?.includes('application/json')
        ? await response.json()
        : await response.text();
      assert.equal(response.status, expected, path + ' ' + JSON.stringify(data));
      return [data, response.headers.get('set-cookie')?.split(';')[0]];
    }
    async function login(user, app) {
      const [, cookie] = await call('/auth/login', { fkname: user, fkpass: password, app });
      if (app === 3) {
        const peer = io(origin, {
          transports: ['websocket'],
          forceNew: true,
          extraHeaders: { Cookie: cookie, Origin: origin },
        });
        peers.push(peer);
        await new Promise((resolve, reject) => {
          peer.once('connect', resolve);
          peer.once('connect_error', reject);
        });
      }
      return (path, body, status) => call(path, body, status, cookie).then(([data]) => data);
    }
    const manage = await login('gestor', 2);
    const attendant = await login('bia', 3);
    const other = await login('rui', 3);
    await q('UPDATE tab_usuarios SET userLock=1 WHERE id IN (?)', [[bia, rui]]);
    let revision = (await manage(journey)).revision;
    async function change(path, body, status = 200) {
      const result = await manage(journey + '/' + path, { revision, ...body }, status);
      if (status === 200 && result.revision !== undefined) revision = result.revision;
      return result;
    }
    async function inbound(number, body, id = randomUUID(), type = 'text') {
      await call('/api/v1/message', [
        {
          message_id: id,
          phone: '550000042' + String(number).padStart(3, '0'),
          username: 'Contato sintético',
          date: String(Date.now()),
          payload: { type, body },
        },
      ]);
      return id;
    }
    async function until(read, label) {
      for (let index = 0; index < 120; index++) {
        const result = await read();
        if (result) return result;
        await delay(75);
      }
      assert.fail(label);
    }
    async function queued(number, state) {
      return until(
        async () => {
          const [row] = await q(
            `SELECT j.*,q.protocolo,c.team_id,c.revision AS coverageRevision
        FROM app_journey_sessions j JOIN tab_filain q ON q.sessionBotCcs=j.queue_id
        LEFT JOIN app_work_coverage c ON c.kind='intake' AND c.work_id=j.queue_id
        WHERE q.mobile=?`,
            ['550000042' + String(number).padStart(3, '0')],
          );
          return row?.state === state && row;
        },
        'estado ' + state + ' da entrada ' + number,
      );
    }

    const draft = graph(finance, reception);
    await attendant(journey + '/intents', { revision, name: 'Segunda via' }, 403);
    await change('intents', { name: '  DUVIDAS  ' }, 409);
    const registered = await change('intents', { name: 'Segunda via' });
    const [intent] = registered.customIntents;
    assert.equal(intent.name, 'Segunda via');
    assert.deepEqual((await manage(journey)).customIntents, [intent]);
    await change('intents', { name: 'SEGUNDA  VÍA' }, 409);
    draft.nodes.find(({ id }) => id === 'segunda-via').intent = intent.id;
    const incomplete = structuredClone(draft);
    incomplete.nodes[0].options[0].aliases.push('segunda via');
    await change('draft', { draft: incomplete });
    assert.equal((await change('publish', {}, 400)).nodeId, 'entrada');
    assert.equal((await manage(journey)).publishedVersion, null);
    await change('draft', { draft });
    const secondManager = await login('gestor', 2);
    const results = await Promise.all(
      [manage, secondManager].map(async (client) => {
        try {
          return await client(journey + '/publish', { revision });
        } catch (error) {
          assert.equal(error.actual, 409);
          return null;
        }
      }),
    );
    const [first] = results.filter(Boolean);
    assert.equal(results.filter(Boolean).length, 1);
    revision = first.revision;
    const v1 = first.publishedVersion;
    await inbound(1, 'Olá');
    const old = await queued(1, 'automation');
    for (const number of [4, 5, 6]) {
      await inbound(number, 'Olá');
      await queued(number, 'automation');
    }
    await inbound(4, '2');
    const fourth = await queued(4, 'human');
    await q('UPDATE tab_usuarios SET work_absent=1 WHERE id=?', [bia]);
    for (const number of [5, 6]) {
      await inbound(number, '2');
      const alternateRow = await queued(number, 'human');
      assert.equal(alternateRow.team_id, reception);
      assert.equal(alternateRow.reason, 'sector_unavailable');
    }
    await q('UPDATE tab_usuarios SET work_absent=0 WHERE id=?', [bia]);
    draft.greeting = 'Bem-vindo ao atendimento.';
    await change('draft', { draft });
    const v2 = (await change('publish')).publishedVersion;
    await inbound(2, 'Olá');
    assert.equal((await queued(2, 'automation')).version, v2);
    const replay = await inbound(1, '  SEGUNDA VIA  ');
    const fin = await queued(1, 'human');
    assert.equal(fin.version, v1);
    assert.equal(fin.queue_id, old.queue_id);
    assert.equal(fin.team_id, finance);
    assert.equal(fin.selected_option, 'Segunda via');
    assert.equal(fin.intent, intent.id);
    assert.equal(
      (await manage(journey + '/queue')).find(({ id }) => id === fin.queue_id).intentLabel,
      intent.name,
    );
    for (const answer of ['2', 'segunda via', '  SEGUNDA VIA  ']) {
      const data = await change('simulate', { draft, answers: [answer] });
      assert.equal(data.queue, 'Financeiro');
      assert.equal(data.intentLabel, intent.name);
    }
    const alternative = await change('simulate', {
      draft,
      scenario: 'sector_unavailable',
      answers: ['2'],
    });
    assert.equal(alternative.queue, 'Recepção');
    assert.equal(alternative.originalTeamId, finance);
    for (const [scenario, answers, reason] of [
      ['normal', ['falar com pessoa'], 'human_requested'],
      ['normal', ['quero mudar meu horário amanhã'], 'free_text'],
      ['media', [], 'media'],
      ['timeout', [], 'timeout'],
      ['send_failure', [], 'send_failed'],
    ])
      assert.equal((await change('simulate', { draft, scenario, answers })).reason, reason);

    await q('UPDATE app_teams SET receives_conversations=0 WHERE id=?', [finance]);
    assert.equal((await change('restore', { version: v1 }, 400)).nodeId, 'segunda-via');
    assert.equal((await manage(journey)).publishedVersion, v2);
    await q('UPDATE app_teams SET receives_conversations=1 WHERE id=?', [finance]);
    const beforeRestore = await manage(journey);
    await attendant(journey + '/restore', { revision, version: v1 }, 403);
    const restoreResults = await Promise.all(
      [manage, secondManager].map(async (client) => {
        try {
          return await client(journey + '/restore', { revision, version: v1 });
        } catch (error) {
          assert.equal(error.actual, 409);
          return null;
        }
      }),
    );
    const accepted = restoreResults.filter(Boolean);
    assert.equal(accepted.length, 1);
    revision = accepted[0].revision;
    const restored = accepted[0].publishedVersion;
    assert.equal(restored, v1);
    const afterRestore = await manage(journey);
    assert.deepEqual(afterRestore.versions, beforeRestore.versions);
    assert.deepEqual(afterRestore.draft, beforeRestore.draft);
    assert.equal((await queued(2, 'automation')).version, v2);
    const [restorationAudit] = await q(
      "SELECT details FROM app_audit WHERE action='journey.restored' AND resource_id=?",
      [scope + ':' + v1],
    );
    assert.deepEqual(JSON.parse(restorationAudit.details), { previous: v2, restoredFrom: v1 });
    await change('pause', { paused: true });
    assert.equal((await queued(2, 'human')).reason, 'paused');
    assert.equal((await queued(2, 'human')).version, v2);
    assert.equal((await queued(1, 'human')).reason, 'routed');
    await change('pause', { paused: false });
    const operation = {
      id: fin.queue_id,
      from: finance,
      to: reception,
      reason: 'wrong_destination',
      operation: randomUUID(),
      revision: fin.coverageRevision,
    };
    const correct = (actor, input, status) => actor(journey + '/queue/correct-team', input, status);
    await correct(attendant, operation, 403);
    await correct(manage, { ...operation, reason: '' }, 400);
    await correct(manage, { ...operation, to: disabled }, 422);

    await q(
      `INSERT INTO app_access_profile_revisions (profile_id,revision,base_role,grants)
    VALUES (?,1,3,?)`,
      [
        profile,
        JSON.stringify([
          { action: 'work.queue', scope: 'team', teamIds: [finance, reception] },
          { action: 'work.claim', scope: 'team', teamIds: [finance, reception] },
          { action: 'journey.correct', scope: 'team', teamIds: [finance] },
        ]),
      ],
    );
    await q(
      "INSERT INTO app_access_subjects (user_id,profile_id,profile_revision,delegations,denials) VALUES (?,?,1,'[]','[]')",
      [bia, profile],
    );
    await correct(other, operation, 403);
    if (process.env.TR_BROWSER) {
      await new Promise((resolve, reject) => {
        const child = spawn('python3', [process.env.TR_BROWSER], {
          stdio: 'inherit',
          env: {
            ...process.env,
            TR_ORIGIN: origin,
            TR_PASS: password,
            TR_PROTOCOL: fin.protocolo,
            TR_FINANCE: finance,
            TR_RECEPTION: reception,
          },
        });
        child.once('error', reject);
        child.once('exit', (status) =>
          status === 0 ? resolve() : reject(new Error('Chromium: ' + status)),
        );
      });
      assert.equal((await queued(1, 'human')).team_id, reception);
    } else {
      await correct(attendant, operation, 200);
      assert.equal((await correct(attendant, operation, 200)).replayed, true);
      const receiptUrl =
        journey + '/correction-receipt?operation=' + operation.operation + '&teamId=' + finance;
      assert.equal((await attendant(receiptUrl)).confirmed, true);
      await other(receiptUrl, undefined, 403);
    }
    const claim = (actor, row, teamId, expected) =>
      actor(
        '/api/team-work/claim',
        {
          teamId,
          id: row.queue_id,
          kind: 'intake',
          revision: row.coverageRevision,
        },
        expected,
      );
    await claim(attendant, fin, finance, 409);
    const current = await queued(1, 'human');
    assert.equal(current.team_id, reception);
    const firstClaim = await claim(attendant, current, reception, 200);
    const [request] = await q(
      'SELECT intent,review_reason FROM app_attendance_requests WHERE session_id=?',
      [firstClaim.sessionid],
    );
    assert.deepEqual({ ...request }, { intent: 'question', review_reason: 'identity_unconfirmed' });
    await claim(attendant, fourth, finance, 200);
    await q(
      `UPDATE app_journey_sessions j JOIN app_response_intakes i ON i.queue_id=j.queue_id
      SET j.first_claim_ms=i.entered_ms+CASE WHEN j.queue_id=? THEN 30000 ELSE 90000 END
      WHERE j.queue_id IN (?)`,
      [fin.queue_id, [fin.queue_id, fourth.queue_id]],
    );
    await inbound(1, '  SEGUNDA VIA  ', replay);
    const humanReply = await inbound(1, 'resposta pós tomada');
    await until(
      async () => (await q('SELECT 1 FROM tab_logs WHERE serialized=?', [humanReply]))[0],
      'resposta processada pelo titular',
    );
    const [preserved] = await q(
      'SELECT claimed_session FROM app_journey_sessions WHERE queue_id=?',
      [fin.queue_id],
    );
    assert.equal(preserved.claimed_session, firstClaim.sessionid);
    await inbound(3, 'Olá');
    await queued(3, 'automation');
    await inbound(3, '2');
    const next = await queued(3, 'human');
    assert.equal(next.version, restored);
    const nextPublished = (await change('publish')).publishedVersion;
    assert.equal(nextPublished, v2 + 1);
    assert.deepEqual((await manage(journey)).versions.slice(1), beforeRestore.versions);
    await claim(attendant, next, finance, 200);
    await q(
      `UPDATE app_journey_sessions j JOIN app_response_intakes i ON i.queue_id=j.queue_id
      SET j.first_claim_ms=i.entered_ms+60000 WHERE j.queue_id=?`,
      [next.queue_id],
    );
    await correct(
      attendant,
      { ...operation, id: next.queue_id, operation: randomUUID(), revision: next.coverageRevision },
      409,
    );

    const [professional, service, patient, booking] = Array.from({ length: 4 }, randomUUID);
    await q(
      "INSERT INTO app_agenda_professionals (id,display_name) VALUES (?,'Profissional fictício')",
      [professional],
    );
    await q(
      "INSERT INTO app_agenda_services (id,professional_id,display_name,duration_minutes) VALUES (?,?,'Consulta fictícia',30)",
      [service, professional],
    );
    await q("INSERT INTO app_patients (id,display_name) VALUES (?,'Paciente fictício')", [patient]);
    const starts = Date.now() + 86400000;
    await q(
      `INSERT INTO app_agenda_bookings (id,operation_id,operation_hash,professional_id,service_id,patient_id,
      duration_minutes,start_ms,end_ms,created_by,status) VALUES (?,?,?,?,?,?,30,?,?,?,'scheduled')`,
      [
        booking,
        randomUUID(),
        'a'.repeat(64),
        professional,
        service,
        patient,
        starts,
        starts + 1800000,
        manager,
      ],
    );
    const [reservationBefore] = await q(
      'SELECT start_ms,status FROM app_agenda_bookings WHERE id=?',
      [booking],
    );
    const syntheticCases = [
      [7, 'falar com pessoa', 'human_requested'],
      [8, 'quero alterar meu horário amanhã', 'free_text'],
      [9, {}, 'media', 'image'],
    ];
    for (const [number, answer, reason, type] of syntheticCases) {
      await inbound(number, 'Olá');
      await queued(number, 'automation');
      await inbound(number, answer, randomUUID(), type);
      const caseRow = await queued(number, 'human');
      assert.equal(caseRow.reason, reason);
      assert.equal(caseRow.team_id, reception);
    }
    assert.deepEqual(
      (await q('SELECT start_ms,status FROM app_agenda_bookings WHERE id=?', [booking]))[0],
      reservationBefore,
    );
    await inbound(10, 'Olá');
    const timeout = await queued(10, 'automation');
    await q('UPDATE app_journey_sessions SET due_ms=1 WHERE queue_id=?', [timeout.queue_id]);
    assert.equal((await queued(10, 'human')).reason, 'timeout');
    await q(`CREATE TRIGGER fixture_tr_fail BEFORE INSERT ON app_outbox FOR EACH ROW BEGIN
      IF NEW.endpoint='INBOX_JOURNEY' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='TR fixture'; END IF; END`);
    await inbound(11, 'Olá');
    assert.equal((await queued(11, 'human')).reason, 'send_failed');
    await q('DROP TRIGGER fixture_tr_fail');
    const extra = await queued(7, 'human');
    const beforeExtra = await manage(journey + '/indicators?version=' + extra.version);
    await correct(
      manage,
      {
        id: extra.queue_id,
        from: reception,
        to: finance,
        reason: 'ambiguous_option',
        revision: extra.coverageRevision,
        operation: randomUUID(),
      },
      200,
    );
    const afterExtra = await manage(journey + '/indicators?version=' + extra.version);
    assert.equal(afterExtra.totals.entries, beforeExtra.totals.entries);
    assert.equal(afterExtra.totals.corrections, beforeExtra.totals.corrections + 1);
    await q('UPDATE tab_usuarios SET work_absent=1 WHERE id IN (?)', [[bia, rui]]);
    await inbound(12, 'Olá');
    await queued(12, 'automation');
    await inbound(12, '2');
    const waiting = await queued(12, 'human');
    assert.equal(waiting.team_id, null);
    const waitingList = await manage('/api/team-work/coverage');
    assert.ok(
      waitingList.waiting.some(
        ({ id, originalTeamId }) => id === waiting.queue_id && originalTeamId === finance,
      ),
    );
    assert.deepEqual(
      await q(
        "SELECT id FROM app_outbox WHERE endpoint='INBOX_JOURNEY' AND state NOT IN ('simulated','blocked')",
      ),
      [],
    );

    const [real] = await q(
      'SELECT COUNT(*) AS total FROM app_journey_corrections WHERE queue_id=?',
      [fin.queue_id],
    );
    assert.equal(real.total, 1);
    await attendant(journey + '/indicators', undefined, 403);
    const indicators = await manage(journey + '/indicators?version=' + v1 + '&team=' + finance);
    assert.equal(indicators.totals.entries, 5);
    assert.equal(indicators.totals.fallbacks, 2);
    assert.equal(indicators.totals.averageSeconds, 60);
    assert.equal(indicators.totals.taken, 3);
    assert.equal(indicators.totals.waiting, 2);
    assert.equal(indicators.totals.corrections, 1);
    assert.equal(indicators.audit[0].protocol, fin.protocolo);
    assert.equal((await manage(journey + '/indicators?mode=preview')).totals.entries, 0);
    const [versions] = await q('SELECT COUNT(*) AS total FROM app_journey_versions WHERE scope=?', [
      scope,
    ]);
    assert.equal(versions.total, 3);
    if (process.env.TR_PLAYWRIGHT_MODULE) {
      await q('UPDATE tab_usuarios SET work_absent=0 WHERE id IN (?)', [[bia, rui]]);
      await change('draft', {
        draft: {
          ...draft,
          nodes: [
            {
              ...draft.nodes[0],
              options: draft.nodes[0].options.map((option) =>
                option.to === 'agenda' ? { ...option, to: 'servico' } : option,
              ),
            },
            ...draft.nodes.slice(1),
            {
              id: 'servico',
              type: 'menu',
              name: 'Qual serviço?',
              text: 'Qual serviço?',
              options: [{ label: 'Consulta inicial', aliases: ['consulta'], to: 'unidade' }],
            },
            {
              id: 'unidade',
              type: 'menu',
              name: 'Qual unidade?',
              text: 'Qual unidade?',
              options: [{ label: 'Centro', aliases: [], to: 'agenda' }],
            },
          ],
        },
      });
      const counts = () =>
        q(`SELECT
        (SELECT COUNT(*) FROM app_journey_sessions) AS sessions,
        (SELECT COUNT(*) FROM app_work_coverage WHERE kind='intake') AS queued,
        (SELECT COUNT(*) FROM app_outbox WHERE endpoint='INBOX_JOURNEY') AS outbox`);
      const initialCounts = await counts();
      const { exerciseJourney } = require('../scripts/test-journey-studio-browser.cjs');
      const { chromium } = require(process.env.TR_PLAYWRIGHT_MODULE);
      await exerciseJourney({ origin, password, chromium, capture: process.env.TR_CAPTURE_DIR });
      assert.deepEqual(await counts(), initialCounts);
      const [originalSession] = await q(
        'SELECT version,claimed_session FROM app_journey_sessions WHERE queue_id=?',
        [fin.queue_id],
      );
      assert.equal(originalSession.version, v1);
      assert.equal(originalSession.claimed_session, firstClaim.sessionid);
    }
    console.log(
      'TR: publicação, 5 cenários sem envio, duas ordens tomada/correção, replay e indicadores verificados.',
    );
  },
);
