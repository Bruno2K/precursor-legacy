'use strict';
const { csrf } = require('../platform/security');
const { teamWork } = require('../modules/messaging');
const { onlineOperatorIds } = require('../realtime/presence');

const statuses = { UNAUTHENTICATED: 401, FORBIDDEN: 403, VALIDATION: 400, CONFLICT: 409 };

function mount(app, { auth, db, io, workDelivery }) {
  const root = '/api/team-work';
  const online = () => onlineOperatorIds(io);
  function endpoint(run) {
    return async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const actor = await auth.authenticate(req.headers);
        const result = await run(actor, req);
        await auth.authenticate(req.headers);
        res.json(result);
      } catch (error) {
        const code = Object.hasOwn(statuses, error.code) ? error.code : 'INTERNAL';
        if (code === 'INTERNAL')
          console.error(JSON.stringify({ event: 'team_work_failed', code: error.code || 'ERROR' }));
        res.status(statuses[code] || 500).json({
          error: code,
          ...(error.alternative && { alternative: error.alternative }),
          message:
            code === 'INTERNAL'
              ? 'Não foi possível confirmar o estado da operação.'
              : error.message,
        });
      }
    };
  }
  function invalidate(users) {
    return Promise.all(
      [...new Set(users)].map((id) => workDelivery.user(id, ['team-work-changed'])),
    );
  }
  app.get(
    root,
    endpoint((actor, req) => teamWork.queue(db, actor, req.query.team)),
  );
  app.post(
    root + '/absence',
    csrf,
    endpoint(async (actor, req) => {
      const result = await teamWork.setAbsence(db, actor, req.body?.absent);
      await invalidate([actor.id]);
      return result;
    }),
  );
  app.get(
    root + '/coverage',
    endpoint((actor) => teamWork.coverageControl.overview(db, actor, online)),
  );
  app.post(
    root + '/coverage',
    csrf,
    endpoint((actor, req) => teamWork.coverageControl.save(db, actor, req.body)),
  );
  app.get(
    root + '/coverage/handoff/:session',
    endpoint((actor, req) => teamWork.coverageControl.details(db, actor, req.params.session)),
  );
  app.post(
    root + '/coverage/recover',
    csrf,
    endpoint(async (actor, req) => {
      const result = await teamWork.coverageControl.recover(db, actor, req.body, online);
      await workDelivery.queue('team-intake-changed');
      return result;
    }),
  );
  app.post(
    root + '/claim',
    csrf,
    endpoint(async (actor, req) => {
      const { notify, ...result } = await teamWork.claimEntry(db, actor, req.body);
      if (req.body.teamId) await invalidate(notify);
      else await workDelivery.queue('team-intake-changed');
      return result;
    }),
  );
  app.get(
    root + '/handoffs/:operation',
    endpoint((actor, req) => teamWork.handoffStatus(db, actor, req.params.operation)),
  );
  app.get(
    root + '/:session/destinations',
    endpoint((actor, req) => teamWork.preview(db, actor, req.params.session, online)),
  );
  app.post(
    root + '/:session/handoff',
    csrf,
    endpoint(async (actor, req) => {
      const { mobile, notify, ...result } = await teamWork.handoff(
        db,
        actor,
        req.params.session,
        req.body,
        online,
      );
      if (!result.replayed) {
        await workDelivery.user(actor.id, [
          'bi-transferRemove',
          { mobile, sessionid: req.params.session },
        ]);
        await invalidate(notify);
      }
      return result;
    }),
  );
}

module.exports = { mount };
