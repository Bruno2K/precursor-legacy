'use strict';
const express = require('express');
const path = require('node:path');
const { securityHeaders } = require('./security-headers');
const { csrf, isSupervisor } = require('../platform/security');
const { errorHandler, apiNotFound } = require('./errors');
module.exports = function mountApplication({
  app,
  io,
  workDelivery,
  auth,
  database,
  ready,
  getInfraMobile,
  channel,
  exportDirectory,
  publicDirectory,
  requestBodyLimit,
  channelManagement,
  exportReqs,
  ubcApi,
}) {
  app.use(securityHeaders());
  if (channelManagement) require('./messaging-channel').mount(app, channelManagement);
  require('./vendor-resources').mount(app);
  require('./auth').mountAuth(app, {
    auth,
    bodyParser: express.json({ limit: '4kb' }),
    onRevoke: (hash) => {
      workDelivery.disconnectProfessional({ hash });
      for (const peer of [...io.sockets.sockets.values()])
        if (peer.user && peer.user.token_hash === hash) peer.disconnect(true);
    },
  });
  app.use('/supervisor/report', (_req, res) => res.sendStatus(404));
  app.get('/downloads/:name', async (req, res) => {
    try {
      const user = await auth.authenticate(req.headers);
      if (!isSupervisor(user)) return res.sendStatus(403);
      if (!/^[a-z]+[a-f0-9-]{36}\.xlsx$/.test(req.params.name)) return res.sendStatus(404);
      res.setHeader('Cache-Control', 'no-store');
      res.download(path.join(exportDirectory, req.params.name), (err) => {
        if (err && !res.headersSent) res.sendStatus(404);
      });
    } catch (_) {
      res.sendStatus(401);
    }
  });
  require('./system-routes').mountSystemRoutes(app, {
    ready,
    localTestMode: process.env.LOCAL_TEST_MODE === 'true',
  });
  require('./professional').mountPages(app, { auth, publicDirectory });
  require('./local-previews').mountLocalPreviews(app, { auth, publicDirectory });
  app.use(express.static(publicDirectory));
  // Parse bodies only for API routes — avoids PayloadTooLarge / aborted noise on POSTs to static paths.
  app.use(
    '/api',
    express.json({
      limit: requestBodyLimit,
      verify: (req, _res, buf) => {
        req.rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use('/api', express.urlencoded({ extended: true, limit: requestBodyLimit }));
  // Same-origin browser requests only; webhooks authenticate independently.
  // Security headers are installed before static routes.

  // Routes
  require('./availability').mount(app, { auth, db: database });
  require('./customers').mount(app, { auth, db: database });
  require('./attendance-requests').mount(app, { auth, db: database });
  require('./inbox-journeys').mount(app, { auth, db: database, publicDirectory, io, workDelivery });
  require('./teams').mount(app, { auth, db: database, workDelivery });
  require('./access-profiles').mount(app, { auth, db: database, workDelivery });
  require('./team-work').mount(app, { auth, db: database, io, workDelivery });
  require('./agenda').mount(app, { auth, db: database });
  require('./professional').mount(app, { auth, db: database, workDelivery });
  app.use('/exports/', exportReqs);
  app.use('/api/', ubcApi);

  app.get('/', function (_req, res) {
    res.redirect('/atendente');
  });

  app.get('/whatsapp', async function (_req, res) {
    const whatsapp = channel.infraMobile;
    res.redirect(`https://wa.me/${whatsapp}`);
  });

  app.post('/updateEnv', csrf, async function (req, res) {
    try {
      if (!isSupervisor(await auth.authenticate(req.headers))) return res.sendStatus(403);
    } catch (_) {
      return res.sendStatus(401);
    }
    if (channelManagement?.provider === 'baileys') return res.sendStatus(409);
    try {
      const infraMobileString = await getInfraMobile();
      process.env.CCS_MOBILE = infraMobileString;
      channel.set(process.env.CCS_MOBILE);
      res.status(200).send('ENV atualizado com sucesso');
    } catch (err) {
      res.sendStatus(400);
    }
  });

  app.use('/api', apiNotFound);
  app.use('/auth', apiNotFound);
  app.use(errorHandler);
};
