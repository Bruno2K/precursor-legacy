'use strict';

const { parseArgs } = require('node:util');
const { performance } = require('node:perf_hooks');
const { assertCompatible } = require('../database/preflight');
const { query, transaction, withLock } = require('../src/platform/database');
const { timeZone } = require('../src/modules/agenda/clock');
const {
  fixture,
  prefix,
  scope,
  mark,
  makePlan,
  scale,
  syntheticOrigin,
} = require('./fixtures/demo2a.cjs');

const confirmation = 'DEMO-2A-SINTETICA';
const requiredMigration = '018_professional_access.sql';
const uuidTables = {
  app_patients: 'id',
  app_patient_contacts: 'id',
  app_patient_contact_links: 'id',
  app_conversation_patient_contexts: 'id',
  app_attendance_requests: 'id',
  tab_atendein: 'sessionid',
  tab_encerrain: 'sessionid',
  tab_filain: 'sessionBotCcs',
  tab_logs: 'id',
  app_agenda_professionals: 'id',
  app_agenda_services: 'id',
  app_agenda_hours: 'professional_id',
  app_agenda_blocks: 'id',
  app_agenda_bookings: 'id',
  app_agenda_booking_events: 'booking_id',
  app_agenda_booking_confirmations: 'booking_id',
  app_agenda_wait_entries: 'id',
  app_agenda_recovery_offers: 'id',
  app_agenda_recovery_tasks: 'id',
  app_agenda_recovery_task_events: 'task_id',
  app_agenda_reminder_permissions: 'contact_link_id',
  app_agenda_reminder_opposition: 'contact_id',
  app_agenda_reminder_responses: 'id',
  app_agenda_pilot_handling: 'item_id',
  app_response_intakes: 'queue_id',
  app_response_messages: 'queue_id',
  app_outbox: 'id',
  app_audit: 'resource_id',
};
const scopedTables = [
  'app_journey_channels',
  'app_journey_versions',
  'app_journey_sectors',
  'app_journey_sessions',
  'app_journey_metrics',
];
const demoTables = [...Object.keys(uuidTables), ...scopedTables, 'crm_customers'];

function options(args, env) {
  if (
    env.LOCAL_DOCKER !== 'true' ||
    env.LOCAL_TEST_MODE !== 'true' ||
    env.ENABLE_PROVIDER_SENDS !== 'false' ||
    env.DB_HOST !== 'database' ||
    env.DB_PORT !== '3306' ||
    env.DB_DATABASE !== 'larmaria_local' ||
    env.DB_HOST2 ||
    env.MARIADB_ROOT_PASSWORD
  )
    throw Error(
      'Use somente o Docker local isolado, na base larmaria_local, em modo de teste, com envios desativados.',
    );
  const { values } = parseArgs({
    args,
    options: {
      database: { type: 'string' },
      'dry-run': { type: 'boolean' },
      apply: { type: 'boolean' },
      confirm: { type: 'string' },
      scale: { type: 'string', default: 'full' },
      'operator-a': { type: 'string' },
      'operator-b': { type: 'string' },
      manager: { type: 'string' },
    },
  });
  const logins = [values['operator-a'], values['operator-b'], values.manager];
  if (
    values.database !== 'larmaria_local' ||
    !!values.apply === !!values['dry-run'] ||
    (values.apply && values.confirm !== confirmation) ||
    !Object.hasOwn(scale, values.scale) ||
    logins.some((value) => !value?.trim() || value.length > 30) ||
    new Set(logins.map((value) => value.toLowerCase())).size !== 3
  )
    throw Error(
      'Informe --database larmaria_local, três logins distintos, --scale full|small e --dry-run ou --apply --confirm ' +
        confirmation +
        '.',
    );
  return { logins, dryRun: !!values['dry-run'], selectedScale: values.scale };
}

async function verifyRuntime() {
  const port = Number(process.env.PORT || 8085);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error('Porta local inválida para a verificação da aplicação.');
  const origin = 'http://127.0.0.1:' + port;
  const request = (path) =>
    fetch(origin + path, { signal: AbortSignal.timeout(5000), redirect: 'error' });
  try {
    const [ready, config] = await Promise.all([
      request('/health/ready'),
      request('/runtime-config.js'),
    ]);
    const serialized = await config.text();
    const assignment = 'window.LMRuntime=';
    if (!ready.ok || !config.ok || !serialized.startsWith(assignment) || !serialized.endsWith(';'))
      throw Error();
    const value = JSON.parse(serialized.slice(assignment.length, -1));
    if (value.localTestMode !== true || value.providerSendsEnabled !== false) throw Error();
  } catch {
    throw Error(
      'Execute a aplicação no contêiner web local pronto, em teste e com envios desativados.',
    );
  }
}

