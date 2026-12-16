'use strict';
const { fail } = require('../../platform/errors');

const manager = [1];
const managerOrOperator = [1, 3];
const operator = [3];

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
  ['work.queue', operator],
  ['work.claim', operator],
  ['journey.correct', operator],
  ['work.absence', operator],
  ['work.previewHandoff', operator],
  ['work.handoff', operator],
  ['work.handoffReceipt', operator],
  ['work.dashboard', [1, 2]],
  ['profiles.drafts', manager],
  ...['edit', 'simulate', 'publish', 'restore', 'pause', 'metrics'].map((action) => [
    'journey.' + action,
    manager,
  ]),
]);

// Only actions with a resolved resource and complete scope may accept a model grant.
const modelScopes = new Map([
  ['teams.read', 'operation'],
  ['teams.write', 'operation'],
  ['teams.mapJourney', 'operation'],
  ['teams.previewRetirement', 'operation'],
  ['teams.retire', 'operation'],
  ['coverage.read', 'operation'],
  ['coverage.configure', 'operation'],
  ['coverage.recover', 'operation'],
  ['coverage.readHandoff', 'operation'],
  ['work.queue', 'team'],
  ['work.claim', 'team'],
  ['journey.correct', 'team'],
  ['work.absence', 'own'],
  ['work.previewHandoff', 'own'],
  ['work.handoff', 'own'],
  ['work.handoffReceipt', 'own'],
]);

function withinGrant(actor, action, model, resource) {
  if (
    !model?.operationId ||
    model.operationId !== actor.operationId ||
    resource?.operationId !== actor.operationId ||
    !Array.isArray(model.grants)
  )
    return false;
  const scope = modelScopes.get(action);
  const grant =
    scope && model.grants.find((entry) => entry?.action === action && entry.scope === scope);
  if (!grant) return false;
  if (scope === 'team') {
    return (
      !!resource.teamId &&
      resource.member === true &&
      resource.acceptsConversations === true &&
      Array.isArray(grant.teamIds) &&
      grant.teamIds.includes(resource.teamId)
    );
  }
  if (scope === 'own') return resource.ownerId === actor.id;
  return true;
}

function allowsAccess(actor, action, { model, resource } = {}) {
  return Boolean(
    actor?.id &&
    legacyRolesByAction.get(action)?.includes(Number(actor.perfil)) &&
    (model === undefined
      ? action !== 'journey.correct'
      : withinGrant(actor, action, model, resource)),
  );
}

function modelScope(role, action) {
  return legacyRolesByAction.get(action)?.includes(Number(role))
    ? modelScopes.get(action)
    : undefined;
}

// The session resolver supplies identities and domain services supply resolved resource facts.
// No HTTP body, filter, or socket payload can supply a model or an entitlement.
function requireAccess(actor, action, { message, model, resource } = {}) {
  if (!allowsAccess(actor, action, { model, resource })) throw fail('FORBIDDEN', message);
}

function requireLegacyAccess(actor, action, message) {
  return requireAccess(actor, action, { message });
}

module.exports = { allowsAccess, modelScope, requireAccess, requireLegacyAccess };
