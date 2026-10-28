'use strict';
/** Validate runtime settings before opening a listener or creating workers. */
function loadConfig(env = process.env) {
  const port = Number(env.PORT || 8085);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT inválida');
  const bodyLimit = env.REQUEST_BODY_LIMIT || '10mb';
  const match = /^(\d+(?:\.\d+)?)\s*(kb|mb|gb)?$/i.exec(bodyLimit);
  if (!match) throw new Error('REQUEST_BODY_LIMIT inválido');
  const bytes =
    Number(match[1]) *
    ({ kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }[(match[2] || '').toLowerCase()] || 1);
  const socketLimit = Number(env.SOCKET_MAX_HTTP_BUFFER || bytes);
  if (
    !Number.isSafeInteger(socketLimit) ||
    socketLimit < 1 ||
    socketLimit > 50 * 1024 ** 2 ||
    bytes < 1 ||
    bytes > 50 * 1024 ** 2
  )
    throw new Error('Limite de payload inválido (máximo 50 MiB)');
  if (env.LOCAL_TEST_MODE === 'true' && env.ENABLE_PROVIDER_SENDS !== 'false')
    throw new Error('O ambiente local exige envios desativados');
  return Object.freeze({ port, host: env.HOST || '0.0.0.0', bodyLimit, socketLimit });
}
module.exports = { loadConfig };