async function prerequisites(conn, logins) {
  const [bound] = await query(conn, 'SELECT DATABASE() AS selected, @@session.time_zone AS zone');
  if (bound.selected !== 'larmaria_local' || bound.zone !== '+00:00')
    throw Error('Conexão incompatível. Confirme a base local e a sessão MariaDB em UTC.');
  const [settings] = await query(conn, 'SELECT time_zone FROM app_agenda_settings WHERE id=1');
  if (!settings?.time_zone)
    throw Error('Configure o fuso pela Agenda da base de homologação antes de aplicar a prévia.');
  const zone = timeZone(settings.time_zone);
  const actors = [];
  for (const login of logins) {
    const [row] = await query(
      conn,
      `SELECT id,nome,perfil,userLock FROM tab_usuarios
      WHERE usuario=? AND status=1 AND LOWER(bloqueado)<>'sim'`,
      [login],
    );
    actors.push(row);
  }
  if (
    actors.some(
      (row, i) =>
        !row || Number(row.perfil) !== (i < 2 ? 3 : 1) || (i < 2 && !Number(row.userLock)),
    ) ||
    new Set(actors.map(({ id }) => id)).size !== 3
  )
    throw Error(
      'Selecione dois atendentes habilitados para a fila e um gerente ativo, todos distintos e desbloqueados.',
    );
  const reasons = await query(
    conn,
    'SELECT id FROM tab_statusen WHERE status=1 ORDER BY id LIMIT 4',
  );
  if (!reasons.length)
    throw Error('Cadastre um motivo de encerramento ativo na base de homologação.');
  return { zone, actors, reasons };
}

async function counts(conn) {
  const result = {};
  for (const table of demoTables) {
    const [expression, value] =
      table === 'crm_customers'
        ? ['source=?', fixture]
        : scopedTables.includes(table)
          ? ['scope=?', scope]
          : [uuidTables[table] + ' LIKE ?', prefix + '%'];
    const [row] = await query(
      conn,
      'SELECT COUNT(*) AS count FROM ' + table + ' WHERE ' + expression,
      [value],
    );
    result[table] = Number(row.count);
  }
  return result;
}

async function conflicts(conn, plan, observed) {
  const result = Object.fromEntries(Object.entries(observed).filter(([, count]) => count > 0));
  for (const [table, column] of [
    ['tab_atendein', 'mobile'],
    ['tab_atendein', 'originalMobile'],
    ['tab_encerrain', 'mobile'],
    ['tab_atendebot', 'mobile'],
    ['tab_filain', 'mobile'],
    ['tab_ativo', 'mobile'],
    ['tab_cadastros', 'mobile'],
    ['tab_waboxappin', 'contact_uid'],
    ['crm_customers', 'mobile'],
    ['app_patient_contacts', 'mobile'],
  ]) {
    const [row] = await query(
      conn,
      'SELECT COUNT(*) AS count FROM ' + table + ' WHERE ' + column + ' IN (?)',
      [plan.phones],
    );
    if (Number(row.count)) result[table + '.' + column] = Number(row.count);
  }
  for (const [table, column, value] of [
    ['app_agenda_bookings', 'operation_id', prefix + '%'],
    ['app_attendance_requests', 'operation_id', prefix + '%'],
    ['app_outbox', 'client_key', fixture + ':%'],
  ]) {
    const [row] = await query(conn, 'SELECT COUNT(*) AS count FROM ?? WHERE ?? LIKE ?', [
      table,
      column,
      value,
    ]);
    if (Number(row.count)) result[table + '.' + column] = Number(row.count);
  }
  return result;
}

async function insertRows(conn, tables) {
  for (const [table, rows] of tables) {
    const columns = Object.keys(rows[0]);
    for (let offset = 0; offset < rows.length; offset += 200) {
      await query(conn, 'INSERT INTO ?? (??) VALUES ?', [
        table,
        columns,
        rows.slice(offset, offset + 200).map((row) => columns.map((column) => row[column])),
      ]);
    }
  }
}

