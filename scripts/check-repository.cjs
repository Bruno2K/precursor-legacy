'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
// Reviewed fictional data shipped as the contact-import template.
const reviewedDataFiles = new Set(['public/examples/contatos.csv']);
const excludedRoots = new Set([
  '.git',
  '.local',
  'node_modules',
  'private-exports',
  'coverage',
  '.nyc_output',
  'playwright-report',
  'test-results',
]);
function localCandidates(root) {
  const files = [];
  function walk(directory, relative = '') {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (
        !relative &&
        (excludedRoots.has(entry.name) ||
          (/^\.env(?:\..*)?$/.test(entry.name) && entry.name !== '.env.example'))
      )
        continue;
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) walk(path.join(directory, entry.name), name);
      else files.push(name);
    }
  }
  walk(root);
  return files;
}
function inspectFiles(root, files) {
  const issues = [];
  for (const original of new Set(files)) {
    const name = original.replaceAll('\\', '/');
    if (
      path.posix.isAbsolute(name) ||
      path.win32.isAbsolute(name) ||
      name.split('/').includes('..')
    ) {
      issues.push({ file: name, code: 'INVALID_PATH' });
      continue;
    }
    const parts = name.split('/'),
      base = parts.at(-1);
    if (
      parts.some((part) => excludedRoots.has(part)) ||
      /^public\/supervisor\/report(?:\/|$)/.test(name) ||
      (/^(\.env(?:\..*)?|accounts\.json|ACESSO\.md)$/i.test(base) && base !== '.env.example') ||
      /\.(?:pem|key|p12|pfx|jks|kdbx|sql\.gz|sqlite3?|db|dump|zip|7z|rar|tar|tgz|gz|partial|log|pid|tmp|temp|bak|orig|rej)$/i.test(
        base,
      )
    ) {
      issues.push({ file: name, code: 'PRIVATE_OR_GENERATED_FILE' });
      continue;
    }
    if (
      base.endsWith('.sql') &&
      !/^database\/(schema\.sql|migrations\/\d+[a-zA-Z0-9_-]*\.sql)$/.test(name)
    ) {
      issues.push({ file: name, code: 'UNREVIEWED_SQL_FILE' });
      continue;
    }
    if (
      (/\.(?:csv|ndjson)$/i.test(base) &&
        !name.startsWith('test/fixtures/') &&
        !reviewedDataFiles.has(name)) ||
      (parts.length === 1 && /\.xlsx$/i.test(base))
    ) {
      issues.push({ file: name, code: 'UNREVIEWED_DATA_FILE' });
      continue;
    }
    const filename = path.join(root, name);
    if (!fs.existsSync(filename)) {
      issues.push({ file: name, code: 'INDEX_FILE_MISSING' });
      continue;
    }
    const stat = fs.lstatSync(filename);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      issues.push({ file: name, code: 'NON_REGULAR_FILE' });
      continue;
    }
    if (stat.size > 5 * 1024 * 1024) {
      issues.push({ file: name, code: 'OVERSIZED_FILE' });
      continue;
    }
    const data = fs.readFileSync(filename);
    if (data.includes(0)) continue;
    const source = data.toString('utf8');
    if (
      base === '.env.example' &&
      source
        .split(/\r?\n/)
        .some((line) => /^\s*[A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET)[A-Z0-9_]*\s*=\s*[^\s]/.test(line))
    )
      issues.push({ file: name, code: 'ENV_TEMPLATE_CONTAINS_VALUE' });
    if (
      /-----BEGIN (?:RSA |EC |DSA |ENCRYPTED |OPENSSH )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9_]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/.test(
        source,
      )
    )
      issues.push({ file: name, code: 'EMBEDDED_SECRET' });
  }
  return issues;
}
function check(root = path.resolve(__dirname, '..')) {
  const top = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  let files, mode;
  const indexIssues = [];
  if (top.status === 0) {
    const normalize = (value) =>
      process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
    if (normalize(top.stdout.trim()) !== normalize(root))
      return { mode: 'git', files: 0, issues: [{ file: '.', code: 'PROJECT_MUST_BE_GIT_ROOT' }] };
    const listing = spawnSync(
      'git',
      ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { encoding: 'utf8', windowsHide: true },
    );
    if (listing.status !== 0) throw Error('Não foi possível inspecionar o índice do Git');
    files = listing.stdout.split('\0').filter(Boolean);
    mode = 'git';
    const staged = spawnSync(
      'git',
      [
        '-C',
        root,
        'grep',
        '--cached',
        '-I',
        '-l',
        '-z',
        '-E',
        '-e',
        '-----BEGIN (RSA |EC |DSA |ENCRYPTED |OPENSSH )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{50,}',
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    if (![0, 1].includes(staged.status))
      throw Error('Não foi possível auditar o conteúdo preparado no índice');
    const stagedTemplate = spawnSync(
      'git',
      [
        '-C',
        root,
        'grep',
        '--cached',
        '-I',
        '-l',
        '-z',
        '-E',
        '-e',
        '^[[:space:]]*[A-Z0-9_]*(PASSWORD|TOKEN|SECRET)[A-Z0-9_]*[[:space:]]*=[[:space:]]*[^[:space:]]',
        '--',
        '.env.example',
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    if (![0, 1].includes(stagedTemplate.status))
      throw Error('Não foi possível verificar o template no índice');
    indexIssues.push(
      ...stagedTemplate.stdout
        .split('\0')
        .filter(Boolean)
        .map((file) => ({ file, code: 'ENV_TEMPLATE_VALUE_IN_INDEX' })),
    );
    indexIssues.push(
      ...staged.stdout
        .split('\0')
        .filter(Boolean)
        .map((file) => ({ file, code: 'EMBEDDED_SECRET_IN_INDEX' })),
    );
  } else {
    files = localCandidates(root).filter(
      (name) => !/(?:^|\/)(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/.test(name),
    );
    mode = 'filesystem';
  }
  return {
    mode,
    files: new Set(files).size,
    issues: [...inspectFiles(root, files), ...indexIssues],
  };
}
if (require.main === module) {
  const report = check();
  console.info(JSON.stringify(report, null, 2));
  if (report.issues.length) process.exitCode = 1;
}
module.exports = { check, inspectFiles };
