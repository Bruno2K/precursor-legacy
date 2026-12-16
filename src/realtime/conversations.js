'use strict';
const { fail, isSupervisor } = require('../platform/security');
const { onlineOperatorIds, operators } = require('./presence');
const customers = require('../modules/customers');
const { requireLegacyAccess } = require('../modules/access');
const { teamWork } = require('../modules/messaging');
function historyPayload({ contacts, logs }, extra = {}) {
  return {
    contacts: contacts.length ? JSON.stringify(contacts) : [],
    logs: logs.length ? JSON.stringify(logs) : [],
    ...extra,
  };
}
module.exports = function registerConversations({
  socket,
  io,
  workDelivery,
  database,
  conversations,
  reporting,
  modules,
}) {
  const { conversationReads: reads, catalog } = modules;
  const emit = (...event) => workDelivery.socket(socket, event);
  socket.on('send_chat', (input) => conversations.sendText(database, socket.user, input));
  socket.on('send_media', (input) => modules.sendMedia(socket.user, input));
  socket.on('send_welcome', (input) =>
    conversations.sendWelcome(database, socket.user, input, modules.sender.text),
  );
  socket.on('send_register', async (input) => {
    await conversations.renameContact(database, socket.user, input);
    const [contact] = await reads.active(socket.user, input.mobile);
    if (contact) await emit('receive_register', contact);
  });
  async function close(input, supervisor) {
    const row = await conversations.close(database, socket.user, input, supervisor);
    await workDelivery.user(
      row.fkto,
      [
        'bi-close_chat',
        {
          sessionid: row.sessionid,
          mobile: row.mobile,
        },
      ],
      ['bi-transferRemove', { mobile: row.mobile }],
    );
  }
  socket.on('bi-close_chat', (input) => close(input, false));
  socket.on('bi-close_chat_super', (input) => close(input, true));
  socket.on('bi-atendein', async () =>
    emit(
      'bi-atendein',
      historyPayload(await reads.assigned(socket.user), { limit: false, full: true }),
    ),
  );
  socket.on('bi-answer_new_queue', async (input) => {
    const result = await conversations.claim(database, socket.user, false);
    await emit('bi-answer_new_queue', { ...input, ...result });
    if (result.sessionid) await workDelivery.queue('team-intake-changed');
  });
  socket.on('bi-answer_new_prior', async (input) =>
    socket.emit('bi-answer_new_prior', {
      ...input,
      ...(await conversations.claim(database, socket.user, true)),
    }),
  );
  socket.on('bi-transferagent', async (input) => {
    const row = await conversations.transfer(database, socket.user, {
      mobile: input.mobile,
      targetId: input.fkid,
    });
    await workDelivery.user(row.newOwner.id, [
      'bi-transferok',
      {
        mobile: row.mobile,
        protocolo: row.protocolo,
        atendir: row.atendir,
      },
    ]);
    await emit('bi-transferagent', {
      mobile: row.mobile,
      fkid: row.newOwner.id,
      fkname: row.newOwner.nome,
      status: 1,
      atendir: row.atendir,
    });
  });
  socket.on('bi-transferok', async (input) =>
    emit('bi-atendein', historyPayload(await reads.assigned(socket.user, input.mobile))),
  );
  socket.on('sentinel_message_send', () => {
    throw fail('FORBIDDEN', 'Comando interno desativado');
  });
  let workWatch = 0;
  socket.on('team-work-watch', async ({ teamId }) => {
    const request = ++workWatch;
    // Rejected attempts replace the previous watch. A new watch never grants access.
    socket.data.teamWorkTeam = null;
    const { total, accessRevision } = await teamWork.queue(
      database,
      socket.user,
      teamId ?? undefined,
    );
    if (request === workWatch) socket.data.teamWorkTeam = teamId ?? null;
    return { total, accessRevision };
  });
  socket.on('sentinel_clients_queue', async () => {
    if (Number(socket.user.perfil) === 3) {
      const { total, accessRevision } = await teamWork.queue(database, socket.user);
      return workDelivery.count(socket, total, accessRevision);
    }
    requireLegacyAccess(socket.user, 'work.dashboard');
    const metrics = await reporting.dashboard(database, onlineOperatorIds(io));
    await emit('dashboard_metrics', metrics);
    await emit('sentinel_clients_queue', [
      { tabela: 'atendein', total: metrics.active },
      { tabela: 'filain', total: metrics.waiting },
      { tabela: 'encerrain', total: metrics.closed },
      { total: metrics.tma_seconds },
      { total: metrics.oldest_wait_seconds },
    ]);
    await emit(
      'sentinel_clients_alive',
      JSON.stringify(operators(io, { includeSessionDetails: isSupervisor(socket.user) })),
    );
    await emit('view_agents', JSON.stringify(await modules.reporting.agentCounts()));
  });
  socket.on('bi-historyone', async (input) =>
    emit('bi-historyone', historyPayload(await reads.history(socket.user, input.sessionid))),
  );
  socket.on('bi-livehistory', async (input) =>
    emit(
      'bi-livehistory',
      historyPayload(await reads.history(socket.user, input.sessionid, { live: true })),
    ),
  );
  socket.on('bi-lasthistory', async (input) =>
    emit('bi-lasthistory', historyPayload(await reads.recent(socket.user, input.mobile))),
  );
  socket.on('bi-templates', async () =>
    socket.emit('bi-templates', { templates: await catalog.templatesByCode() }),
  );
  socket.on('get_cliInfo', async (input) => {
    await emit('get_cliInfo', await customers.load(database, socket.user, input.mobile));
  });
  socket.on('bi-find_register', async (input) => {
    const [row] = await reads.active(socket.user, input.mobile);
    if (row) await emit('bi-find_register', row);
  });
  socket.on('upd_cliInfo', (input) => customers.save(database, socket.user, input));
  socket.on('bi-statusen', async (input) =>
    socket.emit(
      'bi-statusen',
      JSON.stringify({
        status: await catalog.reasons(),
        codigoDoador: await reads.donorCode(input.mobile),
      }),
    ),
  );
  socket.on('bi-searchTransfer', async (input) =>
    socket.emit(
      'bi-searchTransfer',
      await modules.accounts.transferTargets(socket.user, input.oper),
    ),
  );
  socket.on('bi-supTransferAgent', async (input) => {
    const row = await conversations.transfer(
      database,
      socket.user,
      { sessionid: input.session, targetId: String(input.newOper || '').split(':')[0] },
      true,
    );
    await emit('bi-getatendein', JSON.stringify(await reads.all()));
    const contacts = await reads.bySession(row.sessionid),
      logs = await reads.sessionLogs(row.sessionid);
    await workDelivery.user(row.newOwner.id, ['bi-transferAdd', { contacts, logs }]);
    await workDelivery.user(row.fkto, ['bi-transferRemove', { mobile: row.mobile }]);
  });
};
