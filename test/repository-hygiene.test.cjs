'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { inspectFiles } = require('../scripts/check-repository.cjs');
test('auditoria de Git recusa segredos, dumps e arquivos gerados mesmo quando listados no índice', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-repository-'));
  try {
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(
      path.join(root, 'src/token.js'),
      'const token="' + 'ghp_' + 'x'.repeat(36) + '";',
    );
    const issues = inspectFiles(root, [
      '.env',
      '.local/accounts.json',
      'dump.sql',
      'dump.ndjson',
      'backup.zip',
      'private.pem',
      'node_modules/x.js',
      'src/token.js',
      '../outside',
    ]);
    assert.equal(issues.length, 9);
    assert.ok(issues.some((issue) => issue.code === 'EMBEDDED_SECRET'));
    assert.ok(issues.some((issue) => issue.code === 'INVALID_PATH'));
    assert.doesNotMatch(JSON.stringify(issues), new RegExp('x{36}'));
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('template de ambiente, fonte, schema e migrações revisadas são permitidos', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-repository-'));
  try {
    const files = {
      '.env.example': 'DB_PASSWORD=\n',
      'public/examples/contatos.csv': 'nome,telefone\nPessoa fictícia,5500000000001\n',
      'src/index.js': "'use strict';\n",
      'database/schema.sql': '-- baseline\n',
      'database/migrations/001_example.sql': '-- immutable\n',
    };
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), content);
    }
    assert.deepEqual(inspectFiles(root, Object.keys(files)), []);
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
