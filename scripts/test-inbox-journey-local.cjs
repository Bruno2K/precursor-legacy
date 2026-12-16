'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { randomUUID, randomInt, createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { io } = require('socket.io-client');
const { dbcc, end } = require('../database/dbcc');
const { query } = require('../src/platform/database');
const { defaults } = require('../src/modules/messaging/journeys/graph');

if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.LOCAL_TEST_MODE !== 'true' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.DB_HOST !== 'database' ||
  !process.env.WEBHOOK_TOKEN ||
  process.env.MARIADB_ROOT_PASSWORD
)
  throw Error('Use somente o Docker local isolado, com dados fictícios e envios desativados.');

const accounts = JSON.parse(readFileSync('.local/accounts.json', 'utf8'));
const [manager, member, outsider] = [
  accounts.find((a) => a.perfil === 1),
  ...accounts.filter((a) => a.perfil === 3),
];
const children = new Set();
const sockets = new Set();
const api = '/api/inbox-journey';
const address = (port) => 'http://127.0.0.1:' + port;
const ports = [18086, 18087];
const origin = address(ports[0]);
const namespace = 'journey-fixture-' + randomUUID();
const batch = (n) => namespace + ':' + n;
const phoneBase = '550' + randomInt(1000000000, 9999999999);
const number = (n) => phoneBase + String(n).padStart(2, '0');
const triggerNames = ['fixture_journey_retry', 'fixture_journey_failure'];

