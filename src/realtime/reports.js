'use strict';
const { onlineOperatorIds } = require('./presence');
const { filterPresence } = require('../modules/reporting');
const { workbook } = require('../modules/reporting');
module.exports = function registerReports({
  socket,
  io,
  database,
  channel,
  exportDirectory,
  reporting,
  modules,
}) {
  socket.on('bi-report1', async (input) => {
    const result = await reporting.report(database, input, socket.user);
    socket.emit('bi-report1', {
      ...result,
      ...(typeof input.requestId === 'string' && input.requestId.length <= 64
        ? { requestId: input.requestId }
        : {}),
    });
  });
  socket.on('bi-report2', async (input) =>
    socket.emit('bi-report2', {
      ...(await reporting.report(database, input, socket.user, { closedOnly: true })),
      requestId: input.requestId,
    }),
  );
  socket.on('bi-report1toxlsx', async (input) => {
    const result = await reporting.report(database, input, socket.user, { exporting: true });
    socket.emit('bi-report1toxlsx', {
      url: await workbook(exportDirectory, 'report', [
        ['Atendimentos', result.reportadata],
        ['Mensagens', result.logs],
      ]),
    });
  });
  socket.on('bi-loginstoxlsx', async (input) =>
    socket.emit('bi-loginstoxlsx', {
      url: await workbook(exportDirectory, 'logins', [
        ['Acessos', await modules.reporting.logins(input.filters || {}, socket.user)],
      ]),
    }),
  );
  socket.on('bi-blocktoxls', async (input) =>
    socket.emit('bi-blocktoxls', {
      url: await workbook(exportDirectory, 'blocks', [
        ['Bloqueios', await modules.reporting.blocks(input.dt, socket.user)],
      ]),
    }),
  );
  socket.on('bi-balanceamento', async () =>
    socket.emit('bi-balanceamento', [
      {
        ...(await modules.reporting.messagesToday()),
        infraMobile: channel.infraMobile,
        scope: 'Operação inteira; mensagens registradas hoje, incluindo saídas pendentes',
      },
    ]),
  );
  socket.on('bi-getatendein', async (input) => {
    const presence = input?.presence || 'all',
      rows = await modules.conversationReads.all();
    const filtered = filterPresence(rows, presence, onlineOperatorIds(io));
    socket.emit('bi-getatendein', JSON.stringify(filtered));
    socket.emit('carteira_context', {
      presence,
      total: rows.length,
      count: filtered.length,
      updatedAt: new Date().toISOString(),
    });
  });
};
