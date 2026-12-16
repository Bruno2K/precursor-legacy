'use strict';
const { createHash } = require('node:crypto');
const clock = require('../../src/modules/agenda/clock');
const { clinic, patientName, team } = require('./clinica-demo.cjs');
const { defaults, prepare, validate } = require('../../src/modules/messaging/journeys/graph');

const prefix = 'd02a4101-0000-4000-8000-';
const fixture = 'precursor-demo2a-v1';
const mark = (number) => prefix + String(number).padStart(12, '0');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const scope = digest(fixture + ':historical-journey');
const syntheticOrigin = 'DEMO2A_HISTORY';
const scale = {
  full: { patients: 120, conversations: 200, active: 30, queue: 10, requests: 300, bookings: 300 },
  small: { patients: 12, conversations: 20, active: 4, queue: 2, requests: 30, bookings: 30 },
};
const areas = ['415', '617'];
const phone = (index) =>
  '1' + areas[Math.floor(index / 100)] + '555' + (100 + (index % 100)).toString().padStart(4, '0');
const minute = clock.minuteMs;
const sqlDate = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 23);
const dayKey = (ms, zone) => clock.dateAt(ms, zone).toString();
const ordinal = (index) => String(index + 1).padStart(3, '0');

function daysAround(today, direction, count) {
  const days = [];
  for (let offset = direction; days.length < count; offset += direction) {
    const day = today.add({ days: offset });
    if (day.dayOfWeek <= 5) days.push(day);
  }
  return days;
}
function slot(day, hour, minutes, zone) {
  return clock.blockInstant(
    day.toString() + 'T' + String(hour).padStart(2, '0') + ':' + String(minutes).padStart(2, '0'),
    zone,
  );
}

function customers(plan, volume, supervisor, at) {
  const result = [];
  for (let i = 0; i < volume.patients; i++) {
    const shared = i >= volume.patients - 2;
    const contact = shared ? result[i - 2] : null;
    const entry = {
      id: mark(1000 + i),
      mobile: contact?.mobile ?? phone(i),
      contact: contact?.contact ?? mark(2000 + i),
      link: mark(3000 + i),
      representative: shared,
      name: patientName(i),
    };
    entry.contactName = contact?.name ?? entry.name;
    plan('app_patients', { id: entry.id, display_name: entry.name, created_at: at });
    if (!shared) {
      plan('app_patient_contacts', { id: entry.contact, mobile: entry.mobile });
      plan('crm_customers', {
        mobile: entry.mobile,
        full_name: entry.name,
        source: fixture,
        relationship_status: i % 7 === 0 ? 'inactive' : 'active',
        contact_preference: 'phone',
        created_at: at,
        updated_at: at,
      });
    }
    // Deliberately cover both self and representative records without deriving identity from a number.
    plan('app_patient_contact_links', {
      id: entry.link,
      patient_id: entry.id,
      contact_id: entry.contact,
      relationship: shared ? 'representative' : 'self',
      scope: 'administrative_scheduling',
      verified_by: supervisor.id,
      verified_at: at,
    });
    plan('app_agenda_reminder_permissions', {
      contact_link_id: entry.link,
      allowed: !shared && i % 4 !== 0,
      origin: 'clinic_record',
      actor_id: supervisor.id,
      updated_at: at,
    });
    if (i % 11 === 0 && !shared)
      plan('app_agenda_reminder_opposition', {
        contact_id: entry.contact,
        actor_id: supervisor.id,
        opposed_at: at,
      });
    result.push(entry);
  }
  return result;
}

const cue = [
  [
    'Olá! Gostaria de marcar uma primeira consulta odontológica.',
    'first_appointment',
    'Tenho disponibilidade pela manhã.',
  ],
  [
    'Olá! Posso agendar meu retorno odontológico?',
    'follow_up',
    'Preferia um horário no fim da tarde.',
  ],
  [
    'Posso trocar o horário da minha consulta odontológica?',
    'reschedule',
    'Consigo comparecer em outro dia da semana.',
  ],
  [
    'Preciso cancelar a consulta que estava marcada.',
    'cancellation',
    'Não vou conseguir comparecer no horário combinado.',
  ],
  [
    'Qual é o horário de funcionamento da recepção?',
    'question',
    'Queria saber se a recepção abre de manhã.',
  ],
  [
    'Posso falar com alguém da recepção da clínica?',
    'human_handoff',
    'Posso aguardar. Gostaria de tratar do agendamento com a equipe.',
  ],
];
const stops = [
  'routed',
  'human_requested',
  'off_hours',
  'manual_review',
  'sector_unavailable',
  'timeout',
  'send_blocked',
  'reminder_reply',
];

