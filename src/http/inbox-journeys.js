'use strict';
const path = require('node:path');
const { csrf } = require('../platform/security');
const { journeyAdmin } = require('../modules/messaging');
const status = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  VALIDATION: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
};

function mount(app, { auth, db, publicDirectory, workDelivery }) {
  const base = '/api/inbox-journey';
  const endpoint =
    (operation, queueChanged = false) =>
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const actor = await auth.authenticate(req.headers);
        const result = await operation(actor, req);
        if (queueChanged) await workDelivery.queue();
        res.json(result);
      } catch (error) {
        const code = Object.hasOwn(status, error.code) ? error.code : 'INTERNAL';
        if (code === 'INTERNAL')
          console.error(
            JSON.stringify({ event: 'journey_request_failed', code: error.code || 'ERROR' }),
          );
        res.status(status[code] || 500).json({
          error: code,
          message: code === 'INTERNAL' ? 'Não foi possível concluir a operação.' : error.message,
        });
      }
    };
  app.get('/jornada', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await auth.authenticate(req.headers);
      res.sendFile(path.join(publicDirectory, 'features/inbox-journey/index.html'));
    } catch {
      res.redirect('/');
    }
  });
  app.get(
    base,
    endpoint((actor) => journeyAdmin.overview(db, actor)),
  );
  app.get(
    base + '/metrics',
    endpoint((actor) => journeyAdmin.metrics(db, actor)),
  );
  app.get(
    base + '/queue',
    endpoint((actor) => journeyAdmin.queue(db, actor)),
  );
  app.get(
    base + '/assigned',
    endpoint((actor) => journeyAdmin.assigned(db, actor)),
  );
  app.post(
    base + '/assigned/:session/release',
    csrf,
    endpoint((actor, req) => journeyAdmin.releaseAssignment(db, actor, req.params.session)),
  );
  for (const [route, operation, queueChanged] of [
    ['draft', 'saveDraft'],
    ['sectors', 'saveSectors'],
    ['publish', 'publish'],
    ['restore', 'restore'],
    ['pause', 'pause', true],
    ['simulate', 'simulate'],
    ['queue/correct', 'correct', true],
  ]) {
    app.post(
      base + '/' + route,
      csrf,
      endpoint((actor, req) => journeyAdmin[operation](db, actor, req.body ?? {}), queueChanged),
    );
  }
}
module.exports = { mount };
