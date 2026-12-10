'use strict';
function mountSystemRoutes(app, { ready, localTestMode }) {
  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    try {
      await ready();
      res.json({ status: 'ready' });
    } catch (_) {
      res.status(503).json({ status: 'not_ready' });
    }
  });
  app.get('/runtime-config.js', (_req, res) =>
    res
      .type('application/javascript')
      .set('Cache-Control', 'no-store')
      .send(
        'window.LMRuntime=' +
          JSON.stringify({
            localTestMode,
            messagingProvider: process.env.MESSAGING_PROVIDER || 'otima',
            providerSendsEnabled: process.env.ENABLE_PROVIDER_SENDS === 'true',
          }) +
          ';',
      ),
  );
}
module.exports = { mountSystemRoutes };
