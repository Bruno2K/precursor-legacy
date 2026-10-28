'use strict';
require('dotenv').config();
const path = require('node:path');
const fs = require('node:fs/promises');
const mysql = require('mysql');
const { stage, verify, createSource, validateContext } = require('../src/modules/data-migration');
function options(args) {
  const values = {};
  if (!['stage', 'verify'].includes(args[0]))
    throw Error(
      'Use stage --organization ID --source ID --time-zone +00:00 [--directory CAMINHO] ou verify --directory CAMINHO',
    );
  for (let i = 1; i < args.length; i += 2) {
    if (
      !['--organization', '--source', '--time-zone', '--directory'].includes(args[i]) ||
      !args[i + 1] ||
      args[i + 1].startsWith('--') ||
      args[i] in values
    )
      throw Error('Opção de migração inválida');
    values[args[i]] = args[i + 1];
  }
  return {
    mode: args[0],
    directory: values['--directory'],
    context: {
      organizationId: values['--organization'],
      sourceId: values['--source'],
      timeZone: values['--time-zone'],
    },
  };
}
async function main(args) {
  const input = options(args);
  if (input.mode === 'verify') {
    if (!input.directory) throw Error('Informe o diretório de staging');
    console.info(JSON.stringify(await verify(path.resolve(input.directory)), null, 2));
    return;
  }
  validateContext(input.context);
  if (!process.env.DB_DATABASE)
    throw Error('DB_DATABASE obrigatório. Use uma cópia restaurada com credencial de leitura.');
  const parent = path.resolve(__dirname, '../.local/legacy-staging');
  await fs.mkdir(parent, { recursive: true });
  const directory = input.directory
    ? path.resolve(input.directory)
    : path.join(parent, new Date().toISOString().replace(/[:.]/g, '-'));
  const connection = mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: input.context.timeZone,
    charset: 'utf8mb4_general_ci',
    multipleStatements: false,
  });
  try {
    await new Promise((resolve, reject) =>
      connection.query('SET time_zone=?', [input.context.timeZone], (error) =>
        error ? reject(error) : resolve(),
      ),
    );
    const report = await stage({
      directory,
      source: createSource(connection),
      context: input.context,
    });
    console.info(
      JSON.stringify(
        {
          directory,
          status: report.status,
          counts: report.counts,
          errors: report.errors,
          warnings: report.warnings,
          readyForCutover: false,
        },
        null,
        2,
      ),
    );
    await verify(directory);
    if (report.errors) process.exitCode = 2;
  } finally {
    await new Promise((resolve) => connection.end(resolve));
  }
}
if (require.main === module)
  main(process.argv.slice(2)).catch((error) => {
    console.error('Staging interrompido:', error.code || error.message);
    process.exitCode = 1;
  });
module.exports = { options };
