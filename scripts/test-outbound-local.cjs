'use strict';
const { clearFixtureOutbox } = require('./fixture-outbox-cleanup.cjs');
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { dbcc, end } = require('../database/dbcc');
const { query } = require('../lib/db');
const { startOutbound } = require('../src/services/outbound-conversations');
if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.LOCAL_TEST_MODE !== 'true' ||
  process.env.DB_HOST !== 'database' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw Error('Exclusivo do Docker local isolado.');
const tag = 'OUTBOUND-' + crypto.randomBytes(8).toString('hex'),
  modelId = crypto.randomUUID(),
  phones = [],
  outboxIds = [];
const tools = require('../database/tools')({ dbcc, dbcc_ext: dbcc });
let checks = 0;
function ok(name) {
  checks++;
  console.info('OK:', name);
}
async function phone() {
  for (let i = 0; i < 10; i++) {
    const value = '550000' + String(crypto.randomInt(1000000, 9999999));
    const rows = await query(
      dbcc,
      'SELECT mobile FROM tab_atendein WHERE mobile=? UNION SELECT mobile FROM tab_filain WHERE mobile=? UNION SELECT mobile FROM tab_encerrain WHERE mobile=? UNION SELECT toid AS mobile FROM tab_logs WHERE toid=? UNION SELECT mobile FROM tab_ativo WHERE mobile=?',
      [value, value, value, value, value],
    );
    if (!rows.length) {
      phones.push(value);
      return value;
    }
  }
  throw Error('Não foi possível reservar telefone fictício.');
}
(async () => {
  const accounts = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../.local/accounts.json')),
  ).filter((a) => a.perfil === 3);
  const users = [];
  for (const a of accounts) {
    const [u] = await query(dbcc, 'SELECT id,nome FROM tab_usuarios WHERE usuario=?', [a.usuario]);
    users.push(u);
  }
  await query(
    dbcc,
    'INSERT INTO tab_templates(id,nome_template,codigo_template,texto_template) VALUES(?,?,?,?)',
    [modelId, tag, tag, 'Mensagem fictícia do teste transacional'],
  );
  const deps = {
    channel: { infraMobile: '5500000000000' },
    protocol: tools.getProtocol,
    sendTemplate: async (input, code) => {
      const result = await tools.sendExtensionTemplateMessageCustom(input, code);
      outboxIds.push(JSON.parse(result.body)[0].message_id);
      return result;
    },
  };
  const first = await phone();
  const results = await Promise.all(
    users.map((u) => startOutbound(dbcc, u, { mobile: first, template: tag }, deps)),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), ['200', '400']);
  const [active] = await query(dbcc, 'SELECT COUNT(*) AS n FROM tab_atendein WHERE mobile=?', [
    first,
  ]);
  assert.equal(Number(active.n), 1);
  ok('abertura concorrente produz somente um atendimento');
  const [logs] = await query(dbcc, 'SELECT COUNT(*) AS n FROM tab_logs WHERE toid=?', [first]);
  assert.equal(Number(logs.n), 1);
  ok('abertura concorrente não duplica histórico');
  const [conversation] = await query(dbcc, 'SELECT fkto FROM tab_atendein WHERE mobile=?', [first]);
  const owner = users.find((u) => u.id === conversation.fkto),
    other = users.find((u) => u.id !== conversation.fkto);
  const edit = {
    mobile: first,
    name: 'Contato fictício atualizado',
    codigoDoador: 'TESTE-TRANSACIONAL',
  };
  await require('../lib/conversations').editContact(dbcc, { ...owner, perfil: 3 }, edit);
  const [edited] = await query(dbcc, 'SELECT name,codigoDoador FROM tab_atendein WHERE mobile=?', [
    first,
  ]);
  assert.equal(edited.codigoDoador, edit.codigoDoador);
  ok('edição de contato confirma os dados na mesma sessão');
  await assert.rejects(
    require('../lib/conversations').editContact(dbcc, { ...other, perfil: 3 }, edit),
    { code: 'FORBIDDEN' },
  );
  ok('edição recusa responsável de outra carteira dentro da transação');
  const failure = await phone();
  await assert.rejects(
    startOutbound(
      dbcc,
      users[0],
      { mobile: failure, template: tag },
      {
        ...deps,
        sendTemplate: async (input, code) => {
          await deps.sendTemplate(input, code);
          throw Error('FALHA_CONTROLADA');
        },
      },
    ),
    /FALHA_CONTROLADA/,
  );
  const [absent] = await query(dbcc, 'SELECT COUNT(*) AS n FROM tab_atendein WHERE mobile=?', [
    failure,
  ]);
  assert.equal(Number(absent.n), 0);
  const pending = await query(dbcc, 'SELECT id FROM app_outbox WHERE payload LIKE ?', [
    '%' + failure + '%',
  ]);
  assert.equal(pending.length, 0);
  ok('falha após enfileirar desfaz atendimento e intenção');
  const mailing = await phone();
  await query(
    dbcc,
    'INSERT INTO tab_ativo(id,filename,nome,mobile,cpf,codigo_template) VALUES(?,?,?,?,?,?)',
    [tag, tag, 'Contato fictício transacional', mailing, '', tag],
  );
  const result = await startOutbound(
    dbcc,
    users[1],
    { mobile: mailing },
    { ...deps, mailing: true },
  );
  assert.equal(result.status, '200');
  const [row] = await query(dbcc, 'SELECT status FROM tab_ativo WHERE id=?', [tag]);
  assert.equal(Number(row.status), 1);
  ok('mailing confirma consumo junto com atendimento e intenção');
  assert.equal(
    (await startOutbound(dbcc, users[1], { mobile: mailing }, { ...deps, mailing: true })).status,
    '400',
  );
  ok('repetição não inicia outro atendimento');
  const outs = await query(dbcc, 'SELECT state FROM app_outbox WHERE id IN (?)', [outboxIds]);
  assert.equal(outs.length, 2);
  assert.ok(outs.every((r) => r.state === 'pending'));
  ok('todas as intenções permanecem pendentes sem envio externo');
  console.info(checks + ' verificações transacionais reais aprovadas.');
})()
  .catch((error) => {
    console.error('FALHA:', error.code || error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (phones.length) {
      for (const table of ['tab_logs', 'tab_atendein', 'tab_encerrain', 'tab_filain'])
        await query(
          dbcc,
          'DELETE FROM ' +
            table +
            ' WHERE ' +
            (table === 'tab_logs' ? 'toid' : 'mobile') +
            ' IN (?)',
          [phones],
        );
    }
    await clearFixtureOutbox(dbcc, { outboxIds });
    await query(dbcc, 'DELETE FROM tab_ativo WHERE id=?', [tag]);
    await query(dbcc, 'DELETE FROM tab_templates WHERE id=?', [modelId]);
    await end();
  });
