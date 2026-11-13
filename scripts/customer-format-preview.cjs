'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const files = [
  'src/modules/customers/service.js',
  'test/customers-service.test.cjs',
  'test/customers.test.cjs',
  'public/atendente/chat.html',
  'public/ui/operator/contact-editor.js',
];
execFileSync(process.execPath, ['node_modules/prettier/bin/prettier.cjs', '--write', ...files], {
  stdio: 'inherit',
});
for (const file of files) {
  console.log('@@FORMATTED ' + file + ' ' + fs.readFileSync(file).toString('base64'));
}
