'use strict';

const { createHash } = require('node:crypto');
const { parseArgs } = require('node:util');
const { assertCompatible } = require('../database/preflight');
const { query, transaction, withLock } = require('../src/platform/database');
const clock = require('../src/modules/agenda/clock');
const { clinic, team } = require('./fixtures/clinica-demo.cjs');

const confirmation = 'AGENDA-SINTETICA';
const action = 'agenda.homologation_seeded';
const fixtureId = (number) => '2040da7a-0000-4000-8000-' + String(number).padStart(12, '0');
const marker = fixtureId(1);
const cases = [
  {
    label: 'Aurora Pétala de Giz',
    mobile: '12025550100',
    intent: 'first_appointment',
    messages: [
      'Olá! Gostaria de marcar minha primeira consulta na ' + clinic + '.',
      'Como funciona a disponibilidade pela manhã?',
    ],
  },
  {
    label: 'Bento Rio de Papel',
    mobile: '12025550101',
    intent: 'follow_up',
    messages: [
      'Olá! Já passei pela clínica e gostaria de combinar o horário do meu retorno odontológico.',
      'Se houver vaga, consigo ir pela manhã.',
    ],
  },
].map((entry, index) => {
  const first = 100 + index * 10;
  return {
    ...entry,
    session: fixtureId(first),
    patient: fixtureId(first + 1),
    contact: fixtureId(first + 2),
    link: fixtureId(first + 3),
    context: fixtureId(first + 4),
    request: fixtureId(first + 5),
    operation: fixtureId(first + 6),
    logs: [fixtureId(first + 7), fixtureId(first + 8)],
  };
});
const professionals = [
  {
    id: fixtureId(200),
    name: team.agendaDentists[0],
    serviceName: 'Consulta odontológica',
    service: fixtureId(201),
    duration: 30,
  },
  {
    id: fixtureId(202),
    name: team.agendaDentists[1],
    serviceName: 'Avaliação odontológica estendida',
    service: fixtureId(203),
    duration: 45,
  },
];
const block = fixtureId(204);
const booking = fixtureId(205);
const bookingOperation = fixtureId(206);

