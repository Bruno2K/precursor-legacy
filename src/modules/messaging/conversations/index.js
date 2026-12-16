'use strict';
const { createFromIntake } = require('../../attendance-requests');
const { requestReason } = require('../journeys/engine');
const { intents: journeyIntents } = require('../journeys/graph');
const { metric, nowMs, assertIntakeChannel } = require('../journeys/repository');
const { claimIntake, observeMessage } = require('../response-observation');
const crypto = require('crypto');
const { transaction, query } = require('../../../platform/database');
const { fail, isSupervisor } = require('../../../platform/security');
const { intakeScope, intakeKey } = require('./intake');
const { checkEffective } = require('../../access');
async function claim(db, user, priority = false, selection) {
  return transaction(db, async (conn) => {
    const [operator] = await query(
      conn,
      'SELECT * FROM tab_usuarios WHERE id=? AND status=1 FOR UPDATE',
      [user.id],
    );
    if (
      !operator ||
      !Number(operator.userLock) ||
      operator.work_absent ||
      String(operator.bloqueado).toLowerCase() === 'sim' ||
      (selection && Number(operator.perfil) !== 3)
    )
      throw fail('FORBIDDEN', 'Fila bloqueada para este usuário');
    if (Number(operator.perfil) === 3)
      await checkEffective(
        conn,
        operator,
        'work.claim',
        {},
        'A fila de entrada saiu do seu acesso.',
      );
    const [capacity] = await query(
      conn,
      'SELECT COUNT(*) AS total FROM tab_atendein WHERE fkto=?',
      [user.id],
    );
    if (Number(capacity.total) >= Number(process.env.MAX_ACTIVE_CONVERSATIONS || 40))
      return { limit: true };
    const [row] = await query(
      conn,
      `SELECT q.* FROM tab_filain q WHERE q.status=? AND ${intakeScope}
         ${selection ? 'AND q.mobile=?' : ''} ORDER BY q.dtin,q.mobile LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [
        priority ? 7 : 1,
        user.id,
        Number(process.env.MAX_ACTIVE_CONVERSATIONS || 40),
        ...(selection ? [selection.mobile] : []),
      ],
    );
    if (selection && (!row || intakeKey(row) !== selection.key))
      throw fail('CONFLICT', 'Esta entrada já foi assumida ou saiu da fila.');
    if (!row) return { empty: true };
    return promoteIntake(conn, user, row, !!selection);
  });
}
async function promoteIntake(conn, user, row, audit, teamId = null) {
  const [existing] = await query(
    conn,
    'SELECT sessionid FROM tab_atendein WHERE mobile=? FOR UPDATE',
    [row.mobile],
  );
  if (existing) throw fail('CONFLICT', 'Contato já em atendimento');
  const [last] = await query(
    conn,
    'SELECT name,codigoDoador FROM tab_encerrain WHERE mobile=? ORDER BY dten DESC LIMIT 1',
    [row.mobile],
  );
  const sessionid = crypto.randomUUID();
  await query(
    conn,
    `INSERT INTO tab_atendein (sessionid,mobile,dtin,name,account,photo,fkto,fkname,sessionBot,sessionBotCcs,origem,optAtendimento,optValue,protocolo,codigoDoador)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      sessionid,
      row.mobile,
      row.dtin,
      (last && last.name) || row.name || '',
      row.account,
      row.photo,
      user.id,
      user.nome,
      row.sessionBot,
      row.sessionBotCcs,
      row.origem,
      row.optAtendimento,
      row.optValue,
      row.protocolo,
      (last && last.codigoDoador) || '',
    ],
  );
  if (teamId)
    await query(conn, 'UPDATE tab_atendein SET work_team_id=? WHERE sessionid=?', [
      teamId,
      sessionid,
    ]);
  await claimIntake(conn, row.sessionBotCcs, sessionid);
  const [journey] = await query(
    conn,
    'SELECT * FROM app_journey_sessions WHERE queue_id=? FOR UPDATE',
    [row.sessionBotCcs],
  );
  if (journey?.state === 'human') {
    if (journey.sector && !teamId) {
      const [member] = await query(
        conn,
        'SELECT 1 FROM app_journey_sectors WHERE scope=? AND name=? AND operator_id=?',
        [journey.scope, journey.sector, user.id],
      );
      if (!member) {
        await metric(conn, journey, 'fallback', 'sector_unavailable');
        await query(
          conn,
          "UPDATE app_journey_sessions SET sector=NULL,reason='sector_unavailable' WHERE queue_id=?",
          [journey.queue_id],
        );
        await query(conn, "UPDATE tab_atendein SET optValue='Recepção geral' WHERE sessionid=?", [
          sessionid,
        ]);
      }
    }
    await createFromIntake(
      conn,
      { sessionid, fkto: user.id, closed: false },
      {
        operationId: journey.queue_id,
        // The journey keeps its custom intent; requests use the existing administrative categories.
        intent: journeyIntents.includes(journey.intent) ? journey.intent : 'question',
        reviewReason: requestReason(journey.reason, journey.intent),
      },
    );
    await query(
      conn,
      `UPDATE app_journey_sessions SET claimed_session=?,first_claim_ms=COALESCE(first_claim_ms,${nowMs}) WHERE queue_id=?`,
      [sessionid, journey.queue_id],
    );
  }
  await query(conn, 'DELETE FROM tab_filain WHERE mobile=?', [row.mobile]);
  if (audit)
    await query(
      conn,
      "INSERT INTO app_team_work_events (actor_id,operation_id,session_id,action,to_team_id) VALUES (?,?,?,'claim',?)",
      [user.id, crypto.randomUUID(), sessionid, teamId],
    );
  return {
    limit: false,
    sessionid,
    mobile: row.mobile,
    name: (last && last.name) || row.name || '',
    protocol: row.protocolo,
  };
}

async function close(db, user, payload, supervisor = false) {
  if (supervisor && !isSupervisor(user)) throw fail('FORBIDDEN');
  return transaction(db, async (conn) => {
    const bySession =
      supervisor && typeof payload.sessionid === 'string' && payload.sessionid.length <= 36;
    const [row] = await query(
      conn,
      'SELECT * FROM tab_atendein WHERE ' + (bySession ? 'sessionid' : 'mobile') + '=? FOR UPDATE',
      [bySession ? payload.sessionid : payload.mobile],
    );
    if (!row) throw fail('CONFLICT', 'Atendimento não está mais ativo');
    if (row.work_revision > 0 && !row.fkto)
      throw fail('CONFLICT', 'O atendimento aguarda tomada pela equipe.');
    if (!supervisor && row.fkto !== user.id) throw fail('FORBIDDEN');
    const [status] = await query(conn, 'SELECT id FROM tab_statusen WHERE id=? AND status=1', [
      payload.status,
    ]);
    if (!status) throw fail('VALIDATION', 'Motivo de encerramento inválido');
    const fields = [
      'sessionid',
      'mobile',
      'dtin',
      'dtat',
      'name',
      'account',
      'photo',
      'fkto',
      'fkname',
      'transfer',
      'sessionBot',
      'origem',
      'sessionBotCcs',
      'optAtendimento',
      'optValue',
      'atendir',
    ];
    const record = Object.fromEntries(
      fields.map((key) => [key, row[key] === undefined ? null : row[key]]),
    );
    Object.assign(record, {
      status: status.id,
      codigoDoador: String(payload.codigoDoador || row.codigoDoador || '').slice(0, 250),
      protocolo: row.protocolo,
      banco: String(payload.banco || '').slice(0, 250),
    });
    await query(conn, 'INSERT INTO tab_encerrain SET ?', [record]);
    await query(conn, 'DELETE FROM tab_atendein WHERE sessionid=?', [row.sessionid]);
    await query(conn, 'UPDATE tab_logs SET stread=1 WHERE sessionid=? AND stread=0', [
      row.sessionid,
    ]);
    await query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
      user.id,
      'conversation.closed',
      row.sessionid,
    ]);
    return row;
  });
}
async function sendWelcome(db, user, input, send) {
  return transaction(db, async (conn) => {
    const [row] = await query(conn, 'SELECT * FROM tab_atendein WHERE mobile=? FOR UPDATE', [
      input.mobile,
    ]);
    if ((row?.work_revision > 0 && !row.fkto) || (!isSupervisor(user) && row?.fkto !== user.id))
      throw fail('FORBIDDEN');
    return send({
      dbConn: conn,
      id: input.mobile + '@c.us',
      msg: '',
      media: 'chat',
      clientMessageId: input.clientMessageId,
    });
  });
}
async function sendText(db, user, payload) {
  const { enqueue } = require('../delivery/index');
  const { isSupervisor, text, mobile } = require('../../../platform/security');
  const message = text(payload.message),
    number = mobile(payload.mobile);
  if (!message.trim() || !/^[-a-zA-Z0-9_]{16,64}$/.test(payload.clientMessageId || ''))
    throw fail('VALIDATION', 'Identificador da mensagem inválido');
  return transaction(db, async (conn) => {
    const [row] = await query(conn, 'SELECT * FROM tab_atendein WHERE mobile=? FOR UPDATE', [
      number,
    ]);
    if (!row) throw fail('CONFLICT', 'Atendimento não está mais ativo');
    if ((row.work_revision > 0 && !row.fkto) || (!isSupervisor(user) && row.fkto !== user.id))
      throw fail('FORBIDDEN');
    require('../../../integrations/messaging-requests').assertConversationChannel(row);
    await assertIntakeChannel(
      conn,
      row.sessionBotCcs,
      require('../../../integrations/channel-state').currentAccount(),
    );
    const request = require('../../../integrations/messaging-requests').createTextRequest({
      text: message,
      mobile: number,
    });
    if (!request) throw fail('VALIDATION', 'Canal de envio não configurado.');
    const key = crypto
      .createHash('sha256')
      .update(user.id + ':' + payload.clientMessageId)
      .digest('hex');
    const response = await enqueue(conn, request, key);
    const id = JSON.parse(response.body)[0].message_id;
    const inserted = await query(
      conn,
      `INSERT IGNORE INTO tab_logs (id,sessionid,fromid,fromname,toid,toname,msgdir,msgtype,msgtext,serialized,infraMobile)
      VALUES (?,?,?,?,?,?,'o','chat',?,?,?)`,
      [
        id,
        row.sessionid,
        user.id,
        user.nome,
        number,
        row.name,
        message,
        id,
        require('../../../integrations/channel-state').currentNumber(),
      ],
    );
    if (inserted.affectedRows === 1) await observeMessage(conn, row.sessionid, id, 'human');
    return { id, state: 'pending' };
  });
}
async function transfer(db, user, { mobile: phone, sessionid, targetId }, supervisor = false) {
  if (supervisor && !isSupervisor(user)) throw fail('FORBIDDEN');
  return transaction(db, async (conn) => {
    const [target] = await query(
      conn,
      'SELECT id,nome FROM tab_usuarios WHERE id=? AND status=1 AND perfil=3 AND bloqueado<>? FOR UPDATE',
      [targetId, 'sim'],
    );
    if (!target) throw fail('VALIDATION', 'Atendente indisponível');
    const [row] = await query(
      conn,
      'SELECT * FROM tab_atendein WHERE ' + (sessionid ? 'sessionid' : 'mobile') + '=? FOR UPDATE',
      [sessionid || phone],
    );
    if (!row) throw fail('CONFLICT', 'Atendimento não está ativo');
    if (row.work_revision > 0 && !row.fkto)
      throw fail('CONFLICT', 'O atendimento aguarda tomada pela equipe.');
    if (!supervisor && row.fkto !== user.id) throw fail('FORBIDDEN');
    if (row.fkto === target.id) return { ...row, newOwner: target };
    const [capacity] = await query(
      conn,
      'SELECT COUNT(*) AS total FROM tab_atendein WHERE fkto=?',
      [target.id],
    );
    if (Number(capacity.total) >= Number(process.env.MAX_ACTIVE_CONVERSATIONS || 40))
      throw fail('CONFLICT', 'Destino atingiu o limite de atendimentos');
    const workFields =
      row.work_revision === undefined ? '' : ',work_team_id=NULL,work_revision=work_revision+1';
    await query(
      conn,
      'UPDATE tab_atendein SET transfer=1,fkto=?,fkname=?' + workFields + ' WHERE sessionid=?',
      [target.id, target.nome, row.sessionid],
    );
    await query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
      user.id,
      'conversation.transferred',
      row.sessionid,
    ]);
    return { ...row, newOwner: target };
  });
}
async function editContact(db, user, payload) {
  const { text, mobile, isSupervisor } = require('../../../platform/security');
  const phone = mobile(payload.mobile),
    name = text(payload.name, 100).trim(),
    donor = text(payload.codigoDoador, 50).trim();
  if (!name || !donor) throw fail('VALIDATION', 'Informe nome e código do cliente.');
  return transaction(db, async (conn) => {
    const [row] = await query(
      conn,
      'SELECT sessionid,fkto FROM tab_atendein WHERE mobile=? FOR UPDATE',
      [phone],
    );
    if (!row) throw fail('CONFLICT', 'Atendimento não está mais ativo.');
    if ((row.work_revision > 0 && !row.fkto) || (!isSupervisor(user) && row.fkto !== user.id))
      throw fail('FORBIDDEN');
    await query(conn, 'UPDATE tab_atendein SET name=?,codigoDoador=? WHERE sessionid=?', [
      name,
      donor,
      row.sessionid,
    ]);
    return { mobile: phone, name, codigoDoador: donor };
  });
}
module.exports = { claim, promoteIntake, close, sendText, sendWelcome, transfer, editContact };

async function renameContact(database, actor, input) {
  const { mobile, text, isSupervisor } = require('../../../platform/security');
  const phone = mobile(input.mobile),
    name = text(input.name, 100).trim();
  if (!name) throw fail('VALIDATION', 'Informe o nome.');
  return transaction(database, async (connection) => {
    const [row] = await query(
      connection,
      'SELECT sessionid,fkto FROM tab_atendein WHERE mobile=? FOR UPDATE',
      [phone],
    );
    if (!row) throw fail('CONFLICT', 'Atendimento indisponível.');
    if (!isSupervisor(actor) && row.fkto !== actor.id) throw fail('FORBIDDEN');
    await query(connection, 'UPDATE tab_atendein SET name=? WHERE sessionid=?', [
      name,
      row.sessionid,
    ]);
  });
}
module.exports.renameContact = renameContact;