function makeConversations(plan, context) {
  const { volume, people, agents, supervisor, reasons, zone, past, now } = context;
  const catalog = defaults();
  catalog.nodes.find(({ intent }) => intent === 'first_appointment').sector =
    'Recepção demonstração A';
  catalog.nodes.find(({ intent }) => intent === 'reschedule').sector = 'Recepção demonstração B';
  const published = validate(prepare(catalog), [
    'Recepção demonstração A',
    'Recepção demonstração B',
  ]);
  const draft = {
    ...published,
    greeting: 'Olá! Você está falando com a recepção da ' + clinic + '.',
  };
  plan('app_journey_channels', {
    scope,
    revision: 2,
    last_version: 1,
    published_version: 1,
    paused: true,
    draft: JSON.stringify(draft),
  });
  plan('app_journey_versions', {
    scope,
    version: 1,
    graph: JSON.stringify(published),
    published_at: sqlDate(now - 42 * clock.dayMs),
  });
  const sectors = agents.map((agent, i) => {
    const name = 'Recepção demonstração ' + (i ? 'B' : 'A');
    plan('app_journey_sectors', { scope, name, operator_id: agent.id });
    return name;
  });
  const metricRows = new Map();
  const record = (mode, day, event, reason) => {
    const key = [mode, day, event, reason].join(':');
    if (!metricRows.has(key))
      metricRows.set(key, { scope, version: 1, mode, day, event, reason, total: 0 });
    metricRows.get(key).total++;
  };
  const conversations = [];
  const calendar = JSON.stringify({
    zone,
    closed: false,
    holidays: [],
    hours: Array.from({ length: 5 }, (_, i) => ({
      weekday: i + 1,
      startMinute: 480,
      endMinute: 1080,
    })),
  });
  for (let i = 0; i < volume.conversations; i++) {
    const queued = i < volume.queue;
    const active = !queued && i < volume.queue + volume.active;
    const archived = !queued && !active;
    const entered = archived
      ? slot(past[1 + (i % (past.length - 1))], 9, i % 50, zone)
      : now - (25 + (i % 24)) * minute - (queued ? 0 : (i % 4) * clock.dayMs);
    const person = people[i % people.length];
    const agent = agents[i % agents.length];
    const session = mark(4000 + i),
      intake = mark(5000 + i),
      protocol = 'DEMO2A-' + ordinal(i);
    const assigned = entered + (3 + (i % 8)) * minute;
    const finished = entered + (34 + (i % 24)) * minute;
    const [opening, intent, detail] = cue[i % cue.length];
    const journey = i % 3 === 0 || queued;
    const reason = stops[i % stops.length];
    const sector =
      journey && ['routed', 'human_requested'].includes(reason) ? sectors[i % 2] : null;
    const name = person.contactName;
    const introduction = person.representative ? ' Estou falando por ' + person.name + '.' : '';
    const data = {
      mobile: person.mobile,
      name,
      dtin: sqlDate(entered),
      origem: 'Demo 2A',
      protocolo: protocol,
      sessionBotCcs: intake,
      optValue: sector ?? 'Recepção geral',
    };
    if (queued) plan('tab_filain', { ...data, status: 1, intent: journey ? intent : '1' });
    else {
      const staffed = {
        ...data,
        sessionid: session,
        fkto: agent.id,
        fkname: agent.nome,
        dtat: sqlDate(assigned),
        transfer: i % 9 === 0 ? 1 : 0,
      };
      if (archived)
        plan('tab_encerrain', {
          ...staffed,
          fkname: agent.nome.slice(0, 80),
          dten: sqlDate(finished),
          status: reasons[i % reasons.length].id,
        });
      else plan('tab_atendein', staffed);
      plan('app_conversation_patient_contexts', {
        id: mark(6000 + i),
        session_id: session,
        patient_id: person.id,
        contact_link_id: person.link,
        created_patient: false,
        resolved_by: supervisor.id,
        resolved_at: sqlDate(assigned),
      });
    }
    plan('app_response_intakes', {
      queue_id: intake,
      session_id: queued ? null : session,
      entered_ms: entered,
      work_calendar: calendar,
    });
    if (journey) {
      const mode = reason === 'send_blocked' ? 'blocked' : 'simulated';
      plan('app_journey_sessions', {
        queue_id: intake,
        scope,
        address_key: digest(fixture + ':' + person.mobile),
        version: 1,
        mode,
        state: archived ? 'released' : 'human',
        node_key: null,
        last_ms: entered,
        intent,
        reason,
        sector,
        claimed_session: queued ? null : session,
      });
      const day = dayKey(entered, 'UTC');
      record(mode, day, 'entered', 'new_contact');
      record(mode, day, 'handoff', reason);
      if (reason === 'routed') record(mode, day, 'completed', intent);
      if (!['routed', 'human_requested'].includes(reason)) record(mode, day, 'fallback', reason);
      if (reason === 'timeout') record(mode, day, 'abandoned', reason);
      if (i % 17 === 0 && reason === 'routed') {
        record(mode, day, 'route_corrected', 'manual');
        plan('app_audit', {
          actor_id: supervisor.id,
          action: 'journey.route_corrected',
          resource_id: intake,
          created_at: sqlDate(assigned),
        });
      }
    }

    const automatic = i % 4 === 0 && reason !== 'send_blocked';
    const noHuman = queued || i % 11 === 0;
    const dialogue = [
      [opening + introduction, false, 0],
      [
        automatic ? 'Olá! Aqui é a recepção da ' + clinic + '. Recebemos sua mensagem.' : detail,
        automatic,
        1,
      ],
      [automatic ? detail : 'Posso acompanhar por aqui?', false, 2],
      [
        noHuman
          ? 'Devo aguardar a resposta da recepção?'
          : 'A recepção vai conferir a solicitação na agenda.',
        !noHuman,
        (assigned - entered) / minute,
      ],
      ['Está bem, agradeço.', false, (assigned - entered) / minute + 1],
      [
        noHuman ? 'Vou aguardar a atualização.' : 'Podemos atualizar a solicitação por aqui.',
        !noHuman,
        (assigned - entered) / minute + 3,
      ],
      ['Até logo!', false, (assigned - entered) / minute + 4],
    ];
    dialogue.forEach(([text, outgoing, offset], index) => {
      const logId = mark(40000 + i * dialogue.length + index);
      const time = sqlDate(entered + offset * minute);
      const system = outgoing && index === 1;
      plan('tab_logs', {
        id: logId,
        sessionid: index < 2 || queued ? intake : session,
        dt: time,
        serialized: logId,
        fromid: outgoing ? (system ? 'demo2a' : agent.id) : person.mobile,
        fromname: outgoing ? (system ? 'Recepção automática de demonstração' : agent.nome) : name,
        toid: outgoing ? person.mobile : queued ? 'queue' : agent.id,
        toname: outgoing ? name : 'Recepção',
        msgdir: outgoing ? 'o' : 'i',
        msgtype: 'chat',
        msgtext: text,
        stread: archived ? 1 : 0,
        ack: outgoing ? 1 : 0,
      });
      if (system || (outgoing && index === 3)) {
        plan('app_outbox', {
          id: logId,
          client_key: fixture + ':' + logId,
          endpoint: syntheticOrigin,
          payload: '{}',
          payload_hash: digest('{}'),
          state: 'accepted',
          created_at: time,
          finished_at: time,
        });
        plan('app_response_messages', {
          outbox_id: logId,
          queue_id: intake,
          origin: system ? 'automatic' : 'human',
        });
      }
    });
    if (!queued)
      conversations.push({
        i,
        session,
        entered,
        person,
        agent,
        contextId: mark(6000 + i),
        intent,
        active,
        archived,
      });
  }
  for (const value of metricRows.values()) plan('app_journey_metrics', value);
  return conversations;
}

