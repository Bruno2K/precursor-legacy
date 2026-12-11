'use strict';
const { csrf } = require('../platform/security');
const requests = require('../modules/attendance-requests');
const patients = require('../modules/patients');

const status = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  VALIDATION: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
};

function mount(app, { auth, db }) {
  const endpoint = (execute) => async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const actor = await auth.authenticate(req.headers);
      const result = await execute(actor, req);
      res.json(result === undefined ? { ok: true } : result);
    } catch (error) {
      const code = Object.hasOwn(status, error.code) ? error.code : 'INTERNAL';
      if (code === 'INTERNAL')
        console.error(JSON.stringify({ event: 'attendance_request_error', code: 'INTERNAL' }));
      res.status(status[code] || 500).json({
        error: code,
        message: code === 'INTERNAL' ? 'Não foi possível concluir a operação.' : error.message,
      });
    }
  };

  const session = '/api/conversations/:sessionId';
  const queue = session + '/requests';
  app.get(
    '/api/attendance-requests/review',
    endpoint((actor, req) => requests.reviewQueue(db, actor, req.query.after)),
  );
  app.get(
    '/api/attendance-requests/pending-closed',
    endpoint((actor, req) => requests.pendingClosed(db, actor, req.query.after)),
  );
  app.get(
    queue,
    endpoint((actor, req) => requests.list(db, actor, req.params.sessionId, req.query.after)),
  );
  app.post(
    queue,
    csrf,
    endpoint((actor, req) => requests.create(db, actor, req.params.sessionId, req.body)),
  );
  app.get(
    queue + '/:requestId',
    endpoint((actor, req) => requests.get(db, actor, req.params.sessionId, req.params.requestId)),
  );
  app.patch(
    queue + '/:requestId',
    csrf,
    endpoint((actor, req) =>
      requests.update(db, actor, req.params.sessionId, req.params.requestId, req.body),
    ),
  );

  const contexts = session + '/patient-contexts';
  app.get(
    contexts,
    endpoint((actor, req) =>
      patients.listContexts(db, actor, { ...req.params, after: req.query.after }),
    ),
  );
  app.get(
    contexts + '/:contextId',
    endpoint((actor, req) => patients.readContext(db, actor, req.params)),
  );
  app.post(
    contexts,
    csrf,
    endpoint((actor, req) =>
      patients.resolveContext(db, actor, { ...req.body, sessionId: req.params.sessionId }),
    ),
  );
  app.post(
    contexts + '/:contextId/contact-correction',
    csrf,
    endpoint((actor, req) => patients.correctContact(db, actor, { ...req.body, ...req.params })),
  );
  app.post(
    contexts + '/:contextId/retirement',
    csrf,
    endpoint((actor, req) => patients.retireContext(db, actor, { ...req.body, ...req.params })),
  );
}

module.exports = { mount };
