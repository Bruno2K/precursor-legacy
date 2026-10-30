'use strict';
function validateProductionEnvironment(env) {
  const missing = [];
  const provider = env.MESSAGING_PROVIDER || 'otima';
  if (!['otima', 'baileys'].includes(provider)) missing.push('MESSAGING_PROVIDER inválido');
  if (provider === 'baileys' && !require('node:path').isAbsolute(env.BAILEYS_DATA_DIR || ''))
    missing.push('BAILEYS_DATA_DIR com diretório absoluto em volume persistente');
  if (provider === 'baileys' && !/^\d{8,15}(,\d{8,15})*$/.test(env.BAILEYS_ALLOWED_NUMBERS || ''))
    missing.push('BAILEYS_ALLOWED_NUMBERS com os números autorizados para teste');
  if (provider === 'baileys' && !/^\d{8,15}$/.test(env.CCS_MOBILE || ''))
    missing.push('CCS_MOBILE com DDI, somente dígitos');
  if (env.NODE_ENV !== 'production') missing.push('NODE_ENV=production');
  if (
    env.LOCAL_TEST_MODE === 'true' ||
    /^(larmaria_local|larmaria_test)$/.test(env.DB_DATABASE || '')
  )
    missing.push('banco de produção distinto das fixtures locais');
  for (const key of [
    'DB_HOST',
    'DB_USER',
    'DB_PASSWORD',
    'DB_DATABASE',
    'ALLOWED_ORIGINS',
    'CCS_MOBILE',
  ])
    if (!env[key]?.trim()) missing.push(key);
  if (!(env.WEBHOOK_TOKEN?.length >= 32 || env.WEBHOOK_SIGNING_SECRET?.length >= 32))
    missing.push('credencial de webhook com pelo menos 32 caracteres');
  const origins = (env.ALLOWED_ORIGINS || '').split(',').map((value) => value.trim());
  if (
    !origins.length ||
    origins.some((value) => {
      try {
        const url = new URL(value);
        return url.protocol !== 'https:' || url.origin !== value;
      } catch (_) {
        return true;
      }
    })
  )
    missing.push('ALLOWED_ORIGINS com origens HTTPS exatas');
  if (!['true', 'false'].includes(env.ENABLE_PROVIDER_SENDS))
    missing.push('ENABLE_PROVIDER_SENDS explícito');
  if (env.ENABLE_PROVIDER_SENDS === 'true' && provider === 'otima') {
    for (const key of [
      'OTIMA_TOKEN',
      'OTIMA_BROKER_CODE',
      'OTIMA_CUSTOMER_CODE',
      'PROVIDER_ACCOUNT',
    ])
      if (!env[key]?.trim()) missing.push(key);
    for (const key of [
      'OTIMA_TEXT_URL',
      'OTIMA_TEMPLATE_URL',
      'OTIMA_MEDIA_URL',
      'PROVIDER_MESSAGE_CALLBACK',
      'PROVIDER_STATUS_CALLBACK',
    ]) {
      try {
        const url = new URL(env[key]);
        if (url.protocol !== 'https:' || url.username || url.password) missing.push(key);
      } catch (_) {
        missing.push(key);
      }
    }
  }
  if (missing.length)
    throw new Error('Pré-publicação recusada: ' + [...new Set(missing)].join('; '));
}
module.exports = { validateProductionEnvironment };