async function evidence(conn) {
  const mask = prefix + '%';
  const checks = {
    bookedOutsideService: [
      `SELECT COUNT(*) AS count FROM app_agenda_bookings b JOIN app_agenda_services s ON s.id=b.service_id
      WHERE b.id LIKE ? AND (b.professional_id<>s.professional_id OR b.duration_minutes<>s.duration_minutes OR b.end_ms-b.start_ms<>1800000)`,
      [mask],
    ],
    invalidRequestLinks: [
      `SELECT COUNT(*) AS count FROM app_agenda_bookings b JOIN app_attendance_requests r ON r.id=b.request_id
      WHERE b.id LIKE ? AND (b.created_at<r.created_at OR b.context_id<>r.context_id OR BINARY b.session_id<>BINARY r.session_id
       OR b.created_at>r.created_at+INTERVAL 7 DAY OR r.intent NOT IN ('first_appointment','follow_up','reschedule'))`,
      [mask],
    ],
    invalidRequestChronology: [
      `SELECT COUNT(*) AS count FROM app_attendance_requests r
      LEFT JOIN tab_atendein a ON BINARY a.sessionid=BINARY r.session_id
      LEFT JOIN tab_encerrain h ON BINARY h.sessionid=BINARY r.session_id
      WHERE r.id LIKE ? AND (COALESCE(a.sessionid,h.sessionid) IS NULL OR r.created_at<COALESCE(a.dtin,h.dtin) OR r.updated_at<r.created_at)`,
      [mask],
    ],
    invalidBookingChronology: [
      `SELECT COUNT(*) AS count FROM app_agenda_bookings b LEFT JOIN app_agenda_booking_events e
      ON e.booking_id=b.id AND e.revision=b.revision WHERE b.id LIKE ? AND
      (e.created_at<b.created_at OR (b.revision>1 AND (e.revision IS NULL OR e.status<>b.status OR e.start_ms<>b.start_ms)))`,
      [mask],
    ],
    overlappingBookings: [
      `SELECT COUNT(*) AS count FROM app_agenda_bookings a JOIN app_agenda_bookings b ON a.id<b.id
      AND (a.professional_id=b.professional_id OR a.patient_id=b.patient_id)
      AND a.start_ms<b.end_ms AND b.start_ms<a.end_ms
      WHERE a.id LIKE ? AND b.id LIKE ? AND a.status<>'cancelled' AND b.status<>'cancelled'`,
      [mask, mask],
    ],
    dispatchableRows: [
      `SELECT COUNT(*) AS count FROM app_outbox
      WHERE id LIKE ? AND (endpoint<>? OR state<>'accepted' OR provider_id IS NOT NULL OR attempted_at IS NOT NULL)`,
      [mask, syntheticOrigin],
    ],
    reminderJobs: [
      'SELECT COUNT(*) AS count FROM app_agenda_reminder_jobs WHERE booking_id LIKE ?',
      [mask],
    ],
    unsafeJourneyStates: [
      `SELECT COUNT(*) AS count FROM app_journey_sessions WHERE scope=? AND
      (state='automation' OR due_ms IS NOT NULL OR node_key IS NOT NULL)`,
      [scope],
    ],
  };
  const result = {};
  for (const [key, [sql, params]] of Object.entries(checks)) {
    const [row] = await query(conn, sql, params);
    result[key] = Number(row.count);
  }
  return result;
}

async function seed(conn, parsed) {
  const started = performance.now();
  const context = await prerequisites(conn, parsed.logins);
  const [marker] = await query(
    conn,
    `SELECT action,DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s.%f') AS seeded
    FROM app_audit WHERE resource_id=? AND action IN ('demo2a.seeded.full','demo2a.seeded.small') LIMIT 1`,
    [mark(1)],
  );
  if (marker) {
    const [observed, validation] = [await counts(conn), await evidence(conn)];
    return {
      status: 'existing',
      fixture,
      zone: context.zone,
      appliedScale: marker.action.split('.').at(-1),
      seededUtc: marker.seeded,
      observed,
      validation,
      elapsedMs: Math.round(performance.now() - started),
    };
  }

  const plan = makePlan({ ...context, selectedScale: parsed.selectedScale, now: Date.now() });
  const planned = Object.fromEntries(
    demoTables.map((table) => [table, plan.tables.get(table)?.length ?? 0]),
  );
  const observed = await counts(conn);
  const collisions = await conflicts(conn, plan, observed);
  const summary = {
    fixture,
    scale: parsed.selectedScale,
    zone: context.zone,
    dates: plan.dates,
    planned,
    reusedClosingReasons: context.reasons.length,
  };
  if (Object.keys(collisions).length) return { status: 'conflict', ...summary, collisions };
  if (parsed.dryRun)
    return {
      status: 'planned',
      ...summary,
      collisions,
      elapsedMs: Math.round(performance.now() - started),
    };
  await insertRows(conn, plan.tables);
  const applied = await counts(conn);
  const validation = await evidence(conn);
  if (
    Object.keys(planned).some((table) => planned[table] !== applied[table]) ||
    Object.values(validation).some(Boolean)
  )
    throw Error(
      'A massa não passou na verificação de contagens, vínculos ou envios. A gravação foi desfeita.',
    );
  return {
    status: 'created',
    ...summary,
    observed: applied,
    validation,
    elapsedMs: Math.round(performance.now() - started),
  };
}

async function main() {
  const parsed = options(process.argv.slice(2), process.env);
  if (!parsed.dryRun) await verifyRuntime();
  const { dbcc, end } = require('../database/dbcc');
  try {
    const compatibility = await assertCompatible(dbcc);
    if (!compatibility.migrations.includes(requiredMigration))
      throw Error('A versão de schema não é a prevista para a seed de demonstração.');
    const execute = () => transaction(dbcc, (conn) => seed(conn, parsed), { repeatableRead: true });
    const result = parsed.dryRun
      ? await execute()
      : await withLock(dbcc, 'lm:demo2a-fixture', execute, 10);
    console.log(JSON.stringify(result, null, 2));
    if (result.status === 'conflict') process.exitCode = 2;
  } finally {
    await end();
  }
}

main().catch((error) => {
  // Database error details can contain values and server identifiers. Keep output categorical.
  console.error(error.sql ? 'Falha MariaDB na seed: ' + error.code : error.message);
  process.exitCode = 1;
});
