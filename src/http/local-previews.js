'use strict';
const express = require('express');
const path = require('node:path');
function mountLocalPreviews(app, { auth, publicDirectory, env = process.env }) {
  if (
    env.NODE_ENV !== 'development' ||
    env.LOCAL_DOCKER !== 'true' ||
    env.LOCAL_TEST_MODE !== 'true' ||
    env.ENABLE_PROVIDER_SENDS !== 'false'
  )
    return;
  for (const preview of ['conversation', 'audio'])
    app.use(
      '/local-preview/' + preview,
      async (req, res, next) => {
        try {
          await auth.authenticate(req.headers);
        } catch (_) {
          res.sendStatus(401);
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        next();
      },
      express.static(path.resolve(publicDirectory, '../test/fixtures/' + preview + '-preview')),
    );
}
module.exports = { mountLocalPreviews };
