'use strict';
const { fail, mobile } = require('../../platform/security');

const fields = {
  fullName: 100,
  email: 254,
  additionalPhone: 15,
  cpf: 11,
  postalCode: 8,
  street: 160,
  addressNumber: 20,
  addressComplement: 120,
  neighborhood: 100,
  city: 100,
  state: 2,
  notes: 2000,
  source: 80,
};
function optional(value, max) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > max) throw fail('VALIDATION', 'Campo inválido.');
  return value.trim() || null;
}
function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw fail('VALIDATION', 'Cadastro inválido.');
  const phone = mobile(input.mobile);
  const data = Object.fromEntries(
    Object.entries(fields).map(([key, max]) => [key, optional(input[key], max)]),
  );
  if (!data.fullName) throw fail('VALIDATION', 'Informe o nome completo.');
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))
    throw fail('VALIDATION', 'E-mail inválido.');
  if (data.additionalPhone) data.additionalPhone = mobile(data.additionalPhone);
  if (data.cpf && !/^\d{11}$/.test(data.cpf))
    throw fail('VALIDATION', 'CPF deve conter 11 dígitos.');
  if (data.postalCode && !/^\d{8}$/.test(data.postalCode))
    throw fail('VALIDATION', 'CEP deve conter 8 dígitos.');
  if (data.state && !/^[A-Z]{2}$/.test(data.state.toUpperCase()))
    throw fail('VALIDATION', 'UF inválida.');
  if (data.state) data.state = data.state.toUpperCase();
  const birthDate = optional(input.birthDate, 10);
  if (birthDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate))
      throw fail('VALIDATION', 'Data de nascimento inválida.');
    const d = new Date(birthDate + 'T00:00:00Z');
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== birthDate)
      throw fail('VALIDATION', 'Data de nascimento inválida.');
    if (birthDate > new Date().toISOString().slice(0, 10))
      throw fail('VALIDATION', 'Data de nascimento não pode ser futura.');
  }
  const relationshipStatus = optional(input.relationshipStatus, 20) || 'active';
  const contactPreference = optional(input.contactPreference, 20) || 'whatsapp';
  if (!['active', 'inactive', 'prospect'].includes(relationshipStatus))
    throw fail('VALIDATION', 'Status inválido.');
  if (!['whatsapp', 'phone', 'email', 'none'].includes(contactPreference))
    throw fail('VALIDATION', 'Preferência de contato inválida.');
  return { mobile: phone, ...data, birthDate, relationshipStatus, contactPreference };
}
module.exports = { validate };
