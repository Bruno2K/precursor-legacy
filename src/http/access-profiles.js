'use strict';
const { csrf } = require('../platform/security');
const { profiles: drafts, publication, requireLegacyAccess } = require('../modules/access');

const statuses = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 422,
  CONFLICT: 409,
};

function mount(app, { auth, db, workDelivery }) {
  const root = '/api/access-profiles';
  async function assureCurrentManager(req) {
    requireLegacyAccess(await auth.authenticate(req.headers), 'profiles.drafts');
  }

  function endpoint(run, success = 200) {
    return async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const actor = await auth.authenticate(req.headers);
        let result;
        try {
          result = await run(actor, req);
        } catch (error) {
          if (error.current || error.issue) await assureCurrentManager(req);
          throw error;
        }
        await assureCurrentManager(req);
        res.status(success).json(result);
      } catch (error) {
        const status = Object.hasOwn(statuses, error.code) ? statuses[error.code] : 500;
        if (status === 500)
          console.error(
            JSON.stringify({ event: 'access_profile_draft_failed', code: error.code || 'ERROR' }),
          );
        res.status(status).json({
          error: status === 500 ? 'INTERNAL' : error.code,
          message:
            status === 500
              ? 'Não foi possível confirmar a operação. Tente novamente.'
              : error.message,
          ...(error.current && { current: error.current }),
          ...(error.issue && { issue: error.issue }),
        });
      }
    };
  }
  app.get(
    root + '/changes',
    endpoint((actor) => publication.overview(db, actor)),
  );
  app.post(
    root + '/changes/preview',
    csrf,
    endpoint((actor, req) => publication.preview(db, actor, req.body)),
  );
  app.post(
    root + '/changes/confirm',
    csrf,
    endpoint(async (actor, req) => {
      const result = await publication.confirm(db, actor, req.body);
      if (result.accounts.length)
        await workDelivery.policyChanged(result.accounts, result.revision);
      return result;
    }),
  );
  app.get(
    root + '/changes/:id',
    endpoint((actor, req) => publication.outcome(db, actor, req.params.id)),
  );
  app.get(
    root,
    endpoint((actor) => drafts.overview(db, actor)),
  );
  app.post(
    root,
    csrf,
    endpoint((actor, req) => drafts.create(db, actor, req.body), 201),
  );
  app.post(
    root + '/preview',
    csrf,
    endpoint((actor, req) => drafts.preview(db, actor, req.body)),
  );
  app.post(
    root + '/:source/duplicate',
    csrf,
    endpoint((actor, req) => drafts.create(db, actor, req.body, req.params.source), 201),
  );
  app.put(
    root + '/:id',
    csrf,
    endpoint((actor, req) => drafts.save(db, actor, req.params.id, req.body)),
  );
  app.post(
    root + '/:id/preview',
    csrf,
    endpoint((actor, req) => drafts.preview(db, actor, req.body, req.params.id)),
  );
}

module.exports = { mount };
