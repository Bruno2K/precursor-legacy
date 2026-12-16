'use strict';
require('dotenv').config();
const { clinic, team, localQueueNames } = require('./fixtures/clinica-demo.cjs');
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
const { hashPassword } = require('../lib/security'),
  { query, transaction } = require('../lib/db'),
  { dbcc, end } = require('../database/dbcc');
if (
  !(
    (process.env.DB_HOST === '127.0.0.1' && process.env.DB_PORT === '33087') ||
    (process.env.LOCAL_DOCKER === 'true' &&
      process.env.LOCAL_TEST_MODE === 'true' &&
      process.env.DB_HOST === 'database' &&
      process.env.DB_PORT === '3306')
  ) ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw Error('Este utilitário é exclusivo do ambiente local.');
const directory = path.resolve(__dirname, '../.local');
fs.mkdirSync(directory, { recursive: true });
const accessFile = path.join(directory, 'accounts.json');
const accounts = fs.existsSync(accessFile)
  ? JSON.parse(fs.readFileSync(accessFile, 'utf8'))
  : [
      {
        id: '00000000-0000-4000-8000-000000000001',
        usuario: 'gestor.local',
        nome: team.manager,
        perfil: 1,
      },
      {
        id: '00000000-0000-4000-8000-000000000002',
        usuario: 'atendente1.local',
        nome: team.receptionA,
        perfil: 3,
      },
      {
        id: '00000000-0000-4000-8000-000000000003',
        usuario: 'atendente2.local',
        nome: team.receptionB,
        perfil: 3,
      },
    ].map((a) => ({ ...a, password: crypto.randomBytes(12).toString('base64url') }));
(async () => {
  const hashes = await Promise.all(accounts.map((a) => hashPassword(a.password)));
  await transaction(dbcc, async (conn) => {
    if (process.argv.includes('--reset')) {
      for (const table of ['tab_filain', 'tab_atendein', 'tab_encerrain']) {
        const [row] = await query(
          conn,
          'SELECT COUNT(*) AS n FROM ' +
            table +
            " WHERE CAST(mobile AS CHAR) NOT LIKE '550000000000%'",
        );
        if (Number(row.n))
          throw Error('Reset recusado: há contatos diferentes das fixtures locais.');
      }
      for (const table of [
        'tab_logs',
        'tab_filain',
        'tab_atendein',
        'tab_encerrain',
        'app_inbox',
        'app_receipts',
        'app_response_messages',
        'app_response_intakes',
        'app_outbox',
        'app_audit',
        'app_sessions',
      ])
        await query(conn, 'DELETE FROM ' + table);
    }
    for (let i = 0; i < accounts.length; i++) {
      const a = accounts[i];
      await query(
        conn,
        'INSERT IGNORE INTO tab_usuarios (id,perfil,nome,usuario,senha) VALUES (?,?,?,?,?)',
        [a.id, a.perfil, a.nome, a.usuario, hashes[i]],
      );
    }
    for (const [id, descricao, pedido] of [
      [1, 'Recepção — solicitação atendida', 0],
      [2, 'Recepção — retorno pendente', 0],
      [3, 'Recepção — horário informado', 1],
    ])
      await query(conn, 'INSERT IGNORE INTO tab_statusen (id,descricao,pedido) VALUES (?,?,?)', [
        id,
        descricao,
        pedido,
      ]);
    for (const [index, name] of localQueueNames.entries()) {
      const i = index + 1;
      const number = '550000000000' + i;
      await query(
        conn,
        'INSERT IGNORE INTO tab_filain (mobile,name,sessionBotCcs,protocolo,origem) SELECT ?,?,?,?,? FROM DUAL WHERE NOT EXISTS(SELECT 1 FROM tab_atendein WHERE mobile=?) AND NOT EXISTS(SELECT 1 FROM tab_encerrain WHERE mobile=?)',
        [
          number,
          name,
          '10000000-0000-4000-8000-' + String(i).padStart(12, '0'),
          'LOCAL-TESTE-' + i,
          'local',
          number,
          number,
        ],
      );
    }
    await query(
      conn,
      'INSERT IGNORE INTO tab_templates (id,nome_template,codigo_template,texto_template) VALUES (?,?,?,?)',
      [
        'local-template',
        'Recepção odontológica — horários',
        'LOCAL_TESTE',
        'Olá! Aqui é a recepção da ' + clinic + '. Podemos conferir os horários disponíveis.',
      ],
    );
    await query(conn, 'INSERT IGNORE INTO tab_treinamento (id,training) VALUES (?,?)', [
      'c102ba05-422c-11ea-8db1-000c290cc03d',
      'false',
    ]);
  });
  fs.writeFileSync(accessFile, JSON.stringify(accounts, null, 2));
  fs.writeFileSync(
    path.join(directory, 'ACESSO.md'),
    '# Acesso ao teste local\n\n' +
      clinic +
      ' · demonstração\n\nSomente dados fictícios. Envios ao provedor desligados.\n\nGestão: http://localhost:8085/supervisor/\n\nAtendimento: http://localhost:8085/atendente/\n\n' +
      accounts
        .map((a) => 'Usuário: `' + a.usuario + '` — senha: `' + a.password + '`')
        .join('\n\n') +
      '\n\nUse perfis diferentes do navegador ou uma janela anônima para testar dois usuários simultaneamente.\n',
  );
  console.info(
    'Três contas de teste e contatos fictícios criados. Acessos em .local/ACESSO.md, fora do Git.',
  );
})()
  .catch((e) => {
    console.error(e.code || e.message);
    process.exitCode = 1;
  })
  .finally(end);
