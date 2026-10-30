'use strict';
const path = require('node:path');
// Configuration only: never claims that a real provider connection has been accepted.
function channelReadiness(env = process.env) {
  const provider = env.MESSAGING_PROVIDER || 'otima';
  const checks = [];
  const add = (id, ok, message) => checks.push({ id, ok: Boolean(ok), message });
  add('provider', ['otima', 'baileys'].includes(provider), 'Escolha um provedor válido.');
  add(
    'number',
    /^\d{8,15}$/.test(env.CCS_MOBILE || ''),
    'Configure o número dedicado com DDI, somente dígitos.',
  );
  add('mode', env.LOCAL_TEST_MODE !== 'true', 'O simulador local não conecta ao WhatsApp.');
  if (provider === 'baileys') {
    add(
      'contacts',
      /^\d{8,15}(,\d{8,15})*$/.test(env.BAILEYS_ALLOWED_NUMBERS || ''),
      'Cadastre os contatos autorizados para o piloto.',
    );
    add(
      'storage',
      path.isAbsolute(env.BAILEYS_DATA_DIR || ''),
      'Configure o volume privado persistente da sessão.',
    );
  } else if (provider === 'otima') {
    add(
      'credentials',
      ['OTIMA_TOKEN', 'OTIMA_BROKER_CODE', 'OTIMA_CUSTOMER_CODE', 'PROVIDER_ACCOUNT'].every((key) =>
        env[key]?.trim(),
      ),
      'Configure as credenciais fornecidas pelo broker.',
    );
    add(
      'endpoints',
      [
        'OTIMA_TEXT_URL',
        'OTIMA_MEDIA_URL',
        'OTIMA_TEMPLATE_URL',
        'PROVIDER_MESSAGE_CALLBACK',
        'PROVIDER_STATUS_CALLBACK',
      ].every((key) => {
        try {
          const url = new URL(env[key]);
          return url.protocol === 'https:' && !url.username && !url.password;
        } catch {
          return false;
        }
      }),
      'Configure URLs HTTPS do broker e dos callbacks.',
    );
    add(
      'webhook',
      env.WEBHOOK_TOKEN?.length >= 32 || env.WEBHOOK_SIGNING_SECRET?.length >= 32,
      'Configure a autenticação dos callbacks.',
    );
  }
  add(
    'sendFlag',
    ['true', 'false'].includes(env.ENABLE_PROVIDER_SENDS),
    'Defina explicitamente se os envios estão habilitados.',
  );
  return {
    provider,
    configured: checks.every((check) => check.ok),
    sendsEnabled: env.ENABLE_PROVIDER_SENDS === 'true',
    checks,
  };
}
module.exports = { channelReadiness };
