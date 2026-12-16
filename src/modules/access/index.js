'use strict';
const { fail } = require('../../platform/errors');

const manager = [1];
const managerOrOperator = [1, 3];

const legacyRolesByAction = new Map([
  ['teams.read', manager],
  ['teams.write', manager],
  ['teams.mapJourney', manager],
  ['teams.previewRetirement', manager],
  ['teams.retire', manager],
  ['teams.listDestinations', managerOrOperator],
  ['coverage.read', manager],
  ['coverage.configure', manager],
  ['coverage.recover', manager],
  ['coverage.readHandoff', manager],
]);

function requireLegacyAccess(actor, action, message) {
  if (!actor?.id || !legacyRolesByAction.get(action)?.includes(Number(actor.perfil)))
    throw fail('FORBIDDEN', message);
}

module.exports = { requireLegacyAccess };
