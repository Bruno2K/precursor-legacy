'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');

function firstPartyPages(directory) {
  return fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'assets' ? [] : firstPartyPages(relative);
    return entry.name.endsWith('.html') ? [relative] : [];
  });
}

test('controles compartilhados são carregados uma vez por página do Retorna', () => {
  const files = [...firstPartyPages('public'), ...firstPartyPages('views')];
  assert.ok(files.length >= 21);
  for (const relative of files) {
    const page = fs.readFileSync(path.join(root, relative), 'utf8');
    const head = /<head>([\s\S]+?)<\/head>/.exec(page)?.[1] ?? '';
    assert.equal(
      [...head.matchAll(/<link\s+rel="stylesheet"\s+href="\/ui\/shared\/controls\.css"\s*\/?>/g)]
        .length,
      1,
      relative,
    );
    assert.ok(
      head.indexOf('/ui/shared/palette.css') < head.indexOf('/ui/shared/controls.css'),
      relative,
    );
  }
});
