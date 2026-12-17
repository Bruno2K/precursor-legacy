'use strict';
const { fail } = require('../../../platform/errors');

const intentNames = {
  first_appointment: 'Agendar',
  follow_up: 'Retorno',
  reschedule: 'Remarcar',
  cancellation: 'Cancelar',
  question: 'Dúvidas',
  human_handoff: 'Falar com uma pessoa',
};
const intents = Object.keys(intentNames);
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
function explicit(value) {
  if (typeof value !== 'string' || value.length > 80) return null;
  const key = normalize(value)
    .replace(/^[!?.,]+|[!?.,]+$/g, '')
    .trim();
  return /^[a-z0-9]+(?:[ -][a-z0-9]+)*$/.test(key) ? key : null;
}
function label(value, max, what, multiline = false) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > max ||
    /[\p{Cc}<>]/u.test(multiline ? value.replaceAll('\n', '') : value)
  )
    throw fail('VALIDATION', 'Confira ' + what + '.');
  return value.trim();
}
function message(value, what, multiline = false) {
  const source = multiline && typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : value;
  const result = label(source, 320, what, multiline);
  if (
    /\b(?:sintoma\w*|diagnostic\w*|medicamento\w*|remedio\w*|receita\w*|dosagem\w*|cpf|senha|prontuario\w*|laudo\w*|dor|febre)\b/.test(
      normalize(result),
    )
  )
    throw fail('VALIDATION', 'Use somente mensagens administrativas.');
  return result;
}

function prepare(input, { draft = false, customIntents = [] } = {}) {
  if ([2, 3].includes(input?.schemaVersion))
    return prepareVersioned(input, { draft, customIntents });
  if (input?.schemaVersion != null && input.schemaVersion !== 1)
    throw fail('VALIDATION', 'Formato de fluxo indisponível.');
  if (
    !input ||
    !Array.isArray(input.nodes) ||
    (!draft && input.nodes.length < 2) ||
    input.nodes.length > 24
  )
    throw fail('VALIDATION', 'Cadastre entre 2 e 24 etapas.');
  const choose = input.triage === true ? explicit : selection;
  const allowedIntents = new Set([...intents, ...customIntents.map(({ id }) => id)]);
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
      if (!allowedIntents.has(node.intent))
        throw invalidNode(node, 'Selecione uma intenção cadastrada.');
      if (node.teamId && !/^[\w-]{1,36}$/.test(node.teamId))
        throw fail('VALIDATION', 'Selecione uma equipe.');
      return {
        id,
        name,
        type: 'route',
        intent: node.intent,
        sector: node.teamId ? null : node.sector ? label(node.sector, 50, 'o setor') : null,
        ...(node.teamId ? { teamId: node.teamId } : {}),
      };
    }
    if (node.type !== 'menu' || !Array.isArray(node.options) || node.options.length > 9)
      throw fail('VALIDATION', 'Cadastre até 9 opções por pergunta.');
    const options = node.options.map((option) => {
      const caption = field(label, option?.label, 50, 'o texto da opção');
      if (
        ((!draft || caption) && !choose(caption)) ||
        !Array.isArray(option.aliases) ||
        option.aliases.length > 8 ||
        option.aliases.some((alias) => !choose(alias))
      )
        throw fail('VALIDATION', 'Use opções administrativas curtas e até 8 sinônimos por opção.');
      return {
        label: caption,
        aliases: option.aliases.map((alias) => alias.trim()),
        to: option.to === '' ? '' : target(option.to),
      };
    });
    return { id, name, type: 'menu', text: field(message, node.text, 'a pergunta', true), options };
  });
  return {
    ...(input.triage === true ? { triage: true } : {}),
    start: target(input.start),
    greeting: field(message, input.greeting, 'a saudação'),
    unknown: field(message, input.unknown, 'a resposta desconhecida'),
    attempts: integer(input.attempts, 1, 5, 'o limite de tentativas'),
    steps: integer(input.steps, 2, 15, 'o limite de etapas'),
    idleMinutes: integer(input.idleMinutes, 1, 1440, 'o tempo de inatividade'),
    nodes,
  };
}

