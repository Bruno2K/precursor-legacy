'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mount } = require('../src/http/customers');

test('customer directory exposes read and write routes only behind supervisor authorization', async () => {
  const routes = {};
  const app = {
    get(path, ...handlers) {
      routes['GET ' + path] = handlers;
    },
    post(path, ...handlers) {
      routes['POST ' + path] = handlers;
    },
    put(path, ...handlers) {
      routes['PUT ' + path] = handlers;
    },
  };
  mount(app, { auth: { authenticate: async () => ({ id: 'agent', perfil: 3 }) }, db: {} });
  for (const route of [
    'GET /api/customers',
    'GET /api/customers/:mobile',
    'POST /api/customers',
    'PUT /api/customers/:mobile',
  ]) {
    assert.ok(routes[route], route);
    const guard = routes[route].find((handler) => handler.constructor.name === 'AsyncFunction');
    let status;
    const res = {
      status(value) {
        status = value;
        return this;
      },
      json() {},
    };
    await guard({ headers: {} }, res, () => assert.fail('Should not authorize operators'));
    assert.equal(status, 403);
  }
});
