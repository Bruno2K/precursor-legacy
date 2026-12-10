'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  prepare,
  stage,
  verify,
  normalize,
  definitions,
  createSource,
  validateContext,
} = require('../src/modules/data-migration');
const context = {
  organizationId: 'clinica-exemplo',
  sourceId: 'restored-2018',
  timeZone: '+00:00',
};
function source(rows = {}, extra = {}) {
  const calls = [];
  return {
    calls,
    begin: async () => calls.push('begin'),
    end: async () => calls.push('rollback'),
    async *rows(table) {
      calls.push(table);
      for (const row of rows[table] || []) yield row;
    },
    duplicateLogins: async () => [],
    ...extra,
  };
}
function validRows() {
  return {
    tab_usuarios: [
      {
        id: 'operator',
        usuario: 'operador',
        nome: 'Pessoa',
        perfil: 3,
        status: 1,
        senha: 'DO-NOT-EXPORT',
        password_hash: 'DO-NOT-EXPORT',
      },
    ],
    tab_statusen: [{ id: 1, descricao: 'Concluído', status: 1 }],
    tab_atendein: [
      {
        sessionid: 'session',
        mobile: '5511999999999',
        fkto: 'operator',
        dtin: '2026-10-27 10:00:00',
        name: 'Contato',
      },
    ],
    tab_logs: [
      {
        id: 'message',
        sessionid: 'session',
        msgdir: 'i',
        msgtype: 'chat',
        msgtext: 'Conteúdo',
        dt: '2026-10-27 10:00:00',
      },
    ],
  };
}
test('modelo de intercâmbio preserva identidade, timestamps e campos sem carregar credenciais', () => {
  const row = validRows().tab_usuarios[0];
  const before = JSON.stringify(row);
  const staff = normalize('tab_usuarios', row, context);
  assert.equal(staff.data.role, 'operator');
  assert.doesNotMatch(JSON.stringify(staff), /DO-NOT-EXPORT|password|senha/);
  assert.equal(JSON.stringify(row), before);
  const conversation = normalize('tab_atendein', validRows().tab_atendein[0], context);
  assert.deepEqual(conversation.data.startedAt, {
    value: '2026-10-27 10:00:00',
    timeZone: '+00:00',
  });
  assert.equal(conversation.origin.key, 'session');
  assert.equal(conversation.organizationId, context.organizationId);
  assert.ok(
    normalize('tab_filain', { mobile: 9999999999999999 }, context).issues.some(
      (issue) => issue.code === 'UNSAFE_IDENTIFIER',
    ),
  );
  assert.throws(() => normalize('arbitrary_table', {}, context));
});
test('preparo reconcilia todos os registros e sempre termina o snapshot sem escritas operacionais', async () => {
  const input = source(validRows()),
    records = [],
    issues = [];
  const report = await prepare({
    source: input,
    context,
    writeRecord: async (table, line) => records.push([table, JSON.parse(line)]),
    writeIssue: async (value) => issues.push(value),
  });
  assert.equal(report.status, 'validated');
  assert.equal(report.errors, 0);
  assert.equal(report.readyForCutover, false);
  assert.equal(report.credentialsExported, false);
  assert.equal(report.operationalWrites, false);
  assert.equal(records.length, 4);
  assert.equal(issues.length, 0);
  assert.equal(input.calls[0], 'begin');
  assert.equal(input.calls.at(-1), 'rollback');
  const failing = source(validRows());
  await assert.rejects(
    prepare({
      source: failing,
      context,
      writeRecord: async () => {
        throw Error('disk failed');
      },
      writeIssue: async () => {},
    }),
  );
  assert.equal(failing.calls.at(-1), 'rollback');
});
test('ambiguidades, órfãos, identidade duplicada e contatos abertos sobrepostos exigem reconciliação', async () => {
  const rows = validRows();
  rows.tab_encerrain = [
    { sessionid: 'session', mobile: '5511999999999', fkto: 'missing', status: 99 },
  ];
  rows.tab_filain = [{ mobile: '5511999999999', account: null }];
  rows.tab_logs.push({ id: 'orphan', sessionid: 'missing', msgdir: '?', msgtype: 'unknown' });
  const issues = [];
  const report = await prepare({
    source: source(rows, {
      duplicateLogins: async () => [
        { usuario: 'private', total: 2, ids: ['operator', 'duplicate'] },
      ],
    }),
    context,
    writeRecord: async () => {},
    writeIssue: async (value) => issues.push(value),
  });
  assert.equal(report.status, 'requires-reconciliation');
  for (const code of [
    'AMBIGUOUS_SESSION',
    'ORPHAN_ASSIGNEE',
    'ORPHAN_MESSAGE',
    'DUPLICATE_LOGIN',
    'DUPLICATE_OPEN_CONTACT',
    'UNKNOWN_DIRECTION',
    'UNKNOWN_MESSAGE_TYPE',
  ])
    assert.ok(
      issues.some((entry) => entry.code === code),
      code,
    );
  assert.doesNotMatch(JSON.stringify(issues), /private/);
  assert.deepEqual(
    issues.filter((issue) => issue.code === 'DUPLICATE_LOGIN').map((issue) => issue.origin.key),
    ['operator', 'duplicate'],
  );
});
test('anexos são preservados sem download e sua disponibilidade permanece explícita', () => {
  const record = normalize(
    'tab_logs',
    {
      id: 'media',
      sessionid: 's',
      msgdir: 'o',
      msgtype: 'image',
      msgurl: 'https://example.test/image.jpg',
      msgcaption: 'Legenda',
    },
    context,
  );
  assert.equal(record.data.media.url, 'https://example.test/image.jpg');
  assert.ok(record.issues.some((entry) => entry.code === 'MEDIA_AVAILABILITY_NOT_VERIFIED'));
});
test('staging exclusivo, verificável por contagem/checksum e resistente a sobrescrita ou corrupção', async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-stage-'));
  try {
    const directory = path.join(parent, 'stage');
    const report = await stage({ directory, source: source(validRows()), context });
    assert.equal(report.status, 'validated');
    assert.equal((await verify(directory)).valid, true);
    await assert.rejects(stage({ directory, source: source(), context }), { code: 'EEXIST' });
    assert.equal((await verify(directory)).valid, true);
    await fs.appendFile(path.join(directory, 'tab_logs.ndjson'), '{}\n');
    await assert.rejects(verify(directory));
  } finally {
    assert.equal(path.dirname(path.resolve(parent)), path.resolve(os.tmpdir()));
    await fs.rm(parent, { recursive: true, force: true });
  }
});
test('staging registra falhas e não certifica arquivos parciais', async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-stage-'));
  try {
    const directory = path.join(parent, 'stage');
    await assert.rejects(
      stage({
        directory,
        context,
        source: source(
          {},
          {
            async *rows() {
              throw Object.assign(Error('read failed'), { code: 'READ_FAILED' });
            },
          },
        ),
      }),
    );
    const manifest = JSON.parse(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8'));
    assert.equal(manifest.status, 'failed');
    assert.equal(manifest.code, 'READ_FAILED');
    await assert.rejects(verify(directory));
  } finally {
    assert.equal(path.dirname(path.resolve(parent)), path.resolve(os.tmpdir()));
    await fs.rm(parent, { recursive: true, force: true });
  }
});
test('verificador rejeita arquivos fora do contrato e contexto incoerente', async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-stage-'));
  try {
    const directory = path.join(parent, 'stage');
    await stage({ directory, source: source(validRows()), context });
    const manifest = JSON.parse(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8'));
    manifest.files[0].name = '../outside.ndjson';
    await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest));
    await assert.rejects(verify(directory), /Arquivo inválido/);
  } finally {
    assert.equal(path.dirname(path.resolve(parent)), path.resolve(os.tmpdir()));
    await fs.rm(parent, { recursive: true, force: true });
  }
});
test('origem usa keyset, snapshot somente leitura e lista explícita de colunas', async () => {
  const calls = [];
  const rows = validRows().tab_usuarios.concat({
    ...validRows().tab_usuarios[0],
    id: 'operator-2',
  });
  const connection = {
    query(sql, params, callback) {
      if (typeof params === 'function') {
        callback = params;
        params = [];
      }
      calls.push({ sql, params });
      let result = [];
      if (sql.includes('information_schema.TABLES'))
        result = Object.keys(definitions).map((TABLE_NAME) => ({ TABLE_NAME, ENGINE: 'InnoDB' }));
      else if (sql.startsWith('SELECT `id`')) result = params.length === 1 ? rows : [];
      callback(null, result);
    },
  };
  const input = createSource(connection, { batchSize: 2 });
  await input.begin();
  const received = [];
  for await (const row of input.rows('tab_usuarios')) received.push(row);
  await input.end();
  assert.equal(received.length, 2);
  assert.ok(
    calls.some(({ sql }) => sql === 'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'),
  );
  assert.ok(calls.some(({ sql }) => sql.includes('WHERE `id` > ?')));
  assert.ok(
    calls
      .filter(({ sql }) => sql.startsWith('SELECT `id`'))
      .every(({ sql }) => !sql.includes('senha') && !sql.includes('*')),
  );
  assert.equal(calls.at(-1).sql, 'ROLLBACK');
});
test('contexto exige organização, origem e fuso explícitos e recusa snapshots não transacionais', async () => {
  for (const invalid of [
    { ...context, organizationId: '../tenant' },
    { ...context, timeZone: 'local' },
    { ...context, timeZone: '+14:30' },
    { ...context, sourceId: '' },
  ])
    assert.throws(() => validateContext(invalid));
  const input = createSource({
    query(sql, params, callback) {
      callback(null, []);
    },
  });
  await assert.rejects(input.begin(), { code: 'LEGACY_SNAPSHOT_UNSAFE' });
});
test('timestamp impossível no legado exige reconciliação sem correção silenciosa', () => {
  const record = normalize(
    'tab_atendein',
    { sessionid: 's', mobile: '5511999999999', dtin: '2026-02-30 12:00:00' },
    context,
  );
  assert.ok(record.issues.some((issue) => issue.code === 'INVALID_TIMESTAMP'));
  assert.equal(record.data.startedAt.value, '2026-02-30 12:00:00');
});
