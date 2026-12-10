'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validate } = require('../src/modules/customers/validation');

const base = { mobile: '5511999999999', fullName: 'Cliente Exemplo' };

test('customer profile normalizes optional fields and keeps age derived from birth date', () => {
  const result = validate({
    ...base,
    birthDate: '1990-05-12',
    email: ' pessoa@example.com ',
    additionalPhone: '5511888888888',
    postalCode: '01311000',
    state: 'sp',
    relationshipStatus: 'prospect',
    contactPreference: 'email',
  });
  assert.equal(result.mobile, base.mobile);
  assert.equal(result.email, 'pessoa@example.com');
  assert.equal(result.state, 'SP');
  assert.equal(result.birthDate, '1990-05-12');
  assert.equal(result.relationshipStatus, 'prospect');
  assert.equal(result.contactPreference, 'email');
  assert.equal(Object.hasOwn(result, 'age'), false);
});

test('customer profile rejects malformed or future dates, contact details and unsafe shapes', () => {
  for (const input of [
    { ...base, birthDate: '2023-02-30' },
    { ...base, birthDate: '2999-01-01' },
    { ...base, email: 'invalid' },
    { ...base, additionalPhone: 'not-a-phone' },
    { ...base, postalCode: '123' },
    { ...base, cpf: 'not-cpf' },
    { ...base, relationshipStatus: 'unknown' },
    { ...base, contactPreference: 'all' },
    { ...base, notes: 'a'.repeat(2001) },
    { ...base, fullName: '' },
  ])
    assert.throws(() => validate(input), { code: 'VALIDATION' });
});

test('customer identity is the primary phone, not an extra phone or name', () => {
  const a = validate({ ...base, additionalPhone: '5511777777777' });
  const b = validate({ ...base, fullName: 'Outro Nome' });
  assert.equal(a.mobile, b.mobile);
  assert.notEqual(a.mobile, a.additionalPhone);
});
