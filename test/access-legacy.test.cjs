'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { requireLegacyAccess } = require('../src/modules/access');

const managerActions = [
  'teams.read',
  'teams.write',
  'teams.mapJourney',
  'teams.previewRetirement',
  'teams.retire',
  'coverage.read',
  'coverage.configure',
  'coverage.recover',
  'coverage.readHandoff',
];

test('management actions preserve the legacy manager boundary', () => {
  for (const action of managerActions) {
    requireLegacyAccess({ id: 'manager', perfil: '1' }, action);
    for (const perfil of [2, 3, 4])
      assert.throws(() => requireLegacyAccess({ id: 'user', perfil }, action), {
        code: 'FORBIDDEN',
      });
  }
});

test('destination listing preserves operator access and denies unknown actions', () => {
  for (const perfil of [1, 3]) {
    requireLegacyAccess({ id: 'user', perfil }, 'teams.listDestinations');
  }
  for (const perfil of [2, 4])
    assert.throws(() => requireLegacyAccess({ id: 'user', perfil }, 'teams.listDestinations'), {
      code: 'FORBIDDEN',
    });
  assert.throws(() => requireLegacyAccess({ perfil: 1 }, 'teams.listDestinations'), {
    code: 'FORBIDDEN',
  });
  assert.throws(() => requireLegacyAccess({ id: 'manager', perfil: 1 }, 'unknown'), {
    code: 'FORBIDDEN',
  });
});