function makeRequests(plan, volume, conversations) {
  const rows = [];
  for (let i = 0; i < volume.requests; i++) {
    const conversation = conversations[i % conversations.length];
    const second = i >= conversations.length;
    const intent = second ? cue[(i + 2) % cue.length][1] : conversation.intent;
    const review = i % 7 === 0;
    const created = conversation.entered + (second ? 24 : 12) * minute;
    const state = review || i % 4 === 0 ? 'open' : i % 13 === 0 ? 'cancelled' : 'resolved';
    const row = {
      id: mark(7000 + i),
      session_id: conversation.session,
      context_id: review ? null : conversation.contextId,
      operation_id: mark(8000 + i),
      operation_hash: digest(fixture + ':request:' + i),
      intent,
      review_reason: review ? 'identity_unconfirmed' : null,
      state,
      next_action:
        state !== 'open'
          ? 'none'
          : review
            ? 'review_identity'
            : intent === 'human_handoff'
              ? 'human_handoff'
              : 'work_request',
      outcome:
        state === 'open'
          ? null
          : state === 'cancelled'
            ? 'withdrawn'
            : intent === 'human_handoff'
              ? 'handed_off'
              : 'handled',
      created_at: sqlDate(created),
      updated_at: sqlDate(state === 'open' ? created : created + 5 * minute),
    };
    plan('app_attendance_requests', row);
    rows.push({ row, conversation, created });
  }
  return rows;
}

