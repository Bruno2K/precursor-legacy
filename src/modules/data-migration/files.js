'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { prepare, validateContext } = require('./service');
const { definitions, normalize } = require('./model');
const { isDeepStrictEqual } = require('node:util');
async function stage({ directory, source, context }) {
  validateContext(context);
  await fsp.mkdir(directory, { mode: 0o700 }); // Exclusive: never overwrite or append to an earlier run.
  const handles = new Map(),
    hashes = new Map(),
    counts = new Map();
  async function write(name, line) {
    if (!handles.has(name)) {
      handles.set(name, await fsp.open(path.join(directory, name), 'wx', 0o600));
      hashes.set(name, crypto.createHash('sha256'));
      counts.set(name, 0);
    }
    await handles.get(name).writeFile(line);
    hashes.get(name).update(line);
    counts.set(name, counts.get(name) + 1);
  }
  const pending = { schemaVersion: 1, ...context, status: 'incomplete', readyForCutover: false };
  await fsp.writeFile(
    path.join(directory, 'journal.json'),
    JSON.stringify(pending, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 },
  );
  try {
    const result = await prepare({
      source,
      context,
      writeRecord: (table, line) => write(table + '.ndjson', line),
      writeIssue: (issue) => write('issues.ndjson', JSON.stringify(issue) + '\n'),
    });
    // Include empty tables so the manifest always names the complete supported scope.
    for (const table of Object.keys(definitions))
      if (!handles.has(table + '.ndjson')) {
        const name = table + '.ndjson';
        handles.set(name, await fsp.open(path.join(directory, name), 'wx', 0o600));
        hashes.set(name, crypto.createHash('sha256'));
        counts.set(name, 0);
      }
    await Promise.all([...handles.values()].map((handle) => handle.close()));
    handles.clear();
    const files = [...hashes].map(([name, hash]) => ({
      name,
      rows: counts.get(name),
      sha256: hash.digest('hex'),
    }));
    const manifest = { ...result, createdAt: new Date().toISOString(), files };
    await fsp.writeFile(
      path.join(directory, 'manifest.next'),
      JSON.stringify(manifest, null, 2) + '\n',
      { flag: 'wx', mode: 0o600 },
    );
    await fsp.rename(path.join(directory, 'manifest.next'), path.join(directory, 'manifest.json'));
    return manifest;
  } catch (error) {
    await Promise.all([...handles.values()].map((handle) => handle.close().catch(() => {})));
    await fsp.writeFile(
      path.join(directory, 'manifest.json'),
      JSON.stringify(
        { ...pending, status: 'failed', code: error.code || 'MIGRATION_FAILED' },
        null,
        2,
      ) + '\n',
    );
    throw error;
  }
}
async function verify(directory) {
  const manifest = JSON.parse(await fsp.readFile(path.join(directory, 'manifest.json'), 'utf8'));
  validateContext(manifest);
  if (
    manifest.schemaVersion !== 1 ||
    !['validated', 'requires-reconciliation'].includes(manifest.status) ||
    manifest.readyForCutover !== false
  )
    throw Error('Staging incompleto ou contrato desconhecido');
  const allowed = new Set([
    ...Object.keys(definitions).map((table) => table + '.ndjson'),
    'issues.ndjson',
  ]);
  if (!Array.isArray(manifest.files)) throw Error('Manifesto sem arquivos');
  const seen = new Set();
  const contentHash = crypto.createHash('sha256');
  let errors = 0,
    warnings = 0;
  // Table order is part of the content fingerprint, independent of filesystem order.
  const files = [...manifest.files].sort((a, b) => {
    const order = Object.keys(definitions)
      .map((table) => table + '.ndjson')
      .concat('issues.ndjson');
    return order.indexOf(a.name) - order.indexOf(b.name);
  });
  for (const entry of files) {
    if (!allowed.has(entry.name) || seen.has(entry.name))
      throw Error('Arquivo inválido no manifesto');
    seen.add(entry.name);
    const filename = path.join(directory, entry.name);
    const info = await fsp.lstat(filename);
    if (!info.isFile() || info.isSymbolicLink()) throw Error('Staging exige arquivos regulares');
    const hash = crypto.createHash('sha256');
    let rows = 0;
    const stream = fs.createReadStream(filename);
    stream.on('data', (chunk) => hash.update(chunk));
    for await (const line of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
      if (!line) throw Error('Linha vazia no staging');
      const record = JSON.parse(line);
      rows++;
      if (entry.name === 'issues.ndjson') {
        if (!['error', 'warning'].includes(record.severity)) throw Error('Diagnóstico inválido');
        if (record.severity === 'error') errors++;
        else warnings++;
      } else {
        const table = entry.name.slice(0, -7);
        if (
          record.schemaVersion !== 1 ||
          record.organizationId !== manifest.organizationId ||
          record.sourceId !== manifest.sourceId ||
          record.origin?.table !== table ||
          record.kind !== definitions[table].kind
        )
          throw Error('Registro fora do contexto da migração');
        if (
          !record.legacy ||
          Object.keys(record.legacy).some((column) => !definitions[table].columns.includes(column))
        )
          throw Error('Coluna não autorizada no staging');
        if (!isDeepStrictEqual(record, normalize(table, record.legacy, manifest)))
          throw Error('Modelo canônico diverge dos dados de origem');
        contentHash.update(line + '\n');
      }
    }
    if (rows !== entry.rows || hash.digest('hex') !== entry.sha256)
      throw Error('Contagem/checksum do staging diverge');
    if (entry.name !== 'issues.ndjson' && rows !== manifest.counts[entry.name.slice(0, -7)])
      throw Error('Contagem da tabela diverge');
  }
  for (const table of Object.keys(definitions))
    if (!seen.has(table + '.ndjson')) throw Error('Tabela ausente no staging');
  if (
    contentHash.digest('hex') !== manifest.contentSha256 ||
    errors !== manifest.errors ||
    warnings !== manifest.warnings
  )
    throw Error('Reconciliação do manifesto diverge');
  if (errors > 0 !== (manifest.status === 'requires-reconciliation'))
    throw Error('Estado do staging diverge dos diagnósticos');
  return {
    valid: true,
    status: manifest.status,
    counts: manifest.counts,
    errors,
    warnings,
    readyForCutover: false,
  };
}
module.exports = { stage, verify };
