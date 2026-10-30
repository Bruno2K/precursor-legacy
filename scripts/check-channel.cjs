'use strict';
require('dotenv').config();
const { channelReadiness } = require('../src/integrations/channel-readiness');
const { validateProductionEnvironment } = require('../lib/production-preflight');
const report = channelReadiness();
let productionError;
try {
  validateProductionEnvironment(process.env);
} catch (error) {
  productionError = error.message;
}
console.info(
  JSON.stringify(
    {
      ...report,
      productionConfigured: !productionError,
      ...(productionError ? { productionError } : {}),
      note: 'Diagnóstico de configuração. Não abre conexão, não envia mensagens e não comprova aceite real ou persistência do volume.',
    },
    null,
    2,
  ),
);
if (!report.configured || productionError) process.exitCode = 1;