function makeAgenda(plan, context, requests, conversations) {
  const { volume, people, agents, supervisor, zone, past, future, now } = context;
  const services = ['Primeira consulta odontológica', 'Retorno odontológico'];
  const professionals = Array.from({ length: 3 }, (_, index) => {
    const id = mark(9000 + index);
    plan('app_agenda_professionals', {
      id,
      display_name: team.dentists[index],
    });
    services.forEach((name, service) => {
      plan('app_agenda_services', {
        id: mark(9100 + index * 2 + service),
        professional_id: id,
        display_name: name,
        duration_minutes: 30,
        consultation_type: service ? 'follow_up' : 'first_appointment',
        admin_instruction: 'Conferir a disponibilidade da agenda com a recepção da clínica.',
        quick_reply: 'A recepção pode conferir as opções de horário.',
        return_days: service ? 30 : null,
        waitlist_name: name,
      });
    });
    for (let weekday = 1; weekday <= 5; weekday++) {
      for (const [from, to] of [
        [540, 720],
        [780, 1020],
      ])
        plan('app_agenda_hours', {
          professional_id: id,
          weekday,
          start_minute: from,
          end_minute: to,
        });
    }
    for (let i = 0; i < 2; i++) {
      const blockStart = slot(future[2 + i], 14, (index * 30) % 60, zone);
      plan('app_agenda_blocks', {
        id: mark(9200 + index * 2 + i),
        professional_id: id,
        start_ms: blockStart,
        end_ms: blockStart + 30 * minute,
      });
    }
    return id;
  });
  const eligible = requests.filter(
    ({ row }) =>
      row.context_id &&
      row.state !== 'cancelled' &&
      ['first_appointment', 'follow_up', 'reschedule'].includes(row.intent),
  );
  const atSlot = new Map();
  const used = new Set();
  const futureCancelled = [],
    recentScheduled = [];
  const pastVolume = Math.floor(volume.bookings / 2);
  for (let i = 0; i < volume.bookings; i++) {
    const historical = i < pastVolume;
    const within = historical ? i : i - pastVolume;
    const day = (historical ? past : future)[Math.floor(within / 18)];
    const index = within % 18;
    const professional = Math.floor(index / 6),
      time = (index % 6) * 30;
    const start = slot(day, 9 + Math.floor(time / 60), time % 60, zone);
    const end = start + 30 * minute;
    const created = historical
      ? Math.min(start - 90 * minute, start - (1 + (i % 3)) * clock.dayMs)
      : Math.min(now - (1 + (i % 5)) * 3600000, start - 60 * minute);
    if (!atSlot.has(start)) atSlot.set(start, new Set());
    const bookedPatients = atSlot.get(start);
    const requested =
      i % 4 === 1
        ? null
        : eligible.find(
            ({ row, conversation, created: requestedAt }) =>
              !used.has(row.id) &&
              !bookedPatients.has(conversation.person.id) &&
              requestedAt + 15 * minute <= created &&
              created <= requestedAt + 7 * clock.dayMs &&
              row.intent === (i % 2 ? 'follow_up' : 'first_appointment'),
          );
    // Start at a stable rotating offset for standalone bookings to distribute the fixture workload.
    let selected = requested?.conversation.person;
    if (!selected) {
      for (let offset = 0; offset < people.length; offset++) {
        const candidate = people[(i + offset) % people.length];
        if (!bookedPatients.has(candidate.id)) {
          selected = candidate;
          break;
        }
      }
    }
    bookedPatients.add(selected.id);
    if (requested) {
      used.add(requested.row.id);
      if (requested.row.state === 'open')
        Object.assign(requested.row, {
          state: 'resolved',
          next_action: 'none',
          outcome: 'handled',
          updated_at: sqlDate(created),
        });
    }
    const id = mark(10000 + i),
      serviceIndex = i % 2;
    const status = historical
      ? i % 9 === 0
        ? 'no_show'
        : i % 7 === 0
          ? 'cancelled'
          : 'completed'
      : i % 13 === 0
        ? 'cancelled'
        : 'scheduled';
    const changed =
      status === 'cancelled'
        ? Math.min(now - 10 * minute, start - 25 * minute)
        : historical
          ? end + (i % 5) * minute
          : null;
    const revision = status === 'scheduled' ? 1 : 2;
    const actor = requested?.conversation.agent ?? agents[i % agents.length];
    const booking = {
      id,
      operation_id: mark(11000 + i),
      operation_hash: digest(fixture + ':booking:' + i),
      professional_id: professionals[professional],
      service_id: mark(9100 + professional * 2 + serviceIndex),
      patient_id: selected.id,
      session_id: requested?.conversation.session ?? null,
      context_id: requested?.conversation.contextId ?? null,
      request_id: requested?.row.id ?? null,
      duration_minutes: 30,
      start_ms: start,
      end_ms: end,
      status,
      revision,
      created_by: actor.id,
      created_at: sqlDate(created),
    };
    plan('app_agenda_bookings', booking);
    if (status !== 'scheduled')
      plan('app_agenda_booking_events', {
        booking_id: id,
        revision,
        action: status,
        reason: status === 'cancelled' ? 'patient_request' : null,
        previous_status: 'scheduled',
        status,
        previous_start_ms: start,
        previous_end_ms: end,
        start_ms: start,
        end_ms: end,
        actor_id: actor.id,
        created_at: sqlDate(changed),
      });
    if (i % 3 === 0 && ['scheduled', 'completed', 'no_show'].includes(status)) {
      plan('app_agenda_booking_confirmations', {
        booking_id: id,
        booking_revision: 1,
        actor_id: actor.id,
        confirmed_at: sqlDate(created + 15 * minute),
      });
    }
    if (status === 'no_show') {
      const task = mark(12000 + i);
      const due = day.add({ days: 2 }).toString();
      plan('app_agenda_recovery_tasks', {
        id: task,
        patient_id: selected.id,
        context_id: booking.context_id,
        booking_id: id,
        kind: 'no_show',
        due_date: due,
        state: 'open',
      });
      plan('app_agenda_recovery_task_events', {
        task_id: task,
        due_date: due,
        state: 'open',
        recorded_at: sqlDate(changed),
      });
    }
    if (!historical && status === 'cancelled') futureCancelled.push({ booking, serviceIndex });
    if (!historical && status === 'scheduled') recentScheduled.push(booking);
  }

  const reception = conversations.filter(({ active }) => active);
  reception.slice(0, volume.active).forEach((conversation, i) => {
    const source = futureCancelled[i];
    const type = source?.serviceIndex ?? i % 2;
    const id = mark(13000 + i);
    const availableFrom = source
      ? source.booking.start_ms - 30 * minute
      : slot(future[0], 9, 0, zone);
    const availableUntil = source
      ? source.booking.end_ms + 30 * minute
      : slot(future[5], 17, 0, zone);
    const created = sqlDate(conversation.entered + 16 * minute);
    plan('app_agenda_wait_entries', {
      id,
      context_id: conversation.contextId,
      patient_id: conversation.person.id,
      service_name: services[type],
      preferred_professional_id: source?.booking.professional_id ?? null,
      available_from_ms: availableFrom,
      available_until_ms: availableUntil,
      state: i % 7 === 6 ? 'withdrawn' : 'waiting',
      created_at: created,
    });
    if (source && i % 7 !== 6 && source.booking.patient_id !== conversation.person.id) {
      plan('app_agenda_recovery_offers', {
        id: mark(14000 + i),
        wait_id: id,
        source_id: source.booking.id,
        duration_minutes: 30,
        expires_ms: Math.min(source.booking.start_ms - 15 * minute, now + 120 * minute),
        state: i % 4 === 3 ? 'declined' : 'pending',
        created_at: sqlDate(now - 4 * minute),
      });
    }
    if (i % 3 === 0) {
      const task = mark(15000 + i),
        due = future[(i % 3) + 1].toString();
      plan('app_agenda_recovery_tasks', {
        id: task,
        patient_id: conversation.person.id,
        context_id: conversation.contextId,
        booking_id: null,
        kind: 'follow_up',
        due_date: due,
        state: 'open',
      });
      plan('app_agenda_recovery_task_events', {
        task_id: task,
        due_date: due,
        state: 'open',
        recorded_at: created,
      });
    }
  });

  recentScheduled.slice(0, volume.bookings >= 100 ? 12 : 3).forEach((booking, i) => {
    const id = mark(16000 + i);
    plan('app_agenda_reminder_responses', {
      id,
      event_key: digest(fixture + ':response:' + i),
      booking_id: i % 4 === 0 ? null : booking.id,
      booking_revision: i % 4 === 0 ? null : booking.revision,
      intent: i % 4 === 0 ? 'unknown' : i % 2 ? 'reschedule' : 'cancel',
      disposition: i % 4 === 0 ? 'review_required' : 'action_required',
      code: i % 4 === 0 ? 'INTENT_REVIEW' : null,
      created_at: sqlDate(now - 40 * minute),
    });
    if (i % 3 === 0)
      plan('app_agenda_pilot_handling', {
        item_kind: 'response',
        item_id: id,
        triaged_by: supervisor.id,
        closed_by: i % 2 ? supervisor.id : null,
        closed_at: i % 2 ? sqlDate(now - 15 * minute) : null,
      });
  });
}

