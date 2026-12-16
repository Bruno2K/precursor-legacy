'use strict';
const { fail } = require('../../../platform/errors');

const intents = [
  'first_appointment',
  'follow_up',
  'reschedule',
  'cancellation',
  'question',
  'human_handoff',
];
const normalize = (value) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');

// Only explicit administrative selections can advance a journey. Everything else goes to a person.
const administrativeWords = new Set(
  (
    'quero gostaria preciso de do da um uma o a com falar atendimento atendente pessoa humano humana recepcao ' +
    'marcar agendar agenda agendamento consulta primeira retorno remarcar reagendar remarcacao trocar mudar ' +
    'alterar cancelar cancelamento desmarcar duvida duvidas pergunta informacao informacoes ajuda menu ' +
    'sim nao voltar continuar inicio iniciar opcoes horario horarios confirmar oi ola bom dia boa tarde noite obrigado obrigada'
  ).split(' '),
);
function selection(value) {
  if (typeof value !== 'string' || value.length > 80) return null;
  const key = normalize(value)
    .replace(/^[!?.,]+|[!?.,]+$/g, '')
    .trim();
  return /^\d{1,2}$/.test(key) ||
    (key && key.split(' ').every((word) => administrativeWords.has(word)))
    ? key
    : null;
}
function label(value, max, what) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > max ||
    /[\p{Cc}<>]/u.test(value)
  )
    throw fail('VALIDATION', 'Confira ' + what + '.');
  return value.trim();
}
function message(value, what) {
  const result = label(value, 320, what);
  if (
    /\b(?:sintoma\w*|diagnostic\w*|medicamento\w*|remedio\w*|receita\w*|dosagem\w*|cpf|senha|prontuario\w*|laudo\w*|dor|febre)\b/.test(
      normalize(result),
    )
  )
    throw fail('VALIDATION', 'Use somente mensagens administrativas.');
  return result;
}

function prepare(input, { draft = false } = {}) {
  if (!input || !Array.isArray(input.nodes) || input.nodes.length < 2 || input.nodes.length > 24)
    throw fail('VALIDATION', 'Cadastre entre 2 e 24 etapas.');
  const key = (value) => {
    if (typeof value !== 'string' || !/^[a-z0-9-]{1,36}$/.test(value))
      throw fail('VALIDATION', 'Selecione uma etapa de destino.');
    return value;
  };
  const target = (value) => (draft && value === '' ? '' : key(value));
  const field = (validateField, value, ...parameters) =>
    draft && typeof value === 'string' && !value.trim() ? '' : validateField(value, ...parameters);
  const integer = (value, low, high, what) => {
    if (!Number.isInteger(value) || value < low || value > high)
      throw fail('VALIDATION', 'Confira ' + what + '.');
    return value;
  };
  const nodes = input.nodes.map((node) => {
    const id = key(node?.id);
    const name = field(label, node.name, 50, 'o nome da etapa');
    if (node.type === 'route') {
      if (!intents.includes(node.intent)) throw fail('VALIDATION', 'Selecione uma intenção.');
      return {
        id,
        name,
        type: 'route',
        intent: node.intent,
        sector: node.sector ? label(node.sector, 50, 'o setor') : null,
      };
    }
    if (node.type !== 'menu' || !Array.isArray(node.options) || node.options.length > 9)
      throw fail('VALIDATION', 'Cadastre até 9 opções por pergunta.');
    const options = node.options.map((option) => {
      const caption = field(label, option?.label, 50, 'o texto da opção');
      if (
        ((!draft || caption) && !selection(caption)) ||
        !Array.isArray(option.aliases) ||
        option.aliases.length > 8 ||
        option.aliases.some((alias) => !selection(alias))
      )
        throw fail('VALIDATION', 'Use opções administrativas curtas e até 8 sinônimos por opção.');
      return {
        label: caption,
        aliases: option.aliases.map((alias) => alias.trim()),
        to: target(option.to),
      };
    });
    return { id, name, type: 'menu', text: field(message, node.text, 'a pergunta'), options };
  });
  return {
    start: target(input.start),
    greeting: field(message, input.greeting, 'a saudação'),
    unknown: field(message, input.unknown, 'a resposta desconhecida'),
    attempts: integer(input.attempts, 1, 5, 'o limite de tentativas'),
    steps: integer(input.steps, 2, 15, 'o limite de etapas'),
    idleMinutes: integer(input.idleMinutes, 1, 1440, 'o tempo de inatividade'),
    nodes,
  };
}
function optionIndex(node) {
  const index = new Map();
  node.options.forEach((option, position) => {
    for (const key of new Set([
      String(position + 1),
      selection(option.label),
      ...option.aliases.map(selection),
    ])) {
      if (index.has(key)) throw fail('VALIDATION', 'Opções ambíguas em “' + node.name + '”.');
      index.set(key, option.to);
    }
  });
  return index;
}