function options(args, env) {
  if (env.LOCAL_TEST_MODE !== 'true' || env.ENABLE_PROVIDER_SENDS !== 'false')
    throw Error('A seed exige LOCAL_TEST_MODE=true e ENABLE_PROVIDER_SENDS=false.');
  const { values } = parseArgs({
    args,
    options: {
      confirm: { type: 'string' },
      database: { type: 'string' },
      'operator-a': { type: 'string' },
      'operator-b': { type: 'string' },
      supervisor: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  });
  const logins = [values['operator-a'], values['operator-b'], values.supervisor];
  if (
    values.confirm !== confirmation ||
    !values.database ||
    values.database !== env.DB_DATABASE ||
    logins.some((login) => !login?.trim() || login.length > 30) ||
    new Set(logins.map((login) => login.toLowerCase())).size !== 3
  )
    throw Error(
      'Informe --confirm AGENDA-SINTETICA --database BASE (igual a DB_DATABASE) --operator-a LOGIN --operator-b LOGIN --supervisor LOGIN. Use --dry-run para conferir.',
    );
  return { database: values.database, logins, dryRun: values['dry-run'] };
}

async function resolveActors(conn, logins) {
  const actors = [];
  for (const login of logins) {
    const [actor] = await query(
      conn,
      'SELECT id,nome,perfil FROM tab_usuarios WHERE usuario=? AND status=1 AND LOWER(bloqueado)<>? FOR UPDATE',
      [login, 'sim'],
    );
    actors.push(actor);
  }
  if (
    Number(actors[0]?.perfil) !== 3 ||
    Number(actors[1]?.perfil) !== 3 ||
    ![1, 2].includes(Number(actors[2]?.perfil)) ||
    new Set(actors.map((actor) => actor.id)).size !== 3
  )
    throw Error(
      'Selecione duas contas distintas de recepção e uma conta de supervisão ou gerência, todas ativas e desbloqueadas.',
    );
  return actors;
}

async function assertNoCollisions(conn) {
  const mobiles = cases.map((entry) => entry.mobile);
  const sessions = cases.map((entry) => entry.session);
  const checks = [
    [
      'tab_atendein',
      'sessionid IN (?) OR mobile IN (?) OR originalMobile IN (?)',
      [sessions, mobiles, mobiles],
    ],
    ['tab_encerrain', 'sessionid IN (?) OR mobile IN (?)', [sessions, mobiles]],
    ['tab_atendebot', 'sessionid IN (?) OR mobile IN (?)', [sessions, mobiles]],
    ['tab_filain', 'mobile IN (?)', [mobiles]],
    ['crm_customers', 'mobile IN (?)', [mobiles]],
    ['tab_logs', 'sessionid IN (?) OR id IN (?)', [sessions, cases.flatMap((entry) => entry.logs)]],
    ['app_audit', 'resource_id=?', [marker]],
    ['app_patients', 'id IN (?)', [cases.map((entry) => entry.patient)]],
    [
      'app_patient_contacts',
      'id IN (?) OR mobile IN (?)',
      [cases.map((entry) => entry.contact), mobiles],
    ],
    ['app_patient_contact_links', 'id IN (?)', [cases.map((entry) => entry.link)]],
    [
      'app_conversation_patient_contexts',
      'id IN (?) OR session_id IN (?)',
      [cases.map((entry) => entry.context), sessions],
    ],
    [
      'app_attendance_requests',
      'id IN (?) OR session_id IN (?)',
      [cases.map((entry) => entry.request), sessions],
    ],
    ['app_agenda_professionals', 'id IN (?)', [professionals.map((entry) => entry.id)]],
    ['app_agenda_services', 'id IN (?)', [professionals.map((entry) => entry.service)]],
    ['app_agenda_blocks', 'id=?', [block]],
    [
      'app_agenda_bookings',
      'id=? OR operation_id=? OR session_id IN (?)',
      [booking, bookingOperation, sessions],
    ],
  ];
  for (const [table, predicate, params] of checks) {
    const [existing] = await query(
      conn,
      `SELECT 1 FROM ${table} WHERE ${predicate} LIMIT 1`,
      params,
    );
    if (existing)
      throw Error('Colisão com registro existente em ' + table + '. Seed interrompida.');
  }
}

function demoSlots(zone) {
  const today = clock.dateAt(Date.now(), zone);
  let future = today.add({ days: 2 });
  let past = today.subtract({ days: 1 });
  while (future.dayOfWeek > 5) future = future.add({ days: 1 });
  while (past.dayOfWeek > 5) past = past.subtract({ days: 1 });
  const instant = (day, time) => clock.blockInstant(day.toString() + 'T' + time, zone);
  const pastStart = instant(past, '09:00');
  const pastEnd = instant(past, '09:30');
  if (pastEnd - pastStart !== 30 * clock.minuteMs)
    throw Error('O período passado da demonstração cruza uma transição do fuso da clínica.');
  return {
    timeZone: zone,
    futureDay: future.toString(),
    pastDay: past.toString(),
    blockStart: instant(future, '10:00'),
    blockEnd: instant(future, '10:30'),
    pastStart,
    pastEnd,
  };
}

const operationHash = (id) => createHash('sha256').update(id).digest('hex');

async function insertConversation(conn, entry, operator, supervisor) {
  await query(
    conn,
    'INSERT INTO tab_atendein (sessionid,mobile,name,fkto,fkname,dtin,origem,protocolo) VALUES (?,?,?,?,?,CURRENT_TIMESTAMP,?,?)',
    [
      entry.session,
      entry.mobile,
      entry.label,
      operator.id,
      operator.nome,
      'Homologação',
      entry.session,
    ],
  );
  for (const [index, message] of entry.messages.entries()) {
    await query(
      conn,
      `INSERT INTO tab_logs (id,sessionid,dt,fromid,fromname,toid,toname,msgdir,msgtype,msgtext,stread)
       VALUES (?,?,TIMESTAMPADD(SECOND,?,CURRENT_TIMESTAMP),?,?,?,?,'i','chat',?,1)`,
      [
        entry.logs[index],
        entry.session,
        index - 2,
        entry.mobile,
        entry.label,
        operator.id,
        operator.nome,
        message,
      ],
    );
  }
  await query(conn, 'INSERT INTO app_patients (id,display_name) VALUES (?,?)', [
    entry.patient,
    entry.label,
  ]);
  await query(conn, 'INSERT INTO app_patient_contacts (id,mobile) VALUES (?,?)', [
    entry.contact,
    entry.mobile,
  ]);
  await query(
    conn,
    `INSERT INTO app_patient_contact_links (id,patient_id,contact_id,relationship,scope,verified_by)
     VALUES (?,?,?,'self','administrative_scheduling',?)`,
    [entry.link, entry.patient, entry.contact, supervisor.id],
  );
  await query(
    conn,
    'INSERT INTO app_conversation_patient_contexts (id,session_id,patient_id,contact_link_id,created_patient,resolved_by) VALUES (?,?,?,?,1,?)',
    [entry.context, entry.session, entry.patient, entry.link, supervisor.id],
  );
  await query(
    conn,
    `INSERT INTO app_attendance_requests (id,session_id,context_id,operation_id,operation_hash,intent,next_action)
     VALUES (?,?,?,?,?,?,'work_request')`,
    [
      entry.request,
      entry.session,
      entry.context,
      entry.operation,
      operationHash(entry.operation),
      entry.intent,
    ],
  );
}

async function insertAgenda(conn, slots, bookingActor) {
  for (const professional of professionals) {
    await query(conn, 'INSERT INTO app_agenda_professionals (id,display_name) VALUES (?,?)', [
      professional.id,
      professional.name,
    ]);
    await query(
      conn,
      'INSERT INTO app_agenda_services (id,professional_id,display_name,duration_minutes) VALUES (?,?,?,?)',
      [professional.service, professional.id, professional.serviceName, professional.duration],
    );
    const hours = [1, 2, 3, 4, 5].map((weekday) => [professional.id, weekday, 540, 720]);
    await query(
      conn,
      'INSERT INTO app_agenda_hours (professional_id,weekday,start_minute,end_minute) VALUES ?',
      [hours],
    );
  }
  const [shared] = professionals;
  await query(
    conn,
    'INSERT INTO app_agenda_blocks (id,professional_id,start_ms,end_ms) VALUES (?,?,?,?)',
    [block, shared.id, slots.blockStart, slots.blockEnd],
  );
  const pastCase = cases[1];
  await query(
    conn,
    `INSERT INTO app_agenda_bookings
       (id,operation_id,operation_hash,professional_id,service_id,patient_id,session_id,context_id,duration_minutes,start_ms,end_ms,created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      booking,
      bookingOperation,
      operationHash(bookingOperation),
      shared.id,
      shared.service,
      pastCase.patient,
      pastCase.session,
      pastCase.context,
      shared.duration,
      slots.pastStart,
      slots.pastEnd,
      bookingActor.id,
    ],
  );
}

async function seed(pool, config) {
  const [target] = await query(pool, 'SELECT DATABASE() AS name');
  if (target.name !== config.database)
    throw Error('A conexão aponta para uma base diferente da confirmada.');
  await assertCompatible(pool);
  const lock = createHash('sha256')
    .update('agenda-hml:' + config.database)
    .digest('hex');
  return withLock(pool, lock, () =>
    transaction(
      pool,
      async (conn) => {
        const [alreadyRun] = await query(
          conn,
          'SELECT 1 FROM app_audit WHERE action=? AND resource_id=? LIMIT 1',
          [action, marker],
        );
        if (alreadyRun) return { status: 'existing', fixture: marker };
        const actors = await resolveActors(conn, config.logins);
        await assertNoCollisions(conn);
        const [settings] = await query(
          conn,
          'SELECT time_zone FROM app_agenda_settings WHERE id=1 FOR UPDATE',
        );
        if (!settings?.time_zone)
          throw Error('Configure o fuso horário da clínica pela agenda antes da seed.');
        const slots = demoSlots(clock.timeZone(settings.time_zone));
        if (!config.dryRun) {
          for (const [index, entry] of cases.entries())
            await insertConversation(conn, entry, actors[index], actors[2]);
          await insertAgenda(conn, slots, actors[1]);
          await query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
            actors[2].id,
            action,
            marker,
          ]);
        }
        return {
          status: config.dryRun ? 'planned' : 'created',
          fixture: marker,
          timeZone: slots.timeZone,
          futureDay: slots.futureDay,
          pastDay: slots.pastDay,
        };
      },
      { readCommitted: true },
    ),
  );
}

async function main() {
  const config = options(process.argv.slice(2), process.env);
  const { dbcc, end } = require('../database/dbcc');
  try {
    console.log(JSON.stringify(await seed(dbcc, config)));
  } finally {
    await end();
  }
}

main().catch((err) => {
  console.error('Seed de homologação interrompida. ' + (err.code || err.message));
  process.exitCode = 1;
});
