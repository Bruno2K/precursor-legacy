'use strict';
const agenda = require('../modules/agenda');
const { csrf } = require('../platform/security');

const status = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  VALIDATION: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
};

function mount(app, { auth, db }) {
  const handle = (execute) => async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const actor = await auth.authenticate(req.headers);
      res.json(await execute(actor, req));
    } catch (error) {
      const code = Object.hasOwn(status, error.code) ? error.code : 'INTERNAL';
      if (code === 'INTERNAL') console.error(JSON.stringify({ event: 'agenda_error', code }));
      res.status(status[code] || 500).json({
        error: code,
        message: code === 'INTERNAL' ? 'Não foi possível acessar a agenda.' : error.message,
      });
    }
  };
  const path = '/api/agenda';
  const professional = path + '/professionals/:professionalId';
  app.post(
    path + '/bookings',
    csrf,
    handle((actor, req) => agenda.createBooking(db, actor, req.body)),
  );
  app.get(
    path,
    handle((actor) => agenda.catalog(db, actor)),
  );
  app.put(
    path + '/time-zone',
    csrf,
    handle((actor, req) => agenda.configureZone(db, actor, req.body)),
  );
  app.post(
    path + '/professionals',
    csrf,
    handle((actor, req) => agenda.createProfessional(db, actor, req.body)),
  );
  app.put(
    professional,
    csrf,
    handle((actor, req) =>
      agenda.renameProfessional(db, actor, req.params.professionalId, req.body),
    ),
  );
  app.get(
    professional + '/configuration',
    handle((actor, req) => agenda.configuration(db, actor, req.params.professionalId)),
  );
  app.get(
    professional + '/day',
    handle((actor, req) => agenda.day(db, actor, req.params.professionalId, req.query)),
  );
  app.post(
    professional + '/services',
    csrf,
    handle((actor, req) =>
      agenda.saveService(db, actor, req.params.professionalId, null, req.body),
    ),
  );
  app.put(
    professional + '/services/:serviceId',
    csrf,
    handle((actor, req) =>
      agenda.saveService(db, actor, req.params.professionalId, req.params.serviceId, req.body),
    ),
  );
  app.put(
    professional + '/hours',
    csrf,
    handle((actor, req) => agenda.replaceHours(db, actor, req.params.professionalId, req.body)),
  );
  app.post(
    professional + '/blocks',
    csrf,
    handle((actor, req) => agenda.createBlock(db, actor, req.params.professionalId, req.body)),
  );
  app.post(
    professional + '/blocks/:blockId/release',
    csrf,
    handle((actor, req) =>
      agenda.releaseBlock(db, actor, req.params.professionalId, req.params.blockId, req.body),
    ),
  );
}

module.exports = { mount };
