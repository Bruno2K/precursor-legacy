'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
function prepareLocalConfig(root = path.resolve(__dirname, '..')) {
  const directory = path.join(root, '.local');
  fs.mkdirSync(path.join(directory, 'docker-access'), { recursive: true });
  const filename = path.join(directory, 'docker.env');
  if (!fs.existsSync(filename)) {
    const password = crypto.randomBytes(24).toString('hex');
    fs.writeFileSync(
      filename,
      `DB_PASSWORD=${password}\nMARIADB_PASSWORD=${password}\nMARIADB_ROOT_PASSWORD=${crypto.randomBytes(32).toString('hex')}\nWEBHOOK_TOKEN=${crypto.randomBytes(32).toString('hex')}\n`,
      { flag: 'wx', mode: 0o600 },
    );
  }
  const source = fs.readFileSync(filename, 'utf8');
  const lines = [];
  for (const key of ['DB_PASSWORD', 'WEBHOOK_TOKEN']) {
    const matches = [...source.matchAll(new RegExp('^' + key + '=([^\\r\\n]+)$', 'gm'))];
    if (matches.length !== 1) throw Error('Configuração local ausente ou ambígua: ' + key);
    lines.push(matches[0][0]);
  }
  fs.writeFileSync(path.join(directory, 'docker-app.env'), lines.join('\n') + '\n', {
    mode: 0o600,
  });
  fs.chmodSync(filename, 0o600);
}
if (require.main === module) {
  prepareLocalConfig();
  console.info(
    'Configuração Docker local preparada. Segredos da aplicação e do banco separados; credenciais existentes preservadas.',
  );
}
module.exports = { prepareLocalConfig };
