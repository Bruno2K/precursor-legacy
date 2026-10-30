'use strict';
const express = require('express');
const { csrf, isSupervisor, fail } = require('../platform/security');
const { canReadMedia } = require('../modules/messaging');
function mount(app, { auth, database, client, media, provider }) {
  async function authorized(req, res, next) {
    try {
      req.actor = await auth.authenticate(req.headers);
      next();
    } catch {
      res.status(401).json({ error: 'UNAUTHENTICATED' });
    }
  }
  function manager(req, res, next) {
    if (!isSupervisor(req.actor)) return res.status(403).json({ error: 'FORBIDDEN' });
    next();
  }
  const handle = (operation) => async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await operation(req, res);
    } catch (error) {
      const status =
        error.code === 'VALIDATION'
          ? 400
          : error.code === 'FORBIDDEN'
            ? 403
            : error.code === 'ENOENT'
              ? 404
              : 503;
      res.status(status).json({
        error: status === 503 ? 'CHANNEL_UNAVAILABLE' : error.code,
        message: status === 400 ? error.message : 'Não foi possível concluir a operação do canal.',
      });
    }
  };
  app.get(
    '/api/messaging-channel',
    authorized,
    manager,
    handle(async (_req, res) => {
      res.json(client ? client.status() : { provider, state: 'managed_by_broker' });
    }),
  );
  for (const operation of ['connect', 'disconnect'])
    app.post(
      '/api/messaging-channel/' + operation,
      csrf,
      authorized,
      manager,
      handle(async (_req, res) => {
        if (!client) throw fail('VALIDATION', 'Configure MESSAGING_PROVIDER=baileys no servidor.');
        await client[operation]();
        res.json(client.status());
      }),
    );
  app.post(
    '/api/channel-media',
    csrf,
    authorized,
    express.raw({ type: () => true, limit: '10mb' }),
    handle(async (req, res) => {
      if (!client) throw fail('VALIDATION', 'Upload interno disponível somente para Baileys.');
      const id = await media.write(req.body, req.headers['content-type'], req.actor.id);
      res.json({ hashfile: id });
    }),
  );
  app.get(
    '/api/channel-media/:id',
    authorized,
    handle(async (req, res) => {
      if (!client) throw fail('FORBIDDEN');
      const file = await media.read(req.params.id);
      if (!(await canReadMedia(database, req.actor, req.params.id, file.owner)))
        throw fail('FORBIDDEN');
      res.set('Content-Type', file.mime).set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Disposition', 'inline; filename="' + req.params.id + '"');
      res.send(file.data);
    }),
  );
}
module.exports = { mount };
