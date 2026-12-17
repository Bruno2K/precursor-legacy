'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  advance,
  begin,
  defaults,
  prepare,
  validate,
} = require('../src/modules/messaging/journeys/graph');

function flow() {
  return {
    ...defaults(),
    schemaVersion: 2,
    start: 'ask',
    nodes: [
      {
        id: 'ask',
        name: 'Escolher',
        type: 'menu',
        text: 'Qual serviço?',
        capture: 'servico',
        options: [{ label: 'Retorno', aliases: ['voltar'], to: 'reply' }],
      },
      {
        id: 'reply',
        name: 'Responder',
        type: 'message',
        text: 'Você escolheu {{servico}}.',
        next: 'end',
      },
      { id: 'end', name: 'Encaminhar', type: 'route', intent: 'human_handoff' },
    ],
  };
}

test('V2 capture canonicalizes an alias and interpolates the choice', () => {
  const graph = validate(prepare(flow()), []);
  const opening = begin(graph);
  const result = advance(graph, { ...opening, node_key: opening.node }, 'Voltar');
  assert.deepEqual(result.messages, ['Você escolheu Retorno.']);
  assert.equal(result.reason, 'human_requested');
});

test('publish rejects a variable used before capture, unreachable steps, ambiguous choices and loops without exit', () => {
  const beforeCapture = flow();
  beforeCapture.nodes[0].text = 'Confirma {{servico}}?';
  assert.throws(() => validate(prepare(beforeCapture), []), /antes desta etapa/);
  const unreachable = flow();
  unreachable.nodes[0].options[0].to = 'end';
  assert.throws(() => validate(prepare(unreachable), []), /Conecte todas/);
  const ambiguous = flow();
  ambiguous.nodes[0].options.push({ label: 'Voltar', aliases: [], to: 'end' });
  assert.throws(() => validate(prepare(ambiguous), []), /ambíguas/);
  const loop = flow();
  loop.nodes.pop();
  loop.nodes[1].next = 'ask';
  assert.throws(() => validate(prepare(loop), []), /no limite|dentro do limite/);
});

test('legacy flow keeps its retry response and selection semantics', () => {
  const graph = validate(prepare(defaults()), []);
  const opening = begin(graph);
  const state = { ...opening, node_key: opening.node };
  const result = advance(graph, state, 'sim');
  assert.deepEqual(Object.keys(result).sort(), ['attempts', 'node', 'steps', 'text']);
  assert.equal(advance(graph, state, 'marcar consulta').intent, 'first_appointment');
});

test('V3 requires explicit text fallback for unsupported native formats', () => {
  const draft = { ...flow(), schemaVersion: 3 };
  const [ask] = draft.nodes;
  for (const format of ['list', 'buttons']) {
    ask.format = format;
    ask.textFallback = false;
    assert.equal(prepare(draft, { draft: true }).nodes[0].format, format);
    assert.throws(() => prepare(draft), /Ative a alternativa textual/);
    ask.textFallback = true;
    const graph = validate(prepare(draft), []);
    assert.match(begin(graph).text, /1 · Retorno/);
  }
  draft.nodes.unshift({
    id: 'image',
    name: 'Imagem de entrada',
    type: 'image',
    attachmentId: '00000000-0000-4000-9000-000000000001',
    text: '',
    next: 'ask',
  });
  draft.start = 'image';
  assert.throws(() => prepare(draft), /mensagem alternativa/);
  draft.nodes[0].text = 'Bem-vindo à clínica.';
  assert.match(begin(validate(prepare(draft), [])).text, /Bem-vindo à clínica/);
});
