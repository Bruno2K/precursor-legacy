'use strict';
const { randomUUID } = require('node:crypto');
function requestContext(req, res, next) {
  // Never trust arbitrary client request IDs in logs or response headers.
  req.requestId = randomUUID();
  res.setHeader('X-Request-ID', req.requestId);
  next();
}
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (req.aborted || err.type === 'request.aborted') return;
  const status =
    err.type === 'entity.too.large' ? 413 : err.type === 'entity.parse.failed' ? 400 : 500;
  const code =
    status === 413 ? 'PAYLOAD_TOO_LARGE' : status === 400 ? 'INVALID_JSON' : 'INTERNAL_ERROR';
  if (status === 500)
    console.error(
      JSON.stringify({ event: 'http_error', requestId: req.requestId, code: 'INTERNAL_ERROR' }),
    );
  res.status(status).json({ error: code, requestId: req.requestId });
}
function apiNotFound(req, res) {
  res.status(404).json({ error: 'NOT_FOUND', requestId: req.requestId });
}
module.exports = { requestContext, errorHandler, apiNotFound };
