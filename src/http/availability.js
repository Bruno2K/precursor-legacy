'use strict';
const { csrf, isSupervisor, fail } = require('../platform/security');
const availability = require('../modules/messaging').availability;
function mount(app, { auth, db }) {
  const authorized = async (req, res, next) => {
    try {
      if (!isSupervisor(await auth.authenticate(req.headers))) throw fail('FORBIDDEN');
      next();
    } catch (e) {
      res.status(e.code === 'FORBIDDEN' ? 403 : 401).json({ error: e.code || 'UNAUTHENTICATED' });
    }
  };
  const error = (res, e) => {
    if (!['VALIDATION', 'CONFLICT'].includes(e.code))
      console.error(JSON.stringify({ event: 'availability_error', code: e.code || 'INTERNAL' }));
    res.status(e.code === 'VALIDATION' ? 400 : e.code === 'CONFLICT' ? 409 : 500).json({
      error: e.code || 'INTERNAL',
      message: ['VALIDATION', 'CONFLICT'].includes(e.code)
        ? e.message
        : 'Não foi possível acessar a configuração.',
    });
  };
  app.get('/api/operation-availability', authorized, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(await availability.read(db, { legacy: true }));
    } catch (e) {
      error(res, e);
    }
  });
  app.put('/api/operation-availability', csrf, authorized, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(await availability.save(db, req.body?.settings, req.body?.revision));
    } catch (e) {
      error(res, e);
    }
  });
}
module.exports = { mount };
