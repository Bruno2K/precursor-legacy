'use strict';
const { transaction, query } = require('../../platform/database');
const { fail, mobile, isSupervisor, text } = require('../../platform/security');
const { validate } = require('./validation');

const columns = [
  'full_name',
  'birth_date',
  'email',
  'additional_phone',
  'cpf',
  'postal_code',
  'street',
  'address_number',
  'address_complement',
  'neighborhood',
  'city',
  'state',
  'notes',
  'source',
  'relationship_status',
  'contact_preference',
];
const keys = [
  'fullName',
  'birthDate',
  'email',
  'additionalPhone',
  'cpf',
  'postalCode',
  'street',
  'addressNumber',
  'addressComplement',
  'neighborhood',
  'city',
  'state',
  'notes',
  'source',
  'relationshipStatus',
  'contactPreference',
];
function profilePayload(profile) {
  if (!profile) return null;
  return Object.fromEntries(
    keys.map((key, index) => {
      const value = profile[columns[index]];
      return [
        key,
        key === 'birthDate' && value
          ? typeof value === 'string'
            ? value.slice(0, 10)
            : new Date(value).toISOString().slice(0, 10)
          : (value ?? ''),
      ];
    }),
  );
}
function authorized(actor, active) {
  if (!active) throw fail('CONFLICT', 'Atendimento não está mais ativo.');
  if (!isSupervisor(actor) && active.fkto !== actor.id) throw fail('FORBIDDEN');
}
async function load(db, actor, phone) {
  const number = mobile(phone);
  const [active] = await query(
    db,
    'SELECT name,codigoDoador,fkto FROM tab_atendein WHERE mobile=?',
    [number],
  );
  authorized(actor, active);
  const [profile] = await query(
    db,
    'SELECT ' + columns.join(',') + ' FROM crm_customers WHERE mobile=?',
    [number],
  );
  return {
    nome: profile?.full_name || active.name || '',
    codigoDoador: active.codigoDoador || '',
    customer: profilePayload(profile),
  };
}
async function save(db, actor, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw fail('VALIDATION', 'Cadastro inválido.');
  const phone = mobile(input.mobile);
  const donor = text(input.codigoDoador ?? '', 50).trim();
  if (!donor) throw fail('VALIDATION', 'Informe o código do cliente.');
  return transaction(db, async (conn) => {
    const [active] = await query(
      conn,
      'SELECT sessionid,name,fkto FROM tab_atendein WHERE mobile=? FOR UPDATE',
      [phone],
    );
    authorized(actor, active);
    const [existing] = await query(
      conn,
      'SELECT ' + columns.join(',') + ' FROM crm_customers WHERE mobile=? FOR UPDATE',
      [phone],
    );
    const old = profilePayload(existing) || {};
    const values = { ...old, ...input, mobile: phone };
    values.fullName = input.fullName ?? input.name ?? old.fullName ?? active.name;
    const data = validate(values);
    await query(conn, 'UPDATE tab_atendein SET name=?,codigoDoador=? WHERE sessionid=?', [
      data.fullName,
      donor,
      active.sessionid,
    ]);
    const updates = columns.map((col) => col + '=VALUES(' + col + ')').join(',');
    await query(
      conn,
      'INSERT INTO crm_customers (mobile,' +
        columns.join(',') +
        ') VALUES (' +
        Array(columns.length + 1)
          .fill('?')
          .join(',') +
        ') ON DUPLICATE KEY UPDATE ' +
        updates,
      [data.mobile, ...keys.map((key) => data[key])],
    );
    return { mobile: data.mobile, name: data.fullName, codigoDoador: donor };
  });
}
module.exports = { load, save, columns, keys, profilePayload };
