'use strict';
const { csrf } = require('../platform/security');
const path = require('node:path');
const { professional } = require('../modules/agenda');
function mount(app, { auth, db, publicDirectory }) {
  const pages = [
    '/profissional/meu-dia',
    '/profissional/atendimentos',
    '/profissional/compromisso',
  ];
  app.get(pages, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await auth.authenticateProfessional(req.headers);
    } catch {
      return res.redirect('/profissional/');
    }
    res.sendFile(path.resolve(publicDirectory, '../views/professional.html'));
  });
  app.get(
    /^\/(atendente|supervisor)\/(?!index\.html$).+\.html$|^\/jornada\/?$|^\/features\/inbox-journey\/(?:index\.html)?$/i,
    async (req, res, next) => {
      if (!req.headers.cookie) return next();
      try {
        await auth.authenticateProfessional(req.headers);
      } catch (error) {
        if (error.code === 'UNAUTHENTICATED') return next();
        return next(error);
      }
      res.setHeader('Cache-Control', 'no-store');
      res.redirect('/profissional/meu-dia');
    },
  );
  function handle(run) {
    return async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        res.json(await run(req));
      } catch (error) {
        const codes = {
          UNAUTHENTICATED: 401,
          FORBIDDEN: 403,
          NOT_FOUND: 404,
          VALIDATION: 400,
          CONFLICT: 409,
        };
        const known = Object.hasOwn(codes, error.code);
        res
          .status(known ? codes[error.code] : 500)
          .json({ error: known ? error.code : 'INTERNAL' });
      }
    };
  }
  app.delete(
    '/api/team/professionals/:professionalId/accounts/:userId',
    csrf,
    handle(async (req) =>
      professional.revoke(
        db,
        await auth.authenticate(req.headers),
        req.params.professionalId,
        req.params.userId,
      ),
    ),
  );
  app.get(
    '/api/team/professionals',
    handle(async (req) => professional.directory(db, await auth.authenticate(req.headers))),
  );
  app.get(
    ['/api/professional/bookings', '/api/professional/bookings/:id'],
    handle(async (req) =>
      professional.bookings(
        db,
        await auth.authenticateProfessional(req.headers),
        req.query,
        req.params.id,
      ),
    ),
  );
}
module.exports = { mount };
