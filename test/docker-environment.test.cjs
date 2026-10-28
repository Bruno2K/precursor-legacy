'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepareLocalConfig } = require('../scripts/prepare-docker.cjs');
test('preparo Docker preserva segredos e não repassa a senha administrativa ao aplicativo', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-docker-env-'));
  try {
    prepareLocalConfig(root);
    const filename = path.join(root, '.local/docker.env');
    const before = fs.readFileSync(filename, 'utf8');
    const app = fs.readFileSync(path.join(root, '.local/docker-app.env'), 'utf8');
    assert.match(app, /DB_PASSWORD=/);
    assert.match(app, /WEBHOOK_TOKEN=/);
    assert.doesNotMatch(app, /MARIADB_ROOT_PASSWORD|MARIADB_PASSWORD/);
    prepareLocalConfig(root);
    assert.equal(fs.readFileSync(filename, 'utf8'), before);
    assert.equal(fs.readFileSync(path.join(root, '.local/docker-app.env'), 'utf8'), app);
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
