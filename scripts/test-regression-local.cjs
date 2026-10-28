'use strict';
const { spawnSync } = require('node:child_process');
if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.LOCAL_TEST_MODE !== 'true' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false' ||
  !!process.env.MARIADB_ROOT_PASSWORD
)
  throw new Error('Regressão exclusiva do Docker local isolado.');
for (const script of [
  'test-outbound-local',
  'test-local',
  'test-import-local',
  'test-history-local',
  'test-catalog-local',
  'test-modules-local',
  'test-legacy-stage-local',
  'test-preferences-local',
  'test-availability-local',
  'test-read-load-local',
]) {
  const result = spawnSync(process.execPath, ['scripts/' + script + '.cjs'], {
    stdio: 'inherit',
    env: process.env,
  });
  if (result.status !== 0) {
    process.exitCode = 1;
    break;
  }
}
