'use strict';
const express = require('express');
function createWebhookRouter({ database, delivery }) {
  const router = express.Router();
  for (const [path, kind] of [
    ['/v1/message', 'message'],
    ['/v1/updateACK', 'ack'],
  ])
    router.post(path, delivery.webhookAuth, async (req, res) => {
      if (process.env.MESSAGING_PROVIDER === 'baileys') return res.sendStatus(503);
      try {
        await delivery.receiveBatch(
          database,
          req.body,
          kind,
          process.env.PROVIDER_ACCOUNT || 'larmaria',
        );
        res.sendStatus(200);
      } catch (error) {
        if (error.code === 'VALIDATION')
          return res.status(400).json({ error: error.code, message: error.message });
        console.error(
          JSON.stringify({ event: 'webhook_persistence_failed', code: error.code || 'ERROR' }),
        );
        res.status(503).json({ error: 'PERSISTENCE_FAILED' });
      }
    });
  return router;
}
module.exports = { createWebhookRouter };
