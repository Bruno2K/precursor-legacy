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
  const indicators = path + '/indicators';
  app.get(
    indicators,
    handle((actor, req) => agenda.indicators.read(db, actor, req.query)),
  );
  app.get(
    indicators + '/:kind',
    handle((actor, req) => agenda.indicators.read(db, actor, req.query, req.params.kind)),
  );
  app.get(
    indicators + '/:kind/:rowId',
    handle((actor, req) =>
      agenda.indicators.read(db, actor, req.query, req.params.kind, req.params.rowId),
    ),
  );
  const recovery = path + '/recovery';
  const { waitlist, tasks, views } = agenda.recovery;
  app.get(
    recovery,
    handle((actor, req) => views.worklist(db, actor, req.query)),
  );
  app.get(
    recovery + '/profiles/:contextId',
    handle((actor, req) => views.profile(db, actor, req.params.contextId, req.query)),
  );
  app.post(
    recovery + '/waitlist',
    csrf,
    handle((actor, req) => waitlist.enroll(db, actor, req.body)),
  );
  app.post(
    recovery + '/waitlist/:entryId/withdraw',
    csrf,
    handle((actor, req) => waitlist.withdraw(db, actor, req.params.entryId)),
  );
  app.get(
    recovery + '/released/:bookingId/candidates',
    handle((actor, req) => waitlist.candidates(db, actor, req.params.bookingId)),
  );
  app.post(
    recovery + '/released/:bookingId/offers',
    csrf,
    handle((actor, req) => waitlist.createOffer(db, actor, req.params.bookingId, req.body)),
  );
  app.post(
    recovery + '/offers/:offerId/response',
    csrf,
    handle((actor, req) => waitlist.respond(db, actor, req.params.offerId, req.body)),
  );
  app.post(
    recovery + '/tasks',
    csrf,
    handle((actor, req) => tasks.schedule(db, actor, req.body)),
  );
  app.post(
    recovery + '/tasks/:taskId',
    csrf,
    handle((actor, req) => tasks.handle(db, actor, req.params.taskId, req.body)),
  );
  const professional = path + '/professionals/:professionalId';
  app.get(
    path + '/pilot',
    handle((actor) => agenda.pilot.overview(db, actor)),
  );
  app.post(
    path + '/pilot/exceptions/:kind/:itemId',
    csrf,
    handle((actor, req) =>
      agenda.pilot.handleException(db, actor, req.params.kind, req.params.itemId, req.body),
    ),
  );
  app.put(
    path + '/pilot/policy',
    csrf,
    handle((actor, req) => agenda.pilot.configure(db, actor, req.body)),
  );
  app.put(
    path + '/pilot/permission',
    csrf,
    handle((actor, req) => agenda.reminders.policy.setPermission(db, actor, req.body)),
  );
  app.post(
    path + '/pilot/opposition',
    csrf,
    handle((actor, req) => agenda.reminders.policy.recordOpposition(db, actor, req.body)),
  );
  app.post(
    path + '/bookings',
    csrf,
    handle((actor, req) => agenda.createBooking(db, actor, req.body)),
  );
  const booking = path + '/bookings/:bookingId';
  app.post(
    booking + '/reminder',
    csrf,
    handle((actor, req) =>
      agenda.reminders.prepareForStaff(db, actor, req.params.bookingId, req.body),
    ),
  );
  app.get(
    booking,
    handle((actor, req) => agenda.readBooking(db, actor, req.params.bookingId)),
  );
  app.get(
    booking + '/rescheduling-offers',
    handle((actor, req) => agenda.reschedulingOffers(db, actor, req.params.bookingId, req.query)),
  );
  app.post(
    booking + '/reschedule',
    csrf,
    handle((actor, req) => agenda.reschedule(db, actor, req.params.bookingId, req.body)),
  );
  app.post(
    booking + '/cancel',
    csrf,
    handle((actor, req) => agenda.cancel(db, actor, req.params.bookingId, req.body)),
  );
  app.post(
    booking + '/confirm',
    csrf,
    handle((actor, req) => agenda.confirmManually(db, actor, req.params.bookingId, req.body)),
  );
  app.post(
    booking + '/attendance',
    csrf,
    handle((actor, req) => agenda.recordAttendance(db, actor, req.params.bookingId, req.body)),
  );
  app.get(
    path,
    handle((actor) => agenda.catalog(db, actor)),
  );
  app.get(
    path + '/time-zone',
    handle((actor) => agenda.zoneConfiguration(db, actor)),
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