const variableKey = /^[a-z][a-z0-9_]{0,29}$/;
const agendaKeys = ['profissional.nome', 'servico.nome'];
const variableToken = /\{\{((?:profissional|servico)\.nome|[a-z][a-z0-9_]{0,29})\}\}/g;
const attachmentKey = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function prepareVersioned(input, config) {
  const { nodes, schemaVersion, ...settings } = input;
  if (!Array.isArray(nodes) || nodes.length > 24) throw fail('VALIDATION', 'Confira as etapas.');
  const common = prepare({ ...settings, triage: true, nodes: [] }, { ...config, draft: true });
  const clean = nodes.map((node) => {
    const { id, name, type } = node ?? {};
    if (!/^[a-z0-9-]{1,36}$/.test(id || '')) throw fail('VALIDATION', 'Confira a etapa.');
    if (type === 'menu' || type === 'route') {
      const [base] = prepare(
        { ...settings, triage: true, nodes: [node] },
        { ...config, draft: true },
      ).nodes;
      if (!config.draft) {
        label(name, 50, 'o nome da etapa');
        if (type === 'menu') {
          message(base.text, 'a pergunta', true);
          base.options.forEach((option) => label(option.label, 50, 'o texto da opção'));
        }
      }
      if (type !== 'menu') return base;
      if (schemaVersion === 3 && node.format && node.format !== 'text') {
        if (!['list', 'buttons'].includes(node.format))
          throw invalidNode(node, 'Formato de pergunta indisponível.');
        if (!config.draft && node.textFallback !== true)
          throw invalidNode(
            node,
            'Ative a alternativa textual. O formato nativo ainda não está disponível.',
          );
        if (node.format === 'buttons' && node.options.length > 3)
          throw invalidNode(node, 'Configure até três botões.');
        base.format = node.format;
        base.textFallback = node.textFallback === true;
      }
      if (!node.capture) return base;
      if (typeof node.capture !== 'string' || !variableKey.test(node.capture))
        throw invalidNode(node, 'Confira o nome da variável.');
      return { ...base, capture: node.capture };
    }
    const base = {
      id,
      name: config.draft && name === '' ? '' : label(name, 50, 'o nome da etapa'),
      type,
    };
    const next = (value) => {
      if (config.draft && value === '') return '';
      if (typeof value !== 'string' || !/^[a-z0-9-]{1,36}$/.test(value))
        throw invalidNode(node, 'Selecione uma etapa de destino.');
      return value;
    };
    if (type === 'message')
      return {
        ...base,
        text: config.draft && node.text === '' ? '' : message(node.text, 'a mensagem', true),
        next: next(node.next),
      };
    if (type === 'image' && schemaVersion === 3) {
      const { attachmentId, text } = node;
      if (
        !(typeof attachmentId === 'string' && attachmentKey.test(attachmentId)) &&
        !(config.draft && attachmentId === '')
      )
        throw invalidNode(node, 'Anexe uma imagem.');
      if (!config.draft && (typeof text !== 'string' || !text.trim()))
        throw invalidNode(node, 'Escreva a mensagem alternativa para o canal de texto.');
      return {
        ...base,
        attachmentId,
        text: config.draft && text === '' ? '' : message(text, 'a alternativa textual', true),
        next: next(node.next),
      };
    }
    if (type === 'decision') {
      const { variable, equals } = node;
      if (
        typeof variable !== 'string' ||
        (!variableKey.test(variable) &&
          !agendaKeys.includes(variable) &&
          !(config.draft && variable === ''))
      )
        throw invalidNode(node, 'Selecione uma variável para a condição.');
      return {
        ...base,
        variable,
        equals: config.draft && equals === '' ? '' : label(equals, 50, 'o valor da condição'),
        yes: next(node.yes),
        no: next(node.no),
      };
    }
    if (type === 'agenda' && schemaVersion === 3) {
      const { pairs, days } = node;
      if (
        !Array.isArray(pairs) ||
        pairs.length > 6 ||
        (!config.draft && !pairs.length) ||
        pairs.some(
          (pair) =>
            !pair ||
            typeof pair.professionalId !== 'string' ||
            typeof pair.serviceId !== 'string' ||
            !attachmentKey.test(pair.professionalId) ||
            !attachmentKey.test(pair.serviceId),
        ) ||
        new Set(pairs.map((pair) => pair.serviceId)).size !== pairs.length
      )
        throw invalidNode(node, 'Selecione até seis ofertas de profissionais e serviços.');
      if (!Number.isInteger(days) || days < 1 || days > 14)
        throw invalidNode(node, 'Consulte de 1 a 14 dias.');
      return {
        ...base,
        days,
        pairs: pairs.map(({ professionalId, serviceId }) => ({ professionalId, serviceId })),
        next: next(node.next),
        empty: next(node.empty),
        failure: next(node.failure),
      };
    }
    throw invalidNode(node, 'Tipo de etapa indisponível.');
  });
  if (!config.draft) {
    message(common.greeting, 'a saudação');
    message(common.unknown, 'a resposta desconhecida');
  }
  return { ...common, schemaVersion, nodes: clean };
}