async function eventually(operation, label, timeout = 12000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await operation();
    if (result) return result;
    await delay(125);
  } while (Date.now() < deadline);
  throw Error('Prazo excedido: ' + label);
}
async function launch(port, simulated = true, account = process.env.PROVIDER_ACCOUNT) {
  const child = spawn(process.execPath, ['src/start.js'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      ALLOWED_ORIGINS: ports.map(address).join(','),
      LOCAL_TEST_MODE: String(simulated),
      PROVIDER_ACCOUNT: account,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  child.finished = new Promise((resolve) => child.once('exit', resolve));
  children.add(child);
  await eventually(async () => {
    if (child.exitCode !== null) throw Error('Processo encerrou antes da prontidão.');
    return fetch(address(port) + '/health/ready').then(
      (r) => r.ok,
      () => false,
    );
  }, 'prontidão');
  return child;
}
async function stop(child) {
  child.kill('SIGTERM');
  await child.finished;
  children.delete(child);
}
async function request(
  path,
  { cookie, input, expected = 200, target = origin, webhook = false, method } = {},
) {
  const response = await fetch(target + path, {
    method: method ?? (input === undefined ? 'GET' : 'POST'),
    headers: {
      Origin: target,
      ...(cookie && { Cookie: cookie }),
      ...(input !== undefined && { 'Content-Type': 'application/json' }),
      ...(webhook && { 'X-Webhook-Token': process.env.WEBHOOK_TOKEN }),
    },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  const body = await response.text();
  assert.equal(response.status, expected, path);
  return {
    body: response.headers.get('content-type')?.includes('application/json')
      ? JSON.parse(body)
      : body,
    cookie: response.headers.get('set-cookie')?.split(';')[0],
  };
}
async function login(account) {
  return (
    await request('/auth/login', {
      input: {
        fkname: account.usuario,
        fkpass: account.password,
        app: account.perfil === 1 ? 2 : 3,
      },
    })
  ).cookie;
}
function event(n, eventId, body = 'olá', extra = {}) {
  return {
    message_id: batch(eventId),
    phone: number(n),
    username: 'Contato fictício',
    date: String(Date.now()),
    payload: { type: 'text', body },
    ...extra,
  };
}
const inbound = (items, target = origin) =>
  request('/api/v1/message', { input: items, webhook: true, target });
const rowFor = async (n) =>
  (
    await query(
      dbcc,
      'SELECT j.*,q.status FROM tab_filain q JOIN app_journey_sessions j ON j.queue_id=q.sessionBotCcs WHERE q.mobile=?',
      [number(n)],
    )
  )[0];
const waitFor = (n, predicate) =>
  eventually(async () => {
    const row = await rowFor(n);
    return row && predicate(row) ? row : null;
  }, 'progresso da entrada fictícia ' + n);
async function outputs(n) {
  return query(
    dbcc,
    `SELECT o.state,o.payload FROM app_outbox o JOIN
    tab_waboxappin w ON BINARY o.client_key=BINARY CONCAT('journey:',w.id) WHERE w.contact_uid=? ORDER BY o.created_at`,
    [number(n)],
  );
}
async function connect(cookie) {
  const socket = io(origin, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: { Origin: origin, Cookie: cookie },
  });
  sockets.add(socket);
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}
function claim(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Prazo excedido na fila')), 6000);
    socket.once('bi-answer_new_queue', (value) => {
      clearTimeout(timer);
      resolve(value);
    });
    socket.emit('bi-answer_new_queue', {}, (ack) => {
      if (!ack.ok) {
        clearTimeout(timer);
        reject(Error(ack.error || 'Fila recusada'));
      }
    });
  });
}
async function claimTarget(socket, target) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const item = await claim(socket);
    if (item.empty || item.limit || String(item.mobile) === target) return item;
  }
  throw Error('O ensaio exige uma fila descartável com até 12 contatos de teste.');
}
async function seedSharedReminder(n) {
  const [patient, other, contact, link, secondLink, professional, service, booking, job] =
    Array.from({ length: 9 }, () => randomUUID());
  await query(dbcc, 'INSERT INTO app_patients (id,display_name) VALUES ?', [
    [
      [patient, 'Paciente fictício A'],
      [other, 'Paciente fictício B'],
    ],
  ]);
  await query(dbcc, 'INSERT INTO app_patient_contacts (id,mobile) VALUES (?,?)', [
    contact,
    number(n),
  ]);
  await query(
    dbcc,
    `INSERT INTO app_patient_contact_links
    (id,patient_id,contact_id,relationship,scope,verified_by) VALUES ?`,
    [
      [
        [link, patient, contact, 'self', 'administrative_scheduling', manager.id],
        [secondLink, other, contact, 'representative', 'administrative_scheduling', manager.id],
      ],
    ],
  );
  await query(
    dbcc,
    "INSERT INTO app_agenda_professionals (id,display_name) VALUES (?,'Profissional fictício')",
    [professional],
  );
  await query(
    dbcc,
    "INSERT INTO app_agenda_services (id,professional_id,display_name,duration_minutes) VALUES (?,?,'Serviço fictício',30)",
    [service, professional],
  );
  const start = Date.now() + 86400000;
  await query(
    dbcc,
    `INSERT INTO app_agenda_bookings
    (id,operation_id,operation_hash,professional_id,service_id,patient_id,duration_minutes,start_ms,end_ms,created_by)
     VALUES (?,?,?,?,?,?,30,?,?,?)`,
    [
      booking,
      randomUUID(),
      'a'.repeat(64),
      professional,
      service,
      patient,
      start,
      start + 1800000,
      manager.id,
    ],
  );
  await query(
    dbcc,
    `INSERT INTO app_outbox (id,client_key,endpoint,payload,payload_hash,state)
    VALUES (?,?,'AGENDA_REMINDER','{}',?,'accepted')`,
    [job, randomUUID(), 'a'.repeat(64)],
  );
  await query(
    dbcc,
    `INSERT INTO app_agenda_reminder_jobs
    (outbox_id,booking_id,booking_revision,policy_revision,permission_revision,due_ms)
    VALUES (?,?,1,1,1,?)`,
    [job, booking, Date.now()],
  );
  const reference = 'fixture-' + randomUUID();
  const key = createHash('sha256')
    .update(JSON.stringify(['simulated', process.env.CCS_MOBILE, reference]))
    .digest('hex');
  await query(
    dbcc,
    `INSERT INTO app_agenda_reminder_targets (outbox_id,reference_key,contact_link_id,accepted_ms)
    VALUES (?,?,?,?)`,
    [job, key, link, Date.now()],
  );
  return { reference, booking };
}

