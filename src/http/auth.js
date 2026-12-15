'use strict';
const { csrf, publicUser } = require('../platform/security');
function cookie(token, maxAge) {
  const secure = process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === 'true';
  return `lm_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
function mountAuth(app, { auth, bodyParser, onRevoke = () => {} }) {
  app.post('/auth/login', csrf, bodyParser, async (req, res) => {
    try {
      const result = await auth.login(req.body || {}, req.socket.remoteAddress);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Set-Cookie', cookie(result.token, result.maxAge));
      res.json({ response: 1, ...result.user });
    } catch (error) {
      const status =
        error.code === 'RATE_LIMIT'
          ? 429
          : error.code === 'PASSWORD_RESET_REQUIRED'
            ? 403
            : error.code === 'UNAUTHENTICATED'
              ? 401
              : 503;
      res.status(status).json({
        response: 0,
        error: status === 503 ? 'SERVICE_UNAVAILABLE' : error.code,
        message:
          status === 403
            ? error.message
            : 'Não foi possível entrar. Verifique suas credenciais ou tente novamente.',
      });
    }
  });
  app.post('/auth/logout', csrf, async (req, res) => {
    try {
      const hash = await auth.logout(req.headers);
      if (hash) onRevoke(hash);
      res.setHeader('Set-Cookie', cookie('', 0));
      res.sendStatus(204);
    } catch {
      res.status(503).json({ error: 'SERVICE_UNAVAILABLE' });
    }
  });
  app.get('/auth/me', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      let user;
      try {
        user = await auth.authenticate(req.headers);
      } catch (error) {
        if (error.code !== 'UNAUTHENTICATED' || !auth.authenticateProfessional) throw error;
        user = await auth.authenticateProfessional(req.headers);
      }
      res.json(publicUser(user));
    } catch {
      res.status(401).json({ error: 'UNAUTHENTICATED' });
    }
  });
}
module.exports = { mountAuth };
