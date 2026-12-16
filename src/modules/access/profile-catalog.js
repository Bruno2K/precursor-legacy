'use strict';
const { modelScope } = require('./decision');

const roles = [
  { id: 3, name: 'Atendente' },
  { id: 1, name: 'Gestor' },
];

const groups = [
  [
    'Meu trabalho',
    [
      ['work.queue', 'Consultar a fila'],
      ['work.claim', 'Assumir conversa', 'work.queue'],
      ['journey.correct', 'Corrigir destino da triagem', 'work.queue'],
      ['work.absence', 'Marcar a própria ausência'],
      ['work.previewHandoff', 'Consultar destinos do repasse'],
      ['work.handoff', 'Encaminhar conversa', 'work.previewHandoff'],
      ['work.handoffReceipt', 'Consultar o próprio recibo do repasse'],
    ],
  ],
  [
    'Equipes',
    [
      ['teams.read', 'Consultar equipes'],
      ['teams.write', 'Editar equipes', 'teams.read'],
      ['teams.mapJourney', 'Vincular equipes à Jornada', 'teams.read'],
      ['teams.previewRetirement', 'Consultar impacto de desativação', 'teams.read'],
      ['teams.retire', 'Desativar equipe', 'teams.previewRetirement'],
    ],
  ],
  [
    'Cobertura',
    [
      ['coverage.read', 'Consultar cobertura'],
      ['coverage.configure', 'Configurar contingência', 'coverage.read'],
      ['coverage.readHandoff', 'Consultar atendimento em espera', 'coverage.read'],
      ['coverage.recover', 'Recuperar atendimento em espera', 'coverage.read'],
    ],
  ],
];

function actions(role) {
  return groups.flatMap(([module, entries]) =>
    entries.flatMap(([id, label, requires]) => {
      const scope = modelScope(role, id);
      return scope ? [{ id, label, module, scope, ...(requires && { requires }) }] : [];
    }),
  );
}

const prerequisites = new Map(
  groups.flatMap(([, entries]) =>
    entries.flatMap(([id, , requires]) => (requires ? [[id, requires]] : [])),
  ),
);

module.exports = { actions, roles, prerequisite: (action) => prerequisites.get(action) };
