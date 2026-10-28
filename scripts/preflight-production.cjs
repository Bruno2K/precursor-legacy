'use strict';
require('dotenv').config();
const { validateProductionEnvironment } = require('../lib/production-preflight');
let end;
(async () => {
  validateProductionEnvironment(process.env);
  const database = require('../database/dbcc');
  end = database.end;
  await require('../database/preflight').assertCompatible(database.dbcc);
  console.info(
    'Configuração e estrutura conferidas em modo somente leitura. Nenhuma migração ou envio executado.',
  );
})()
  .catch((error) => {
    console.error(
      error.message?.startsWith('Pré-publicação') || !error.code
        ? error.message
        : 'Falha de pré-publicação: ' + error.code,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    if (end) await end();
  });
