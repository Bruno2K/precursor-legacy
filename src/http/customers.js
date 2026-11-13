'use strict';
const { csrf, isSupervisor, fail } = require('../platform/security');
const customers = require('../modules/customers');

function mount(app, { auth, db }) {
  const authorize = async (req, res, next) => {
    try {
      const actor = await auth.authenticate(req.headers);
      if (!isSupervisor(actor)) throw fail('FORBIDDEN');
      req.customerActor = actor;
      next();
    } catch (error) {
      res.status(error.code === 'FORBIDDEN' ? 403 : 401).json({
        error: error.code === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAUTHENTICATED',
      });
    }
  };
  const handle = (res, error) => {
    const status = error.code === 'VALIDATION' ? 400 : error.code === 'CONFLICT' ? 409 : 500;
    if (status === 500) {
      console.error(JSON.stringify({ event: 'customers_error', code: error.code || 'INTERNAL' }));
    }
    res.status(status).json({
      error: status === 500 ? 'INTERNAL' : error.code,
      message: status === 500 ? 'Não foi possível concluir a operação.' : error.message,
    });
  };
  app.get('/api/customers', authorize, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(await customers.list(db, req.query));
    } catch (error) {
      handle(res, error);
    }
  });
  app.get('/api/customers/:mobile', authorize, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(await customers.get(db, req.params.mobile));
    } catch (error) {
      handle(res, error);
    }
  });
  app.post('/api/customers', csrf, authorize, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.status(201).json(await customers.create(db, req.customerActor, req.body));
    } catch (error) {
      handle(res, error);
    }
  });
  app.put('/api/customers/:mobile', csrf, authorize, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(await customers.update(db, req.customerActor, req.params.mobile, req.body));
    } catch (error) {
      handle(res, error);
    }
  });
}
module.exports = { mount };
