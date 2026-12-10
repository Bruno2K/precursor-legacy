'use strict';
const { query, transaction } = require('../../platform/database');
const { fail, mobile } = require('../../platform/security');
const { validate } = require('./validation');
const { columns, keys, profilePayload } = require('./service');

async function list(db, options = {}) {
  const search = String(options.search || '').trim();
  if (search.length > 100) throw fail('VALIDATION', 'Busca muito longa.');
  const page = Number(options.page || 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 2000)
    throw fail('VALIDATION', 'Página inválida.');
  const term = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
  const where = search
    ? " WHERE full_name LIKE ? ESCAPE '\\\\' OR mobile LIKE ? ESCAPE '\\\\'"
    : '';
  const filter = search ? [term, term] : [];
  const rows = await query(
    db,
    'SELECT mobile,full_name,email,relationship_status,updated_at FROM crm_customers' +
      where +
      ' ORDER BY updated_at DESC, mobile LIMIT ? OFFSET ?',
    [...filter, 26, page * 25],
  );
  return {
    customers: rows.slice(0, 25).map((row) => ({
      mobile: row.mobile,
      fullName: row.full_name,
      email: row.email || '',
      relationshipStatus: row.relationship_status,
      updatedAt: row.updated_at,
    })),
    page,
    hasMore: rows.length > 25,
  };
}
async function get(db, phone) {
  const number = mobile(phone);
  const [row] = await query(db, 'SELECT * FROM crm_customers WHERE mobile=?', [number]);
  if (!row) throw fail('CONFLICT', 'Cliente não encontrado.');
  return { mobile: number, ...profilePayload(row) };
}
async function create(db, actor, input) {
  const customer = validate(input);
  return transaction(db, async (conn) => {
    try {
      await query(
        conn,
        'INSERT INTO crm_customers (mobile,' +
          columns.join(',') +
          ') VALUES (' +
          Array(columns.length + 1)
            .fill('?')
            .join(',') +
          ')',
        [customer.mobile, ...keys.map((key) => customer[key])],
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw fail('CONFLICT', 'Telefone já cadastrado.');
      throw error;
    }
    await query(conn, 'UPDATE tab_atendein SET name=? WHERE mobile=?', [
      customer.fullName,
      customer.mobile,
    ]);
    await query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
      actor.id,
      'customer.created',
      customer.mobile,
    ]);
    return { mobile: customer.mobile };
  });
}
async function update(db, actor, phone, input) {
  const number = mobile(phone);
  const customer = validate({ ...input, mobile: number });
  if (input.mobile && mobile(input.mobile) !== number)
    throw fail('VALIDATION', 'O telefone principal não pode ser alterado.');
  return transaction(db, async (conn) => {
    const [existing] = await query(
      conn,
      'SELECT mobile FROM crm_customers WHERE mobile=? FOR UPDATE',
      [number],
    );
    if (!existing) throw fail('CONFLICT', 'Cliente não encontrado.');
    await query(
      conn,
      'UPDATE crm_customers SET ' + columns.map((col) => col + '=?').join(',') + ' WHERE mobile=?',
      [...keys.map((key) => customer[key]), number],
    );
    await query(conn, 'UPDATE tab_atendein SET name=? WHERE mobile=?', [customer.fullName, number]);
    await query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
      actor.id,
      'customer.updated',
      number,
    ]);
    return { mobile: number };
  });
}
module.exports = { list, get, create, update };