function validate(graph, sectors) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  if (
    nodes.size !== graph.nodes.length ||
    new Set(graph.nodes.map((node) => normalize(node.name))).size !== nodes.size
  )
    throw fail('VALIDATION', 'Cada etapa precisa de um nome diferente.');
  if (nodes.get(graph.start)?.type !== 'menu')
    throw fail('VALIDATION', 'Selecione uma pergunta inicial.');
  for (const node of nodes.values()) {
    if (node.type === 'route') {
      if (node.sector && !sectors.includes(node.sector))
        throw fail('VALIDATION', 'Selecione um setor cadastrado em “' + node.name + '”.');
      continue;
    }
    if (!node.options.length || node.options.some((option) => !nodes.has(option.to)))
      throw fail('VALIDATION', 'Preencha todas as saídas de “' + node.name + '”.');
    optionIndex(node);
  }
  const reachable = new Set([graph.start]);
  for (const id of reachable)
    for (const option of nodes.get(id).options || []) reachable.add(option.to);
  if (reachable.size !== nodes.size)
    throw fail('VALIDATION', 'Conecte todas as etapas à pergunta inicial.');
  // Cycles may revisit menus, but each menu must have an exit within the runtime step budget.
  const exits = new Set(graph.nodes.filter((node) => node.type === 'route').map((node) => node.id));
  for (let i = 0; i < graph.steps; i++) {
    const next = graph.nodes.filter((node) => node.options?.some((option) => exits.has(option.to)));
    for (const node of next) exits.add(node.id);
  }
  if (exits.size !== nodes.size)
    throw fail('VALIDATION', 'Toda pergunta precisa alcançar um encaminhamento dentro do limite.');
  return graph;
}
function prompt(node) {
  return (
    node.text +
    '\n' +
    node.options.map((option, index) => index + 1 + ' · ' + option.label).join('\n')
  );
}
function advance(graph, state, value) {
  const key = selection(value);
  if (!key) return { reason: 'manual_review' };
  const node = graph.nodes.find(({ id }) => id === state.node_key);
  const to = optionIndex(node).get(key);
  const steps = state.steps + 1;
  if (!to) {
    const attempts = state.attempts + 1;
    return attempts >= graph.attempts
      ? { reason: 'attempt_limit' }
      : { node: node.id, steps: state.steps, attempts, text: graph.unknown + '\n' + prompt(node) };
  }
  const target = graph.nodes.find(({ id }) => id === to);
  if (target.type === 'route')
    return {
      reason: target.intent === 'human_handoff' ? 'human_requested' : 'routed',
      intent: target.intent,
      sector: target.sector,
      route: target.id,
    };
  if (steps >= graph.steps) return { reason: 'step_limit' };
  return { node: target.id, steps, attempts: 0, text: prompt(target) };
}
function defaults() {
  const answers = [
    ['Agendar', 'first_appointment', ['marcar consulta', 'primeira consulta']],
    ['Remarcar', 'reschedule', ['mudar horário', 'reagendar']],
    ['Cancelar', 'cancellation', ['desmarcar']],
    ['Dúvidas', 'question', ['informações', 'ajuda']],
    ['Falar com uma pessoa', 'human_handoff', ['atendente', 'recepção']],
  ];
  return {
    start: 'entrada',
    greeting: 'Olá! Você entrou em contato com a recepção.',
    unknown: 'Escolha uma das opções ou fale com uma pessoa.',
    attempts: 3,
    steps: 8,
    idleMinutes: 10,
    nodes: [
      {
        id: 'entrada',
        name: 'Menu inicial',
        type: 'menu',
        text: 'Como podemos ajudar?',
        options: answers.map(([label, to, aliases]) => ({
          label,
          to: to.replaceAll('_', '-'),
          aliases,
        })),
      },
      ...answers.map(([name, intent]) => ({
        id: intent.replaceAll('_', '-'),
        name,
        intent,
        type: 'route',
        sector: null,
      })),
    ],
  };
}
module.exports = { prepare, validate, selection, advance, prompt, defaults, intents, label };
