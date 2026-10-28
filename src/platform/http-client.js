'use strict';
const { fail } = require('./security');
// Bounded responses and no redirects: provider credentials must never follow
// a redirect to another host. Callers distinguish acceptance from delivery.
async function request({
  url,
  method = 'GET',
  headers = {},
  body,
  timeout = 15000,
  maxResponseBytes = 4 * 1024 * 1024,
}) {
  let target;
  try {
    target = new URL(url);
  } catch (_) {
    throw fail('VALIDATION', 'Endpoint inválido');
  }
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
    throw fail('VALIDATION', 'Endpoint inválido');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  timer.unref();
  try {
    const response = await fetch(target, {
      method,
      headers,
      body,
      redirect: 'error',
      signal: controller.signal,
    });
    const chunks = [];
    let total = 0;
    if (response.body)
      for await (const chunk of response.body) {
        total += chunk.byteLength;
        if (total > maxResponseBytes) {
          controller.abort();
          throw fail('RESPONSE_TOO_LARGE', 'Resposta externa excedeu o limite');
        }
        chunks.push(Buffer.from(chunk));
      }
    return { status: response.status, body: Buffer.concat(chunks).toString('utf8') };
  } catch (err) {
    if (controller.signal.aborted && err.code !== 'RESPONSE_TOO_LARGE')
      throw fail('TIMEOUT', 'Serviço externo não respondeu no prazo');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
module.exports = { request };
