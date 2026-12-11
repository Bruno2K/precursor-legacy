'use strict';
const { clearFixtureOutbox } = require('./fixture-outbox-cleanup.cjs');
const assert = require('node:assert/strict'),
  crypto = require('node:crypto'),
  { dbcc, end } = require('../database/dbcc'),
  { query, transaction } = require('../lib/db'),
  a = require('../lib/availability'),
  { processIncoming } = require('../lib/messaging');
if (
  process.env.LOCAL_DOCKER !== 'true' ||
  process.env.LOCAL_TEST_MODE !== 'true' ||
  process.env.DB_DATABASE !== 'larmaria_local' ||
  process.env.ENABLE_PROVIDER_SENDS !== 'false'
)
  throw Error('Teste exclusivo do Docker local isolado.');
const mobile = '5500000999999',
  ids = [crypto.randomUUID(), crypto.randomUUID()];
let backup,
  legacy,
  saved,
  session,
  ready = false;
const oldEndpoint = process.env.OTIMA_TEXT_URL;
(async () => {
  assert.equal(
    (
      await query(
        dbcc,
        'SELECT mobile FROM tab_filain WHERE mobile=? UNION SELECT mobile FROM tab_atendein WHERE mobile=?',
        [mobile, mobile],
      )
    ).length,
    0,
    'A fixture de telefone já existe.',
  );
  backup = await query(dbcc, 'SELECT training FROM tab_treinamento WHERE id=?', [a.CONFIG_ID]);
  legacy = await query(dbcc, 'SELECT training FROM tab_treinamento WHERE id=?', [
    'c102ba05-422c-11ea-8db1-000c290cc03d',
  ]);
  ready = true;
  const original = await a.read(dbcc),
    settings = a.defaults();
  settings.manual.enabled = true;
  settings.manual.message = 'Mensagem fictícia de ausência para teste local.';
  saved = await a.save(dbcc, settings, original.revision);
  assert.equal((await a.read(dbcc)).settings.manual.message, settings.manual.message);
  await assert.rejects(a.save(dbcc, settings, original.revision), { code: 'CONFLICT' });
  process.env.OTIMA_TEXT_URL ||= 'https://provider.example/local-test';
  for (const id of ids)
    await query(dbcc, 'INSERT INTO tab_waboxappin SET ?', [
      {
        id,
        host: 'local-test',
        message_uid: id,
        message_dtm: String(Math.floor(Date.now() / 1000)),
        contact_uid: mobile,
        contact_name: 'Contato fictício de ausência',
        contact_type: 'User',
        message_dir: 'i',
        message_type: 'chat',
        body_text: 'Teste local',
        serialized: id,
        status: 0,
      },
    ]);
  for (let tries = 0; tries < 5; tries++) {
    await processIncoming(dbcc, async () => {});
    const states = await query(dbcc, 'SELECT status FROM tab_waboxappin WHERE id IN (?)', [ids]);
    if (states.every((r) => r.status === 1)) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const [queued] = await query(dbcc, 'SELECT sessionBotCcs FROM tab_filain WHERE mobile=?', [
    mobile,
  ]);
  assert.ok(queued);
  session = queued.sessionBotCcs;
  const logs = await query(dbcc, 'SELECT id,msgdir,msgtext,ack FROM tab_logs WHERE sessionid=?', [
    session,
  ]);
  assert.equal(logs.filter((r) => r.msgdir === 'i').length, 2);
  const replies = logs.filter((r) => r.msgdir === 'o');
  assert.equal(replies.length, 1);
  assert.equal(replies[0].msgtext, settings.manual.message);
  const jobs = await query(dbcc, 'SELECT state FROM app_outbox WHERE id=?', [replies[0].id]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].state, 'pending');
  assert.equal(process.env.ENABLE_PROVIDER_SENDS, 'false');
  console.log(
    'Disponibilidade: persistência e revisão concorrente; entrada e fila; duas mensagens recebidas; uma resposta automática e um item pendente na outbox; nenhum envio externo. 8 verificações aprovadas.',
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (ready) {
        const [queued] = await query(dbcc, 'SELECT sessionBotCcs FROM tab_filain WHERE mobile=?', [
          mobile,
        ]);
        session ||= queued?.sessionBotCcs;
        if (session) {
          await clearFixtureOutbox(dbcc, { sessionIds: [session], queueIds: [session] });
          await query(dbcc, 'DELETE FROM tab_logs WHERE sessionid=?', [session]);
          await query(dbcc, 'DELETE FROM tab_filain WHERE mobile=?', [mobile]);
        }
        await query(dbcc, 'DELETE FROM tab_waboxappin WHERE id IN (?)', [ids]);
        await transaction(dbcc, async (conn) => {
          const current = await a.read(conn);
          if (saved && current.revision === saved.revision) {
            await query(conn, 'DELETE FROM app_response_calendars WHERE revision=?', [
              saved.revision,
            ]);
            await query(conn, 'DELETE FROM tab_treinamento WHERE id=?', [a.CONFIG_ID]);
            for (const row of backup)
              await query(conn, 'INSERT INTO tab_treinamento (id,training) VALUES (?,?)', [
                a.CONFIG_ID,
                row.training,
              ]);
            if (legacy.length)
              await query(conn, 'UPDATE tab_treinamento SET training=? WHERE id=?', [
                legacy[0].training,
                'c102ba05-422c-11ea-8db1-000c290cc03d',
              ]);
          }
        });
      }
    } catch (e) {
      console.error('Falha ao limpar fixture de ausência:', e.message);
      process.exitCode = 1;
    }
    if (oldEndpoint === undefined) delete process.env.OTIMA_TEXT_URL;
    else process.env.OTIMA_TEXT_URL = oldEndpoint;
    await end();
  });
