'use strict';
const { csrf, fail } = require('../platform/security');
const path = require('node:path');
const agenda = require('../modules/agenda');
const { teamWork } = require('../modules/messaging');
const { policyRevision } = require('../modules/access');
const { lockLiveSessions } = require('../modules/identity');
const { transaction } = require('../platform/database');
const { professional } = agenda;
async function authenticateManager(auth, req) {
  const actor = await auth.authenticate(req.headers);
  if (Number(actor.perfil) !== 1) throw fail('FORBIDDEN');
  return actor;
}
function mountPages(app, { auth, publicDirectory }) {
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
  for (const [page, authenticate] of [
    ['/profissional/meu-perfil', (req) => auth.authenticateProfessional(req.headers)],
    ['/supervisor/perfil-profissional', (req) => authenticateManager(auth, req)],
  ])
    app.get(page, async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        await authenticate(req);
      } catch (error) {
        return res.redirect(
          error.code === 'FORBIDDEN'
            ? '/supervisor/agentes.html'
            : page.startsWith('/profissional/')
              ? '/profissional/'
              : '/supervisor/',
        );
      }
      res.sendFile(path.resolve(publicDirectory, '../views/professional-profile.html'));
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
}
function mount(app, { auth, db, workDelivery }) {
  const manager = (req) => authenticateManager(auth, req);
  function handle(run) {
    return async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const result = await run(req, (payload) => res.json(payload));
        if (!res.headersSent) res.json(result);
      } catch (error) {
        if (res.headersSent) return;
        const codes = {
          UNAUTHENTICATED: 401,
          FORBIDDEN: 403,
          NOT_FOUND: 404,
          VALIDATION: 400,
          CONFLICT: 409,
        };
        const known = Object.hasOwn(codes, error.code);
        res.status(known ? codes[error.code] : 500).json({
          error: known ? error.code : 'INTERNAL',
          message: known ? error.message : 'Não foi possível consultar ou salvar o perfil.',
        });
      }
    };
  }
  app.get(
    '/api/professional/supervision',
    handle(async (req, send) => {
      const actor = await auth.authenticateProfessional(req.headers);
      if (Object.keys(req.query).some((key) => key !== 'team')) throw fail('VALIDATION');
      await transaction(db, async (conn) => {
        await policyRevision(conn, true);
        const [live] = await lockLiveSessions(conn, [actor.token_hash]);
        if (live?.id !== actor.id || Number(live.perfil) !== 4) throw fail('UNAUTHENTICATED');
        // A live professional link is checked by authenticateProfessional; changing
        // that link revokes these same locked session rows.
        send(await teamWork.supervision(conn, actor, req.query.team));
      });
    }),
  );

  function profileInput(req, keys) {
    const hasUnknownFields = (input, allowed) =>
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      Object.keys(input).some((key) => !allowed.includes(key));
    const input = req.body;
    if (
      hasUnknownFields(input, keys) ||
      (Array.isArray(input.hours) &&
        input.hours.some((period) =>
          hasUnknownFields(period, ['weekday', 'startMinute', 'endMinute']),
        ))
    )
      throw fail('VALIDATION', 'Envie apenas os campos da configuração selecionada.');
    return input;
  }
  for (const [base, authenticate] of [
    ['/api/professional/profile', (req) => auth.authenticateProfessional(req.headers)],
    ['/api/team/professionals/:professionalId/profile', manager],
  ]) {
    const paramsId = (req) => req.params.professionalId;
    app.get(
      base,
      handle(async (req) => agenda.configuration(db, await authenticate(req), paramsId(req), true)),
    );
    const serviceFields = [
      'displayName',
      'consultationType',
      'durationMinutes',
      'adminInstruction',
      'quickReply',
      'returnDays',
      'revision',
    ];
    async function save(req) {
      const actor = await authenticate(req);
      return agenda.saveService(
        db,
        actor,
        paramsId(req),
        req.params.serviceId,
        profileInput(req, serviceFields),
        true,
      );
    }
    app.post(base + '/services', csrf, handle(save));
    app.put(base + '/services/:serviceId', csrf, handle(save));
    app.put(
      base + '/hours',
      csrf,
      handle(async (req) =>
        agenda.replaceHours(
          db,
          await authenticate(req),
          paramsId(req),
          profileInput(req, ['hours', 'revision']),
          true,
        ),
      ),
    );
  }
  app.post(
    '/api/team/professionals',
    csrf,
    handle(async (req) =>
      agenda.createProfessional(db, await manager(req), profileInput(req, ['displayName']), true),
    ),
  );
  app.put(
    '/api/team/professionals/:professionalId',
    csrf,
    handle(async (req) =>
      agenda.renameProfessional(
        db,
        await manager(req),
        req.params.professionalId,
        profileInput(req, ['displayName', 'revision']),
        true,
      ),
    ),
  );
  app.delete(
    '/api/team/professionals/:professionalId/accounts/:userId',
    csrf,
    handle(async (req) => {
      const result = await professional.revoke(
        db,
        await auth.authenticate(req.headers),
        req.params.professionalId,
        req.params.userId,
      );
      workDelivery.disconnectProfessional({ id: req.params.userId });
      return result;
    }),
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
module.exports = { mount, mountPages };