async function main() {
  let first = await launch(ports[0]);
  let parallel = await launch(ports[1]);
  const managerCookie = await login(manager);
  const memberCookie = await login(member);
  const outsiderCookie = await login(outsider);
  const get = async (suffix = '') => (await request(api + suffix, { cookie: managerCookie })).body;
  let model = await get();
  const change = async (suffix, input = {}, expected = 200) => {
    const { body } = await request(api + suffix, {
      cookie: managerCookie,
      expected,
      input: { revision: model.revision, ...input },
    });
    if (expected === 200) Object.assign(model, body);
    return body;
  };
  await request(api, { expected: 401 });
  await request(api + '/publish', { cookie: memberCookie, input: {}, expected: 403 });
  await change('/sectors', {
    sectors: [
      { name: 'Consultas', members: [member.id] },
      { name: 'Indisponível', members: [] },
    ],
  });
  const draft = defaults();
  draft.nodes.find((node) => node.intent === 'first_appointment').sector = 'Consultas';
  draft.nodes.find((node) => node.intent === 'reschedule').sector = 'Indisponível';
  draft.idleMinutes = 1;
  const ambiguous = structuredClone(draft);
  ambiguous.nodes[0].options[0].aliases.push('2');
  await change('/draft', { draft: ambiguous });
  await change('/publish', {}, 400);
  await change('/draft', { draft });
  const v1 = (await change('/publish')).publishedVersion;
  const noOutput = await query(
    dbcc,
    "SELECT COUNT(*) AS total FROM app_outbox WHERE endpoint='INBOX_JOURNEY'",
  );
  for (const [scenario, answers, reason] of [
    ['normal', ['1'], 'routed'],
    ['normal', ['atendente'], 'human_requested'],
    ['shared_phone', [], 'shared_phone'],
    ['off_hours', [], 'off_hours'],
    ['send_failure', [], 'send_failed'],
    ['sector_unavailable', ['2'], 'sector_unavailable'],
    ['reminder_reply', [], 'reminder_reply'],
    ['active_human', [], 'human_active'],
  ]) {
    const result = await change('/simulate', { draft, answers, scenario });
    assert.equal(result.reason, reason);
    assert.equal(result.identity, 'manual_review');
  }
  assert.deepEqual(
    await query(dbcc, "SELECT COUNT(*) AS total FROM app_outbox WHERE endpoint='INBOX_JOURNEY'"),
    noOutput,
  );

  const opener = event(1, 'duplicate');
  await Promise.all([
    inbound([opener]),
    inbound([opener], address(ports[1])),
    inbound([opener, opener]),
  ]);
  const initial = await waitFor(1, (row) => row.status === 8);
  assert.equal(initial.version, v1);
  assert.equal((await outputs(1)).length, 1);
  await inbound([event(1, 'early', '1', { date: String(Number(opener.date) - 6000) })]);
  await eventually(
    async () => (await get('/metrics')).some((item) => item.event === 'out_of_order'),
    'fora de ordem',
  );
  assert.equal((await rowFor(1)).state, 'automation');
  assert.equal((await outputs(1)).length, 1);
  const versionTwo = structuredClone(draft);
  versionTwo.greeting = 'Olá! A recepção está à disposição.';
  [versionTwo.nodes[0].options[0].to, versionTwo.nodes[0].options[2].to] = [
    versionTwo.nodes[0].options[2].to,
    versionTwo.nodes[0].options[0].to,
  ];
  await change('/draft', { draft: versionTwo });
  const v2 = (await change('/publish')).publishedVersion;
  assert.equal(v2, v1 + 1);
  await stop(first);
  await stop(parallel);
  first = await launch(ports[0]);
  parallel = await launch(ports[1]);
  const decision = event(1, 'decision', 'marcar consulta');
  await Promise.all([inbound([decision]), inbound([decision], address(ports[1]))]);
  const selected = await waitFor(1, (row) => row.state === 'human');
  assert.equal(selected.version, v1);
  assert.equal(selected.intent, 'first_appointment');
  assert.equal(selected.sector, 'Consultas');
  const ownerSocket = await connect(memberCookie),
    otherSocket = await connect(outsiderCookie);
  const [taken, unrelated] = await Promise.all([
    claimTarget(ownerSocket, number(1)),
    claimTarget(otherSocket, number(1)),
  ]);
  assert.equal(String(taken.mobile), number(1));
  assert.notEqual(String(unrelated.mobile), number(1));
  const requests = (
    await request('/api/conversations/' + taken.sessionid + '/requests', { cookie: memberCookie })
  ).body.requests;
  assert.equal(requests.length, 1);
  const requestDetail = (
    await request('/api/conversations/' + taken.sessionid + '/requests/' + requests[0].id, {
      cookie: memberCookie,
    })
  ).body;
  assert.equal(requestDetail.contextId, null);
  assert.equal(requestDetail.nextAction, 'review_identity');
  await request('/api/conversations/' + taken.sessionid + '/requests', {
    cookie: outsiderCookie,
    expected: 403,
  });
  await inbound([event(1, 'already-human', '3')]);
  await eventually(
    async () =>
      (await query(dbcc, 'SELECT 1 FROM tab_logs WHERE serialized=?', [batch('already-human')]))
        .length,
    'conversa ativa',
  );
  assert.equal((await outputs(1)).length, 1);
  await request(api + '/assigned/' + taken.sessionid + '/release', {
    cookie: outsiderCookie,
    input: {},
    expected: 403,
  });
  await request(api + '/assigned/' + taken.sessionid + '/release', {
    cookie: memberCookie,
    input: {},
  });
  assert.equal(
    (
      await query(dbcc, 'SELECT state FROM app_journey_sessions WHERE queue_id=?', [
        initial.queue_id,
      ])
    )[0].state,
    'released',
  );

  await inbound([event(2, 'v2')]);
  assert.equal((await waitFor(2, (row) => row.status === 8)).version, v2);
  const restored = await change('/restore', { version: v1 });
  assert.equal(restored.publishedVersion, v2 + 1);
  await inbound([event(3, 'timeout')]);
  const awaiting = await waitFor(3, (row) => row.status === 8);
  assert.equal(awaiting.version, restored.publishedVersion);
  assert.ok(Number(awaiting.due_ms) - Date.now() > 54000);
  await inbound([event(2, 'v2-choice', '1')]);
  assert.equal((await waitFor(2, (row) => row.state === 'human')).intent, 'cancellation');

  await inbound([event(4, 'sector'), event(5, 'manual')]);
  await waitFor(4, (row) => row.status === 8);
  await waitFor(5, (row) => row.status === 8);
  await inbound([
    event(4, 'sector-choice', '2'),
    event(5, 'manual-choice', 'Estou com desconforto'),
  ]);
  assert.equal((await waitFor(4, (row) => row.state === 'human')).reason, 'sector_unavailable');
  const manual = await waitFor(5, (row) => row.state === 'human');
  assert.equal(manual.reason, 'manual_review');
  await change('/queue/correct', {
    id: manual.queue_id,
    sector: 'Consultas',
    expectedState: 'human',
    expectedSector: null,
  });
  assert.equal((await rowFor(5)).sector, 'Consultas');

  await query(
    dbcc,
    `CREATE TRIGGER fixture_journey_retry BEFORE UPDATE ON tab_waboxappin FOR EACH ROW
    BEGIN IF NEW.status=1 AND NEW.contact_uid='${number(6)}' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture rollback'; END IF; END`,
  );
  const retry = event(6, 'retry');
  await inbound([retry, retry], address(ports[1]));
  await eventually(
    async () =>
      (
        await query(dbcc, 'SELECT 1 FROM tab_waboxappin WHERE serialized=? AND status=0', [
          retry.message_id,
        ])
      ).length,
    'retry persistido',
  );
  await delay(1150);
  assert.equal(await rowFor(6), undefined);
  assert.equal((await outputs(6)).length, 0);
  await query(dbcc, 'DROP TRIGGER fixture_journey_retry');
  await waitFor(6, (row) => row.status === 8);
  assert.equal((await outputs(6)).length, 1);

  await query(
    dbcc,
    `CREATE TRIGGER fixture_journey_failure BEFORE INSERT ON app_outbox FOR EACH ROW
    BEGIN IF NEW.endpoint='INBOX_JOURNEY' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture outbox'; END IF; END`,
  );
  await inbound([event(7, 'send-failure')]);
  assert.equal((await waitFor(7, (row) => row.state === 'human')).reason, 'send_failed');
  assert.equal((await outputs(7)).length, 0);
  await query(dbcc, 'DROP TRIGGER fixture_journey_failure');

  const { reference, booking } = await seedSharedReminder(8);
  await inbound([event(8, 'shared-reminder', 'confirmar', { reply_to: reference })]);
  assert.equal((await waitFor(8, (row) => row.state === 'human')).reason, 'reminder_reply');
  assert.equal((await outputs(8)).length, 0);
  assert.deepEqual(
    await query(dbcc, 'SELECT 1 FROM app_agenda_booking_confirmations WHERE booking_id=?', [
      booking,
    ]),
    [],
  );
  await inbound([event(9, 'wrong-sender', 'confirmar', { reply_to: reference })]);
  assert.equal((await waitFor(9, (row) => row.state === 'human')).reason, 'reply_reference');

  const availabilityRoute = '/api/operation-availability';
  const absence = (await request(availabilityRoute, { cookie: managerCookie })).body;
  const temporary = structuredClone(absence.settings);
  temporary.manual.enabled = true;
  const closed = (
    await request(availabilityRoute, {
      cookie: managerCookie,
      method: 'PUT',
      input: { settings: temporary, revision: absence.revision },
    })
  ).body;
  await inbound([event(13, 'off-hours')]);
  assert.equal((await waitFor(13, (row) => row.state === 'human')).reason, 'off_hours');
  assert.equal((await outputs(13)).length, 0);
  await request(availabilityRoute, {
    cookie: managerCookie,
    method: 'PUT',
    input: { settings: absence.settings, revision: closed.revision },
  });
  await eventually(
    async () => (await rowFor(3))?.reason === 'timeout',
    'inatividade sem entrada',
    72000,
  );
  console.log(
    'OK: ordem, concorrência entre processos, reinício, reprodução idempotente, falha de escrita, inatividade real e resposta a lembrete em telefone compartilhado',
  );

  await inbound([event(10, 'pause-open')]);
  await waitFor(10, (row) => row.state === 'automation');
  await change('/pause', { paused: true });
  assert.equal((await rowFor(10)).reason, 'paused');
  assert.equal((await rowFor(10)).status, 1);
  await inbound([event(11, 'paused-new')]);
  assert.equal((await waitFor(11, (row) => row.state === 'human')).reason, 'paused');
  await change('/pause', { paused: false });
  assert.equal((await rowFor(10)).state, 'human');

  const metrics = await get('/metrics');
  for (const key of ['entered', 'completed', 'abandoned', 'handoff', 'fallback', 'route_corrected'])
    assert.ok(
      metrics.some(({ event: logged }) => logged === key),
      key,
    );
  for (const item of metrics)
    assert.deepEqual(Object.keys(item).sort(), [
      'day',
      'event',
      'mode',
      'reason',
      'total',
      'version',
    ]);
  const providerIntents = await query(
    dbcc,
    `SELECT o.state FROM app_outbox o
    JOIN tab_waboxappin w ON BINARY o.client_key=BINARY CONCAT('journey:',w.id)
    WHERE w.serialized LIKE ? AND (o.endpoint<>'INBOX_JOURNEY' OR o.state<>'simulated')`,
    [namespace + ':%'],
  );
  assert.deepEqual(providerIntents, []);

  await stop(parallel);
  parallel = await launch(ports[1], true, 'fixture-other-account');
  const secondary = address(ports[1]);
  const secondaryOverview = (await request(api, { cookie: managerCookie, target: secondary })).body;
  assert.equal(secondaryOverview.publishedVersion, null);
  const foreign = event(1, 'foreign-account', '2');
  const independent = event(14, 'foreign-unrelated', 'olá');
  await inbound([foreign, independent], secondary);
  await eventually(
    async () =>
      (await query(dbcc, 'SELECT 1 FROM tab_logs WHERE serialized=?', [independent.message_id]))
        .length,
    'canal independente não bloqueado',
  );
  assert.deepEqual(
    await query(dbcc, 'SELECT 1 FROM tab_logs WHERE serialized=?', [foreign.message_id]),
    [],
  );
  assert.equal(
    (
      await query(dbcc, 'SELECT status FROM tab_waboxappin WHERE serialized=?', [
        foreign.message_id,
      ])
    )[0].status,
    0,
  );
  console.log(
    'OK: a conta secundária não leu a publicação nem anexou evento à conversa da conta original',
  );
  await stop(first);
  await stop(parallel);
  first = await launch(ports[0], false);
  await inbound([event(12, 'blocked')]);
  assert.equal((await waitFor(12, (row) => row.state === 'human')).reason, 'send_blocked');
  assert.equal((await outputs(12))[0].state, 'blocked');
  await stop(first);
  console.log(
    'OK: publicação, restauração, pausa, autorização, setor e correção; métricas sem conteúdo bruto e outbox bloqueada fora de simulação',
  );
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const socket of sockets) socket.disconnect();
    for (const child of children) await stop(child);
    for (const trigger of triggerNames) await query(dbcc, 'DROP TRIGGER IF EXISTS ' + trigger);
    await end();
  });
