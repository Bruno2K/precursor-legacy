'use strict';
const path = require('node:path');
const { onlineOperatorIds } = require('../realtime/presence');
const { csrf } = require('../platform/security');
const { journeyAdmin } = require('../modules/messaging');
const status = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  VALIDATION: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  NO_COVERAGE: 422,
};

function mount(app, { auth, db, publicDirectory, io, workDelivery }) {
  const agendaLookup = require('../modules/agenda').journey;
  const base = '/api/inbox-journey';
  const endpoint =
    (operation, queueChanged = false) =>
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const actor = await auth.authenticate(req.headers);
        const result = await operation(actor, req);
        if (queueChanged && !result.replayed) await workDelivery.queue();
        if (req.path === base + '/queue/correct-team' && !result.replayed)
          await Promise.all([workDelivery.team(req.body.from), workDelivery.team(req.body.to)]);
        if (Buffer.isBuffer(result?.content)) {
          res.setHeader('Cache-Control', 'private, no-store');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.type(result.mime).send(result.content);
          return;
        }
        res.json(result);
      } catch (error) {
        const code = Object.hasOwn(status, error.code) ? error.code : 'INTERNAL';
        if (code === 'INTERNAL')
          console.error(
            JSON.stringify({ event: 'journey_request_failed', code: error.code || 'ERROR' }),
          );
        res.status(status[code] || 500).json({
          error: code,
          ...(error.nodeId && { nodeId: error.nodeId }),
          ...(Number.isInteger(error.currentRevision) && {
            currentRevision: error.currentRevision,
          }),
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
    base + '/agenda-catalog',
    endpoint((actor) => journeyAdmin.agendaCatalog(db, actor, agendaLookup)),
  );
  app.get(
    base + '/attachments/:id',
    endpoint((actor, req) => journeyAdmin.readAttachment(db, actor, req.params.id)),
  );
  app.get(
    base + '/metrics',
    endpoint((actor) => journeyAdmin.metrics(db, actor)),
  );
  app.get(
    base + '/indicators',
    endpoint((actor, req) => journeyAdmin.indicators(db, actor, req.query)),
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
  app.get(
    base + '/correction-destinations',
    endpoint((actor, req) => journeyAdmin.correctionDestinations(db, actor, req.query.team)),
  );
  app.get(
    base + '/correction-receipt',
    endpoint((actor, req) => journeyAdmin.correctionReceipt(db, actor, req.query)),
  );
  for (const [route, operation, queueChanged] of [
    ['draft', 'saveDraft'],
    ['draft/restore', 'restoreDraft'],
    ['attachments', 'uploadAttachment'],
    ['intents', 'createIntent'],
    ['sectors', 'saveSectors'],
    ['publish', 'publish'],
    ['preflight', 'preflight'],
    ['restore', 'restore'],
    ['pause', 'pause', true],
    ['simulate', 'simulate'],
    ['queue/correct', 'correct', true],
    ['queue/correct-team', 'correctTeam', true],
  ]) {
    app.post(
      base + '/' + route,
      csrf,
      endpoint(
        (actor, req) =>
          journeyAdmin[operation](db, actor, req.body ?? {}, {
            agendaLookup,
            online: () => onlineOperatorIds(io),
          }),
        queueChanged,
      ),
    );
  }
}
module.exports = { mount };