function edges(node) {
  if (node.type === 'message' || node.type === 'image') return [node.next];
  if (node.type === 'decision') return [node.yes, node.no];
  if (node.type === 'agenda') return [node.next, node.empty, node.failure];
  return (node.options || []).map((option) => option.to);
}
function optionIndex(node, choose) {
  const index = new Map();
  node.options.forEach((option, position) => {
    for (const key of new Set([
      String(position + 1),
      choose(option.label),
      ...option.aliases.map(choose),
    ])) {
      if (index.has(key)) throw invalidNode(node, 'Opções ambíguas em “' + node.name + '”.');
      index.set(key, option.to);
    }
  });
  return index;
}

function invalidNode(node, message) {
  const error = fail('VALIDATION', message);
  error.nodeId = node?.id;
  return error;
}

function pathsWithoutVariable(nodes, start, key) {
  const unchecked = new Set();
  const checked = new Set();
  const pending = [{ id: start, assigned: false }];
  for (const { id, assigned } of pending) {
    const visited = assigned ? checked : unchecked;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = nodes.get(id);
    if (node.type === 'agenda' && agendaKeys.includes(key)) {
      pending.push(
        { id: node.next, assigned: true },
        { id: node.empty, assigned: false },
        { id: node.failure, assigned: false },
      );
    } else {
      for (const to of edges(node))
        pending.push({ id: to, assigned: assigned || node.capture === key });
    }
  }
  return unchecked;
}

function validate(graph, sectors) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  if (
    nodes.size !== graph.nodes.length ||
    new Set(graph.nodes.map((node) => normalize(node.name))).size !== nodes.size
  )
    throw fail('VALIDATION', 'Cada etapa precisa de um nome diferente.');
  if (graph.schemaVersion >= 2 ? !nodes.has(graph.start) : nodes.get(graph.start)?.type !== 'menu')
    throw invalidNode(nodes.get(graph.start), 'Selecione uma pergunta inicial.');
  for (const node of nodes.values()) {
    if (node.type === 'route') {
      if (node.sector && !sectors.includes(node.sector))
        throw invalidNode(node, 'Selecione um setor cadastrado em “' + node.name + '”.');
      continue;
    }
    if (!edges(node).length || edges(node).some((to) => !nodes.has(to)))
      throw invalidNode(node, 'Preencha todas as saídas de “' + node.name + '”.');
    if (node.type === 'menu') optionIndex(node, graph.triage ? explicit : selection);
  }
  if (graph.schemaVersion >= 2) {
    const uncheckedPaths = new Map();
    const keys = new Set(graph.nodes.map((node) => node.capture).filter(Boolean));
    const agenda = graph.nodes.some((node) => node.type === 'agenda');
    if (agenda) agendaKeys.forEach((key) => keys.add(key));
    for (const key of keys) uncheckedPaths.set(key, pathsWithoutVariable(nodes, graph.start, key));
    for (const node of graph.nodes) {
      const used =
        node.type === 'decision'
          ? [node.variable]
          : Array.from((node.text || '').matchAll(variableToken), (match) => match[1]);
      for (const name of used) {
        const path = uncheckedPaths.get(name);
        if (!path) throw invalidNode(node, 'Variável desconhecida: ' + name + '.');
        if (path.has(node.id))
          throw invalidNode(
            node,
            'Grave a variável “' + name + '” antes desta etapa em todos os caminhos.',
          );
      }
    }
  }
  const reachable = new Set([graph.start]);
  for (const id of reachable) for (const to of edges(nodes.get(id))) reachable.add(to);
  if (reachable.size !== nodes.size)
    throw invalidNode(
      graph.nodes.find(({ id }) => !reachable.has(id)),
      'Conecte todas as etapas à pergunta inicial.',
    );
  // Cycles may revisit menus, but each menu must have an exit within the runtime step budget.
  const exits = new Set(graph.nodes.filter((node) => node.type === 'route').map((node) => node.id));
  for (let i = 0; i < graph.steps; i++) {
    const next = graph.nodes.filter((node) => edges(node).some((to) => exits.has(to)));
    for (const node of next) exits.add(node.id);
  }
  if (exits.size !== nodes.size)
    throw invalidNode(
      graph.nodes.find(({ id }) => !exits.has(id)),
      'Toda pergunta precisa alcançar um encaminhamento dentro do limite.',
    );
  return graph;
}
function prompt(node) {
  return (
    node.text +
    '\n' +
    node.options.map((option, index) => index + 1 + ' · ' + option.label).join('\n')
  );
}
function interpolate(text, variables) {
  let missing = false;
  const result = text.replace(variableToken, (_, key) => {
    if (!Object.hasOwn(variables, key)) missing = true;
    return variables[key] || '';
  });
  return missing ? null : result;
}

