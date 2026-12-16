'use strict';
const { assertIntakeChannel } = require('../journeys/repository');
const { currentAccount } = require('../../../integrations/channel-state');
const { observeMessage } = require('../response-observation');
const { createHash } = require('node:crypto');
const { transaction, query } = require('../../../platform/database');
const { fail, mobile, text, isSupervisor } = require('../../../platform/security');
const { createMediaRequest, provider } = require('../../../integrations/messaging-requests');
function createMediaService({ database, enqueue, cdn, channel, mediaStore }) {
  return async function sendMedia(actor, input) {
    const phone = mobile(input.mobile),
      caption = text(input.descfile || '', 4096);
    if (
      !['image', 'audio', 'ptt', 'video', 'document'].includes(input.type) ||
      !/^[-a-zA-Z0-9_]{16,64}$/.test(input.clientMessageId || '') ||
      !/^[a-zA-Z0-9_.-]{1,200}$/.test(input.hashfile || '') ||
      input.hashfile.includes('..')
    )
      throw fail('VALIDATION');
    const internal = provider() === 'baileys';
    const mediaUrl = internal
      ? '/api/channel-media/' + input.hashfile
      : String(cdn || '') + input.hashfile;
    if (internal) {
      const file = await mediaStore.read(input.hashfile);
      if (file.owner !== actor.id) throw fail('FORBIDDEN');
      require('../../../integrations/baileys/media-store').validateMediaType(input.type, file.mime);
    }
    let request;
    try {
      request = createMediaRequest({
        mobile: phone,
        url: mediaUrl,
        file: input.hashfile,
        type: input.type,
        caption,
      });
    } catch (error) {
      if (error.code === 'VALIDATION') throw error;
      throw fail('VALIDATION', 'URL de mídia inválida.');
    }
    return transaction(database, async (connection) => {
      const [conversation] = await query(
        connection,
        'SELECT * FROM tab_atendein WHERE mobile=? FOR UPDATE',
        [phone],
      );
      if (!conversation) throw fail('CONFLICT', 'Atendimento não está ativo');
      if (
        (conversation.work_revision > 0 && !conversation.fkto) ||
        (!isSupervisor(actor) && conversation.fkto !== actor.id)
      )
        throw fail('FORBIDDEN');
      require('../../../integrations/messaging-requests').assertConversationChannel(conversation);
      await assertIntakeChannel(connection, conversation.sessionBotCcs, currentAccount());
      const key = createHash('sha256')
        .update(actor.id + ':' + input.clientMessageId)
        .digest('hex');
      const result = await enqueue(connection, request, key),
        id = JSON.parse(result.body)[0].message_id;
      const [previous] = await query(
        connection,
        'SELECT sessionid,msgtype,msgurl,msgcaption FROM tab_logs WHERE id=? LIMIT 1',
        [id],
      );
      if (
        previous &&
        (previous.sessionid !== conversation.sessionid ||
          previous.msgtype !== input.type ||
          previous.msgurl !== mediaUrl ||
          String(previous.msgcaption || '') !== caption)
      )
        throw fail('CONFLICT', 'Identificador de mensagem já utilizado com outros metadados.');
      const inserted = await query(
        connection,
        `INSERT IGNORE INTO tab_logs (id,sessionid,fromid,fromname,toid,toname,msgdir,msgtype,msgurl,msgcaption,serialized,infraMobile) VALUES(?,?,?,?,?,?,'o',?,?,?,?,?)`,
        [
          id,
          conversation.sessionid,
          conversation.fkto,
          conversation.fkname,
          phone,
          conversation.name,
          input.type,
          mediaUrl,
          caption,
          id,
          channel.infraMobile,
        ],
      );
      if (inserted.affectedRows === 1)
        await observeMessage(connection, conversation.sessionid, id, 'human');
      return { id, state: 'pending' };
    });
  };
}
module.exports = { createMediaService };
