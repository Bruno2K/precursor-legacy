'use strict';
const { csrf } = require('../platform/security');
const teams = require('../modules/teams');
const { policyRevision, atPolicyRevision } = require('../modules/access');

const status = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 400,
  CONFLICT: 409,
};

function mount(app, { auth, db, workDelivery }) {
  function endpoint(run) {
    return async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const actor = await auth.authenticate(req.headers);
        const revision = req.method === 'GET' ? await policyRevision(db) : null;
        const result = await run(actor, req);
        if (revision !== null) await atPolicyRevision(db, revision, () => res.json(result));
        else res.json(result);
      } catch (error) {
        const code = Object.hasOwn(status, error.code) ? error.code : 'INTERNAL';
        if (code === 'INTERNAL')
          console.error(
            JSON.stringify({ event: 'teams_request_failed', code: error.code || 'ERROR' }),
          );
        res.status(status[code] || 500).json({
          error: code,
          ...(error.impact && { impact: error.impact }),
          message:
            code === 'INTERNAL' ? 'Não foi possível concluir. Tente novamente.' : error.message,
        });
      }
    };
  }
  async function save(actor, input, id) {
    const { affectedUsers, ...result } = await teams.save(db, actor, input, id);
    await workDelivery.accessChanged(affectedUsers);
    return result;
  }

  const base = '/api/teams';
  app.get(
    base,
    endpoint((actor) => teams.overview(db, actor)),
  );
  app.get(
    base + '/destinations/:kind',
    endpoint((actor, req) => teams.destinations(db, actor, req.params.kind)),
  );
  app.post(
    base,
    csrf,
    endpoint((actor, req) => save(actor, req.body)),
  );
  app.put(
    base + '/:id',
    csrf,
    endpoint((actor, req) => save(actor, req.body, req.params.id)),
  );
  app.get(
    base + '/:id/retirement',
    endpoint((actor, req) => teams.retirementPreview(db, actor, req.params.id)),
  );
  app.post(
    base + '/:id/retirement',
    csrf,
    endpoint(async (actor, req) => {
      const { affectedUsers, destinationTeams, ...result } = await teams.retire(
        db,
        actor,
        req.params.id,
        req.body,
      );
      await Promise.all([
        workDelivery.accessChanged(affectedUsers),
        workDelivery.coverage(),
        ...destinationTeams.map((id) => workDelivery.team(id)),
      ]);
      return result;
    }),
  );
  app.post(
    base + '/journey-mappings',
    csrf,
    endpoint((actor, req) => teams.mapJourney(db, actor, req.body)),
  );
}

module.exports = { mount };
