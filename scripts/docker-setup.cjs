'use strict';
const { spawnSync } = require('node:child_process');
const { dbcc, end } = require('../database/dbcc');
const { query } = require('../lib/db');
(async () => {
  if (
    process.env.LOCAL_DOCKER !== 'true' ||
    process.env.DB_HOST !== 'database' ||
    process.env.DB_DATABASE !== 'larmaria_local' ||
    process.env.ENABLE_PROVIDER_SENDS !== 'false'
  )
    throw Error('Configuração Docker local obrigatória');
  const tables = await query(dbcc, 'SHOW TABLES');
  const mode = tables.length ? 'migrate' : 'setup';
  for (const args of [['scripts/database.cjs', mode], ['scripts/seed-local.cjs']]) {
    const result = spawnSync(process.execPath, args, { stdio: 'inherit', env: process.env });
    if (result.status !== 0) throw Error('Inicialização local interrompida');
  }
})()
  .catch(() => {
    console.error('Não foi possível preparar o banco local');
    process.exitCode = 1;
  })
  .finally(end);