function follow(graph, id, variables, steps, messages = []) {
  while (steps <= graph.steps) {
    const node = graph.nodes.find((item) => item.id === id);
    if (!node) return { reason: 'configuration_unavailable' };
    if (node.type === 'route')
      return {
        reason: node.intent === 'human_handoff' ? 'human_requested' : 'routed',
        intent: node.intent,
        sector: node.sector,
        teamId: node.teamId,
        route: node.id,
        messages,
      };
    if (steps === graph.steps) break;
    if (node.type === 'agenda') return { agenda: node, steps, variables, messages };
    if (node.type === 'decision') {
      if (!Object.hasOwn(variables, node.variable)) return { reason: 'missing_variable', messages };
      id = normalize(variables[node.variable]) === normalize(node.equals) ? node.yes : node.no;
    } else {
      const text = interpolate(node.type === 'menu' ? prompt(node) : node.text, variables);
      if (text == null) return { reason: 'missing_variable', messages };
      messages.push(text);
      if (node.type === 'menu')
        return { node: id, attempts: 0, steps, variables, messages, text: messages.join('\n') };
      id = node.next;
    }
    steps++;
  }
  return { reason: 'step_limit', messages };
}

function begin(graph) {
  if (graph.schemaVersion >= 2) return follow(graph, graph.start, {}, 0, [graph.greeting]);
  const question = prompt(graph.nodes.find((node) => node.id === graph.start));
  return {
    node: graph.start,
    attempts: 0,
    steps: 0,
    text: graph.greeting + '\n' + question,
    messages: [graph.greeting, question],
  };
}

function advance(graph, state, value) {
  const choose = graph.triage ? explicit : selection;
  const key = choose(value);
  if (!key) return { reason: 'manual_review' };
  const node = graph.nodes.find(({ id }) => id === state.node_key);
  const to = optionIndex(node, choose).get(key);
  if (!to && graph.triage && !selection(value)) return { reason: 'free_text' };
  const steps = state.steps + 1;
  if (!to) {
    const attempts = state.attempts + 1;
    const question =
      graph.schemaVersion >= 2 ? interpolate(prompt(node), state.variables || {}) : prompt(node);
    if (question == null) return { reason: 'missing_variable' };
    return attempts >= graph.attempts
      ? { reason: 'attempt_limit' }
      : {
          node: node.id,
          steps: state.steps,
          attempts,
          ...(graph.schemaVersion >= 2 ? { variables: state.variables } : {}),
          text: graph.unknown + '\n' + question,
        };
  }
  const target = graph.nodes.find(({ id }) => id === to);
  if (graph.schemaVersion >= 2) {
    const variables = { ...(state.variables || {}) };
    if (node.capture) {
      const option = node.options.find((item, index) =>
        [String(index + 1), choose(item.label), ...item.aliases.map(choose)].includes(key),
      );
      variables[node.capture] = option.label;
    }
    return follow(graph, to, variables, steps);
  }
  if (target.type === 'route')
    return {
      reason: target.intent === 'human_handoff' ? 'human_requested' : 'routed',
      intent: target.intent,
      sector: target.sector,
      ...(target.teamId ? { teamId: target.teamId } : {}),
      route: target.id,
      ...(graph.triage
        ? {
            option: node.options.find((item, index) =>
              [String(index + 1), choose(item.label), ...item.aliases.map(choose)].includes(key),
            ).label,
          }
        : {}),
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
module.exports = {
  prepare,
  validate,
  selection,
  advance,
  begin,
  follow,
  prompt,
  defaults,
  intents,
  intentNames,
  normalize,
  label,
  invalidNode,
  explicit,
  attachmentKey,
};