function makePlan({ selectedScale, zone, actors, reasons, now }) {
  const volume = scale[selectedScale];
  const today = clock.dateAt(now, zone);
  const past = daysAround(today, -1, 29),
    future = daysAround(today, 1, 14);
  const tables = new Map();
  const add = (table, data) => {
    if (!tables.has(table)) tables.set(table, []);
    tables.get(table).push(data);
  };
  const [a, b, supervisor] = actors;
  const patientsCreated = sqlDate(now - 45 * clock.dayMs);
  const people = customers(add, volume, supervisor, patientsCreated);
  const context = { volume, people, agents: [a, b], supervisor, reasons, zone, past, future, now };
  const conversations = makeConversations(add, context);
  const requests = makeRequests(add, volume, conversations);
  makeAgenda(add, context, requests, conversations);
  add('app_audit', {
    actor_id: supervisor.id,
    action: 'demo2a.seeded.' + selectedScale,
    resource_id: mark(1),
    created_at: sqlDate(now),
  });
  return {
    tables,
    dates: { anchor: today.toString(), past: past[0].toString(), future: future[0].toString() },
    phones: [...new Set(people.map(({ mobile }) => mobile))],
  };
}

module.exports = { fixture, prefix, scope, mark, makePlan, scale, syntheticOrigin };
