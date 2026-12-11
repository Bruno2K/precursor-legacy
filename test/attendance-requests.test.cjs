'use strict';
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { query } = require('../src/platform/database');
const { tokenHash } = require('../src/platform/security');
const migrationRunner = require('../database/migration-runner');
const requests = require('../src/modules/attendance-requests');

test('solicitações recusam triagem incompleta, revisão inválida e acesso de operador à fila encerrada', async () => {
  const db = { getConnection: () => assert.fail('Não deve consultar o banco.') };
  const actor = { id: randomUUID(), perfil: 3 };
  await assert.rejects(
    requests.create(db, actor, randomUUID(), {
      operationId: randomUUID(),
      intent: 'question',
    }),
    { code: 'VALIDATION' },
  );
  await assert.rejects(
    requests.update(db, actor, randomUUID(), randomUUID(), {
      revision: '1',
      nextAction: 'follow_up',
    }),
    { code: 'VALIDATION' },
  );
  await assert.rejects(requests.pendingClosed(db, actor), { code: 'FORBIDDEN' });
});

const fixturePort = Number(process.env.PREC103_MARIADB_PORT || 0);
test(
  'PREC-103/104: MariaDB 11.8, HTTP, transferência e encerramento pelo Socket.IO',
  { skip: !fixturePort && 'Use um banco MariaDB local, descartável e vazio.' },
  async (t) => {
    const mysql = require('mysql');
    const config = {
      host: '127.0.0.1',
      port: fixturePort,
      database: 'prec102_fixture',
      user: 'prec102_fixture',
      password: 'prec102-local-test',
      charset: 'utf8mb4',
      multipleStatements: true,
    };
    const db = mysql.createPool(config);
    const ddl = mysql.createConnection(config);
    const end = (connection) =>
      new Promise((resolve, reject) => connection.end((err) => (err ? reject(err) : resolve())));
    t.after(() => end(ddl));
    assert.deepEqual(await query(ddl, 'SHOW TABLES'), []);
    const databaseDir = path.resolve(__dirname, '../database');
    const all = migrationRunner.loadMigrations(path.join(databaseDir, 'migrations'));
    const through007 = all.filter(({ filename }) => filename <= '007_attendance_requests.sql');
    const previous = through007.slice(0, -1);
    const newest = through007.at(-1);
    await query(ddl, readFileSync(path.join(databaseDir, 'schema.sql'), 'utf8'));
    await migrationRunner.migrate(ddl, previous);
    const oldJournal = await migrationRunner.history(ddl);
    assert.deepEqual(await migrationRunner.migrate(ddl, through007), [newest.filename]);
    const journal = await migrationRunner.history(ddl);
    assert.deepEqual(journal.slice(0, -1), oldJournal);
    assert.equal(journal.at(-1).checksum, newest.checksum);
    assert.deepEqual(await migrationRunner.migrate(ddl, through007), []);
    await assert.rejects(
      migrationRunner.migrate(ddl, [...previous, { ...newest, checksum: '0'.repeat(64) }]),
      /Checksum alterado: 007/,
    );

    async function account(perfil) {
      const id = randomUUID();
      const token = randomBytes(32).toString('hex');
      await query(
        db,
        'INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES (?,?,?,?,?)',
        [id, 'Usuário sintético', id.slice(0, 20), 'fixture-unused-password', perfil],
      );
      await query(
        db,
        'INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))',
        [tokenHash(token), id],
      );
      return { id, cookie: 'lm_session=' + token };
    }
    const [owner, nextOwner, unrelated, supervisor] = await Promise.all([
      account(3),
      account(3),
      account(3),
      account(2),
    ]);
    const sessionId = randomUUID();
    const sourcePhone = '10000111';
    await query(db, 'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname) VALUES (?,?,?,?)', [
      sessionId,
      sourcePhone,
      owner.id,
      'Operador sintético',
    ]);
    const { insertId: closedStatus } = await query(
      db,
      'INSERT INTO tab_statusen (descricao) VALUES (?)',
      ['Fechamento sintético'],
    );

    const envBackup = process.env.ALLOWED_ORIGINS;
    const { server, io } = require('../app').createRuntime({ database: db });
    // Only the HTTP/Socket transport runs. No worker or provider starts.
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    const sockets = [];
    t.after(async () => {
      if (envBackup === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = envBackup;
      for (const socket of sockets) socket.close();
      await new Promise((resolve) => io.close(resolve));
      await end(db);
    });
    async function http(actor, method, url, data, requestOrigin = origin) {
      const response = await fetch(origin + url, {
        method,
        headers: {
          Origin: requestOrigin,
          ...(actor ? { Cookie: actor.cookie } : {}),
          ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      return {
        code: response.status,
        body: await response.json(),
        cache: response.headers.get('cache-control'),
      };
    }
    const session = '/api/conversations/' + sessionId;
    const queue = session + '/requests';
    const closedQueue = '/api/attendance-requests/pending-closed';
    const contextRoute = session + '/patient-contexts';
    const selection = {
      contextId: randomUUID(),
      displayName: 'Paciente de teste A',
      expectedMobile: sourcePhone,
      reviewed: true,
      relationship: 'self',
    };
    assert.equal((await http(null, 'GET', queue)).code, 401);
    assert.equal((await http(unrelated, 'GET', queue)).code, 403);
    assert.equal((await http(owner, 'GET', closedQueue)).code, 403);
    const reviewQueue = '/api/attendance-requests/review';
    assert.equal((await http(owner, 'GET', reviewQueue)).code, 403);
    assert.equal((await http(unrelated, 'GET', contextRoute)).code, 403);
    assert.equal((await http(owner, 'POST', contextRoute, selection)).code, 403);
    assert.equal(
      (await http(supervisor, 'POST', contextRoute, selection, 'https://fixture.invalid')).code,
      403,
    );
    const contextA = await http(supervisor, 'POST', contextRoute, selection);
    assert.equal(contextA.code, 200);
    const contextB = await http(supervisor, 'POST', contextRoute, {
      ...selection,
      contextId: randomUUID(),
      displayName: 'Paciente de teste B',
      relationship: 'representative',
    });
    assert.equal(contextB.code, 200);
    assert.notEqual(contextA.body.patientId, contextB.body.patientId);
    const choices = (await http(owner, 'GET', contextRoute)).body;
    assert.deepEqual(
      new Set(choices.contextIds),
      new Set([contextA.body.contextId, contextB.body.contextId]),
    );
    assert.equal(choices.review, null);
    assert.doesNotMatch(JSON.stringify(choices), /displayName|patientId|10000111/);
    assert.equal(
      (await http(unrelated, 'GET', contextRoute + '/' + selection.contextId)).code,
      403,
    );
    assert.equal(
      (await http(owner, 'GET', contextRoute + '/' + selection.contextId)).body.status,
      'verified',
    );

    const first = {
      operationId: randomUUID(),
      intent: 'first_appointment',
      contextId: selection.contextId,
    };
    const [firstResponse, retry] = await Promise.all([
      http(owner, 'POST', queue, first),
      http(owner, 'POST', queue, first),
    ]);
    assert.equal(firstResponse.code, 200);
    assert.equal(retry.code, 200);
    assert.equal(retry.body.id, firstResponse.body.id);
    assert.equal(firstResponse.cache, 'no-store');
    const pathA = queue + '/' + firstResponse.body.id;
    const second = { ...first, operationId: randomUUID(), contextId: contextB.body.contextId };
    assert.equal(
      (await http(owner, 'POST', queue, { ...second, operationId: first.operationId })).code,
      409,
    );
    const resultB = await http(owner, 'POST', queue, second);
    assert.equal(resultB.code, 200);
    assert.notEqual(resultB.body.id, firstResponse.body.id);
    const otherWork = await http(owner, 'POST', queue, { ...first, operationId: randomUUID() });
    assert.equal(otherWork.code, 200);
    assert.notEqual(otherWork.body.id, firstResponse.body.id);
    const pathB = queue + '/' + resultB.body.id;

    const manual = await http(owner, 'POST', queue, {
      operationId: randomUUID(),
      intent: 'human_handoff',
      reviewReason: 'identity_unconfirmed',
    });
    assert.equal(manual.body.identityStatus, 'manual_review');
    assert.equal(manual.body.nextAction, 'review_identity');
    assert.equal(manual.body.contextId, null);
    const manualPath = queue + '/' + manual.body.id;
    const review = (await http(supervisor, 'GET', reviewQueue)).body;
    assert.equal(review.requests.length, 1);
    assert.equal(review.requests[0].id, manual.body.id);
    assert.equal(review.requests[0].nextAction, 'review_identity');
    assert.equal(review.requests[0].responsibleId, owner.id);
    assert.doesNotMatch(JSON.stringify(review), /displayName|patientId|10000111/);
    assert.equal(
      (await http(owner, 'PATCH', manualPath, { revision: 1, nextAction: 'work_request' })).code,
      409,
    );
    assert.equal(
      (
        await http(owner, 'PATCH', manualPath, {
          revision: 1,
          nextAction: 'work_request',
          contextId: selection.contextId,
        })
      ).code,
      403,
    );
    assert.equal(
      (
        await http(supervisor, 'PATCH', manualPath, {
          revision: 1,
          nextAction: 'work_request',
          contextId: selection.contextId,
        })
      ).body.reviewReason,
      null,
    );
    const items = (await http(owner, 'GET', queue)).body.requests;
    assert.equal(items.length, 4);
    assert.ok(
      items.every((item) => !Object.hasOwn(item, 'contextId') && !Object.hasOwn(item, 'intent')),
    );
    assert.doesNotMatch(JSON.stringify(items), /Paciente|10000111/);
    assert.equal(
      (await http(unrelated, 'PATCH', pathA, { revision: 1, nextAction: 'follow_up' })).code,
      403,
    );

    async function connect(actor) {
      const client = require('socket.io-client').io(origin, {
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        extraHeaders: { Origin: origin, Cookie: actor.cookie },
      });
      sockets.push(client);
      await new Promise((resolve, reject) => {
        client.once('connect', resolve);
        client.once('connect_error', reject);
      });
      return client;
    }
    const [ownerSocket, nextSocket, unrelatedSocket, supervisorSocket] = await Promise.all([
      connect(owner),
      connect(nextOwner),
      connect(unrelated),
      connect(supervisor),
    ]);
    const broadcastToUnrelated = [];
    unrelatedSocket.onAny((event, ...payload) => broadcastToUnrelated.push([event, payload]));
    const emit = (socket, event, data) => socket.timeout(3000).emitWithAck(event, data);
    assert.equal(
      (
        await emit(unrelatedSocket, 'bi-transferagent', {
          mobile: sourcePhone,
          fkid: nextOwner.id,
        })
      ).code,
      'FORBIDDEN',
    );
    assert.equal(
      (
        await emit(ownerSocket, 'bi-transferagent', {
          mobile: sourcePhone,
          fkid: nextOwner.id,
        })
      ).ok,
      true,
    );
    assert.equal(
      (await http(owner, 'PATCH', pathA, { revision: 1, nextAction: 'follow_up' })).code,
      403,
    );
    assert.equal((await http(owner, 'GET', queue)).code, 403);
    assert.equal((await http(owner, 'GET', contextRoute + '/' + selection.contextId)).code, 403);
    assert.equal((await http(supervisor, 'GET', pathA)).body.responsibleId, nextOwner.id);
    assert.equal((await http(nextOwner, 'GET', pathA)).body.nextAction, 'work_request');
    const competing = await Promise.all([
      http(nextOwner, 'PATCH', pathA, { revision: 1, nextAction: 'follow_up' }),
      http(nextOwner, 'PATCH', pathA, { revision: 1, nextAction: 'human_handoff' }),
    ]);
    assert.deepEqual(competing.map(({ code }) => code).sort(), [200, 409]);
    const winner = competing.find(({ code }) => code === 200).body;
    assert.equal(winner.revision, 2);

    const correction = await http(
      supervisor,
      'POST',
      contextRoute + '/' + contextB.body.contextId + '/contact-correction',
      {
        contactLinkId: contextB.body.contactLinkId,
        replacementMobile: '10000122',
        relationship: 'representative',
        reviewed: true,
      },
    );
    assert.equal(correction.code, 200);
    const staleRequest = await http(nextOwner, 'GET', pathB);
    assert.equal(staleRequest.body.identityStatus, 'review_required');
    assert.ok(!Object.hasOwn(staleRequest.body, 'contextId'));
    assert.ok(!Object.hasOwn(staleRequest.body, 'intent'));
    assert.equal(
      (await http(nextOwner, 'PATCH', pathB, { revision: 1, outcome: 'handled' })).code,
      409,
    );
    assert.equal(
      (await http(supervisor, 'PATCH', pathB, { revision: 1, outcome: 'withdrawn' })).body.state,
      'cancelled',
    );

    assert.equal(
      (await emit(ownerSocket, 'bi-close_chat', { mobile: sourcePhone, status: closedStatus }))
        .code,
      'FORBIDDEN',
    );
    assert.equal(
      (
        await emit(nextSocket, 'bi-close_chat_super', {
          sessionid: sessionId,
          status: closedStatus,
        })
      ).code,
      'FORBIDDEN',
    );
    assert.equal(
      (
        await emit(supervisorSocket, 'bi-close_chat_super', {
          sessionid: sessionId,
          status: closedStatus,
        })
      ).ok,
      true,
    );
    assert.equal((await http(nextOwner, 'GET', pathA)).code, 403);
    assert.equal(
      (await http(nextOwner, 'PATCH', pathA, { revision: 2, outcome: 'handled' })).code,
      403,
    );
    assert.equal((await http(supervisor, 'POST', queue, first)).code, 403);
    const closed = await http(supervisor, 'GET', closedQueue);
    assert.equal(closed.code, 200);
    const pending = closed.body.requests.find(({ id }) => id === firstResponse.body.id);
    assert.equal(pending.nextAction, winner.nextAction);
    assert.equal(pending.responsibleId, null);
    assert.equal(pending.state, 'open');
    const afterClose = (await http(supervisor, 'GET', reviewQueue)).body;
    assert.ok(afterClose.requests.some((row) => row.id === pending.id && row.conversationClosed));
    assert.equal(
      (await http(supervisor, 'PATCH', pathA, { revision: 2, outcome: 'handled' })).body.state,
      'resolved',
    );
    assert.ok(
      !(await http(supervisor, 'GET', closedQueue)).body.requests.some(
        ({ id }) => id === pending.id,
      ),
    );
    assert.ok(broadcastToUnrelated.every(([event]) => event === 'operation_error'));

    const newSession = randomUUID();
    await query(db, 'INSERT INTO tab_atendein (sessionid,mobile,fkto,fkname) VALUES (?,?,?,?)', [
      newSession,
      sourcePhone,
      nextOwner.id,
      'Operador sintético',
    ]);
    const newContextRoute = '/api/conversations/' + newSession + '/patient-contexts';
    const newContext = await http(supervisor, 'POST', newContextRoute, {
      contextId: randomUUID(),
      patientId: contextA.body.patientId,
      expectedMobile: sourcePhone,
      reviewed: true,
      relationship: 'self',
    });
    assert.equal(newContext.body.contactLinkId, contextA.body.contactLinkId);
    assert.equal(
      (
        await http(
          supervisor,
          'POST',
          newContextRoute + '/' + newContext.body.contextId + '/contact-correction',
          {
            reviewed: true,
            contactLinkId: newContext.body.contactLinkId,
            replacementMobile: null,
          },
        )
      ).code,
      200,
    );
    assert.equal(
      (
        await http(supervisor, 'PATCH', manualPath, {
          revision: 2,
          outcome: 'handled',
        })
      ).code,
      409,
    );
    const revokedPending = (await http(supervisor, 'GET', closedQueue)).body.requests.find(
      ({ id }) => id === manual.body.id,
    );
    assert.equal(revokedPending.nextAction, 'review_identity');
    assert.equal(revokedPending.revision, 2);

    const audit = await query(db, 'SELECT actor_id,action,resource_id,created_at FROM app_audit');
    for (const [action, actor, id] of [
      ['conversation_patient.resolved', supervisor, selection.contextId],
      ['conversation_patient.read', owner, selection.contextId],
      ['patient_contact.corrected', supervisor, contextB.body.contactLinkId],
      ['conversation.transferred', owner, sessionId],
      ['conversation.closed', supervisor, sessionId],
      ['attendance_request.read', nextOwner, pending.id],
      ['attendance_request.updated', supervisor, pending.id],
    ])
      assert.ok(
        audit.some(
          (row) =>
            row.action === action &&
            row.actor_id === actor.id &&
            row.resource_id === id &&
            row.created_at,
        ),
        action,
      );
    assert.doesNotMatch(JSON.stringify(audit), /10000111|10000122|Paciente de teste/);
  },
);
