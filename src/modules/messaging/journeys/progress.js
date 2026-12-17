'use strict';
const { advance, begin, explicit, follow } = require('./graph');

function without(variables, ...keys) {
  return Object.fromEntries(Object.entries(variables).filter(([key]) => !keys.includes(key)));
}

function ask(
  node,
  phase,
  options,
  question,
  step,
  variables,
  prefix = [],
  attempts = 0,
  moves = 0,
) {
  const labels = options.map(({ label }, index) => index + 1 + ' · ' + label);
  const messages = [...prefix, question + '\n' + labels.join('\n')];
  return {
    node: node.id,
    steps: step,
    attempts,
    messages,
    text: messages.join('\n'),
    variables: { ...variables, _agenda: { phase, options, question, moves } },
    quickReplies: options.map(({ label }, index) => ({ label, answer: String(index + 1) })),
  };
}

function distinct(options) {
  const counts = new Map();
  for (const option of options) {
    const key = explicit(option.label);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return options.map((option, index) =>
    counts.get(explicit(option.label)) > 1
      ? { ...option, label: option.label + ' (opção ' + (index + 1) + ')' }
      : option,
  );
}

async function openAgenda(agendaLookup, conn, node, steps, variables, messages, moves = 0) {
  const clean = without(
    variables,
    '_agenda',
    '_professional',
    '_service',
    'profissional.nome',
    'servico.nome',
  );
  const pairs = await agendaLookup.offeredPairs(conn, node.pairs);
  if (!pairs.length) return null;
  const names = new Map(pairs.map((pair) => [pair.professionalId, pair.professional]));
  return ask(
    node,
    'professional',
    distinct(Array.from(names, ([id, label]) => ({ id, label }))),
    'Com qual profissional você quer consultar horários?',
    steps,
    clean,
    messages,
    0,
    moves,
  );
}

async function nextAgenda(agendaLookup, conn, graph, node, state, input, now, agendaEmpty) {
  const variables = state.variables || {};
  const active = variables._agenda;
  if (!active) return { reason: 'configuration_unavailable' };
  const answer = explicit(input);
  const position = /^[1-9]$/.test(answer || '') ? Number(answer) - 1 : -1;
  const option =
    active.options[position] ||
    active.options.find((item) => explicit(item.label) === answer && answer);
  if (!option) {
    const attempts = state.attempts + 1;
    return attempts >= graph.attempts
      ? { reason: 'attempt_limit' }
      : ask(
          node,
          active.phase,
          active.options,
          active.question,
          state.steps,
          variables,
          [graph.unknown],
          attempts,
          active.moves,
        );
  }
  const step = state.steps;
  if (option.id === 'continue')
    return follow(graph, node.next, without(variables, '_agenda'), step + 1);
  const moves = (active.moves || 0) + 1;
  if (moves > 10) return { reason: 'step_limit' };
  if (option.id === 'professional')
    return openAgenda(agendaLookup, conn, node, step, variables, [], moves);
  const professional = active.phase === 'professional' ? option.id : variables._professional;
  const pairs = (await agendaLookup.offeredPairs(conn, node.pairs)).filter(
    (pair) => pair.professionalId === professional,
  );
  if (!pairs.length) return null;
  if (active.phase === 'professional' || option.id === 'service') {
    const options = distinct(pairs.map((pair) => ({ id: pair.serviceId, label: pair.service })));
    return ask(
      node,
      'service',
      [...options, { id: 'professional', label: 'Trocar de profissional' }],
      'Qual serviço você procura?',
      step,
      {
        ...without(variables, '_service', 'servico.nome'),
        _professional: professional,
        'profissional.nome': pairs[0].professional,
      },
      [],
      0,
      moves,
    );
  }
  const pair = pairs.find((item) => item.serviceId === option.id);
  if (!pair) throw new Error('Agenda offer was removed');
  const { zone, times } = agendaEmpty
    ? { times: [] }
    : await agendaLookup.slots(conn, pair, node.days, now);
  const chosen = { ...variables, _service: pair.serviceId, 'servico.nome': pair.service };
  if (!times.length)
    return follow(
      graph,
      node.empty,
      without(chosen, '_agenda', '_professional', '_service', 'profissional.nome', 'servico.nome'),
      step + 1,
      [
        node.days === 1
          ? 'Nenhum horário livre hoje.'
          : 'Nenhum horário livre nos próximos ' + node.days + ' dias.',
      ],
    );
  return ask(
    node,
    'slots',
    [
      { id: 'continue', label: 'Continuar' },
      { id: 'service', label: 'Trocar de serviço' },
      { id: 'professional', label: 'Trocar de profissional' },
    ],
    'Horários livres (' + zone + '):\n' + times.join('\n') + '\nA consulta não reserva horários.',
    step,
    chosen,
    [],
    0,
    moves,
  );
}

function failed(graph, node, variables, step, messages) {
  return follow(
    graph,
    node.failure,
    without(variables, '_agenda', '_professional', '_service', 'profissional.nome', 'servico.nome'),
    step + 1,
    [...messages, 'Não foi possível consultar a agenda agora.'],
  );
}

async function progress(
  conn,
  graph,
  state,
  input,
  now,
  { agendaLookup, agendaFailure = false, agendaEmpty = false } = {},
) {
  const active =
    state && graph.nodes.find((node) => node.id === state.node_key && node.type === 'agenda');
  let result;
  if (active) {
    try {
      if (agendaFailure) throw new Error('Simulated agenda failure');
      result = await nextAgenda(agendaLookup, conn, graph, active, state, input, now, agendaEmpty);
      if (!result) result = failed(graph, active, state.variables || {}, state.steps, []);
    } catch (error) {
      if (error.fatal || ['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code))
        throw error;
      result = failed(graph, active, state.variables || {}, state.steps, []);
    }
  } else result = state ? advance(graph, state, input) : begin(graph);
  while (result.agenda) {
    const { agenda, variables, steps, messages } = result;
    try {
      if (agendaFailure) throw new Error('Simulated agenda failure');
      const opened = await openAgenda(agendaLookup, conn, agenda, steps, variables, messages);
      if (opened) return opened;
      result = failed(graph, agenda, variables, steps, messages);
    } catch (error) {
      if (error.fatal || ['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code))
        throw error;
      result = failed(graph, agenda, variables, steps, messages);
    }
  }
  return result;
}

module.exports = { progress };
