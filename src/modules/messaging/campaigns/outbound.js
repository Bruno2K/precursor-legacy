'use strict';
const { randomUUID } = require('node:crypto');
const { transaction, query } = require('../../../platform/database');
const { fail, mobile, text } = require('../../../platform/security');

// The conversation, durable send intent and history share one transaction.
async function startOutbound(
  pool,
  user,
  input,
  {
    mailing = false,
    channel,
    provider = 'otima',
    account = '',
    sendsEnabled = true,
    sendText,
    sendTemplate,
    protocol,
  },
) {
  const baileys = provider === 'baileys';
  if (baileys && mailing)
    throw fail('VALIDATION', 'Campanhas por lista pertencem ao fluxo da Ótima.');
  if (baileys && !sendsEnabled)
    throw fail(
      'CONFLICT',
      'Os envios do Baileys estão desativados. Inicie pelo recebimento de uma mensagem.',
    );
  const phone = mobile(input.mobile);
  const original = input.originalMobile == null ? phone : mobile(input.originalMobile);
  const templateId = mailing || baileys ? null : text(input.template, 250);
  const initialMessage = baileys ? text(input.message, 4096).trim() : '';
  if (baileys && (!initialMessage || !channel.infraMobile || !account))
    throw fail(
      'VALIDATION',
      !initialMessage
        ? 'Escreva a primeira mensagem do atendimento.'
        : 'Conecte o WhatsApp pelo QR antes de iniciar o contato.',
    );
  if (!mailing && !baileys && !templateId.trim())
    throw fail('VALIDATION', 'Selecione um modelo de mensagem.');
  try {
    return await transaction(pool, async (conn) => {
      const [operator] = await query(
        conn,
        'SELECT id FROM tab_usuarios WHERE id=? AND status=1 FOR UPDATE',
        [user.id],
      );
      if (!operator) throw fail('FORBIDDEN');
      const [capacity] = await query(
        conn,
        'SELECT COUNT(*) AS total FROM tab_atendein WHERE fkto=?',
        [user.id],
      );
      if (Number(capacity.total) >= Number(process.env.MAX_ACTIVE_CONVERSATIONS || 40))
        return { status: '70' };
      const queued = await query(conn, 'SELECT mobile FROM tab_filain WHERE mobile=? FOR UPDATE', [
        phone,
      ]);
      const active = await query(
        conn,
        'SELECT sessionid FROM tab_atendein WHERE mobile=? FOR UPDATE',
        [phone],
      );
      if (queued.length || active.length) return { status: '400' };
      let mailingRow;
      if (mailing) {
        const [follow] = await query(
          conn,
          "SELECT a.fkto FROM tab_encerrain a JOIN tab_statusen b ON a.status=b.id WHERE a.mobile=? AND a.dten BETWEEN CURRENT_TIMESTAMP()-INTERVAL 200 DAY AND CURRENT_TIMESTAMP() AND b.descricao LIKE '%FOLLOW%' ORDER BY a.dten DESC LIMIT 1",
          [phone],
        );
        if (follow && String(follow.fkto) !== String(user.id)) return { status: '69' };
        const [outgoing] = await query(
          conn,
          "SELECT COUNT(*) AS total FROM tab_atendein WHERE fkto=? AND atendir='out'",
          [user.id],
        );
        if (Number(outgoing.total) >= 5) return { status: '429' };
        const closed = await query(
          conn,
          "SELECT sessionid,TIMESTAMPDIFF(MINUTE,NOW(),DATE_ADD(dtin,INTERVAL 1 HOUR)) AS timeLeft FROM tab_encerrain WHERE fkto=? AND atendir='out' AND dten>=DATE_SUB(NOW(),INTERVAL 1 HOUR) ORDER BY dtin",
          [user.id],
        );
        if (Number(outgoing.total) + closed.length >= 10)
          return { status: String(Math.max(1, Number(closed[0]?.timeLeft) || 1)) };
        [mailingRow] = await query(
          conn,
          'SELECT id,codigo_template FROM tab_ativo WHERE mobile=? AND status=0 ORDER BY dtcadastro DESC LIMIT 1 FOR UPDATE',
          [phone],
        );
        if (!mailingRow) throw fail('CONFLICT', 'Este contato não está mais disponível na lista.');
      }
      let template;
      if (!baileys) {
        [template] = await query(
          conn,
          'SELECT id,codigo_template,texto_template,image_template FROM tab_templates WHERE ' +
            'codigo_template' +
            '=? FOR UPDATE',
          [mailing ? mailingRow.codigo_template : templateId],
        );
        if (!template?.codigo_template || !template.texto_template)
          throw fail(
            'VALIDATION',
            'O modelo selecionado precisa ter mensagem e código do provedor.',
          );
      }
      const sessionid = randomUUID(),
        code = await protocol();
      if (baileys)
        await query(
          conn,
          "INSERT INTO tab_atendein (sessionid,mobile,originalMobile,dtin,fkto,fkname,atendir,protocolo,infraMobile,origem) VALUES (?,?,?,NOW(),?,?,'out',?,?,?)",
          [sessionid, phone, original, user.id, user.nome, code, channel.infraMobile, account],
        );
      else
        await query(
          conn,
          "INSERT INTO tab_atendein (sessionid,mobile,originalMobile,dtin,fkto,fkname,atendir,protocolo,infraMobile) VALUES (?,?,?,NOW(),?,?,'out',?,?)",
          [sessionid, phone, original, user.id, user.nome, code, channel.infraMobile],
        );
      const queuedSend = baileys
        ? await sendText({
            id: phone,
            msg: initialMessage,
            dbConn: conn,
            clientMessageId: 'outbound:' + sessionid,
          })
        : await sendTemplate(
            { id: phone, dbConn: conn, clientMessageId: 'outbound:' + sessionid },
            template.codigo_template,
          );
      if (queuedSend?.status !== 200)
        throw fail('CONFLICT', 'Não foi possível registrar a mensagem para envio.');
      const messageId = JSON.parse(queuedSend.body)?.[0]?.message_id;
      if (!messageId) throw fail('CONFLICT', 'O registro do envio não foi confirmado.');
      if (!baileys && template.image_template) {
        await query(
          conn,
          "INSERT INTO tab_logs (id,sessionid,fromid,fromname,toid,toname,msgdir,msgtype,msgtext,msgurl,serialized,infraMobile) VALUES (UUID(),?,'template','template',?,?,'o','image',?,?,?,?)",
          [
            sessionid,
            phone,
            user.nome,
            template.texto_template,
            template.image_template,
            messageId,
            channel.infraMobile,
          ],
        );
      }
      await query(
        conn,
        "INSERT INTO tab_logs (id,sessionid,fromid,fromname,toid,toname,msgdir,msgtype,msgtext,serialized,infraMobile) VALUES (UUID(),?,?,?,?,?,'o','chat',?,?,?)",
        [
          sessionid,
          baileys ? user.id : 'template',
          baileys ? user.nome : 'template',
          phone,
          user.nome,
          baileys ? initialMessage : template.texto_template,
          messageId,
          channel.infraMobile,
        ],
      );
      if (mailing)
        await query(conn, 'UPDATE tab_ativo SET status=1 WHERE mobile=? AND status=0', [phone]);
      return { status: '200' };
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return { status: '400' };
    throw error;
  }
}
module.exports = { startOutbound };
