'use strict';
const access = require('../modules/messaging').access;
const { atPolicyRevision } = require('../modules/access');
const { fail, isSupervisor, mobile, text } = require('../platform/security');
const supervisor = new Set([
  'bi-listagents',
  'bi-listblock',
  'unblock_agent',
  'del_mailing',
  'add_template',
  'upd_template',
  'del_template',
  'find_template_byid',
  'list_template',
  'list_template_with_code',
  'add_agent',
  'upd_agent',
  'del_agent',
  'upd_agent_tracking',
  'update_user_lock',
  'add_sta',
  'upd_sta',
  'del_sta',
  'bi-close_chat_super',
  'bi-report1',
  'bi-report1toxlsx',
  'bi-loginstoxlsx',
  'bi-blocktoxls',
  'bi-balanceamento',
  'bi-getmailing',
  'bi-addativo',
  'force_disconnect',
  'upd_training',
  'bi-getatendein',
  'bi-searchTransfer',
  'bi-supTransferAgent',
]);
const ownIdentity = new Set([
  'bi-atendein',
  'bi-questions',
  'bi-answer_new_queue',
  'bi-answer_new_prior',
  'bi-atendemail',
  'bi-callinput',
  'bi-templates',
  'check_user_lock',
  'upd_avatar',
  'upd_theme',
  'ins-questions',
]);
const conversation = new Set([
  'send_chat',
  'send_welcome',
  'send_media',
  'send_register',
  'bi-close_chat',
  'bi-transferagent',
  'bi-transferok',
  'get_cliInfo',
  'bi-find_register',
  'upd_cliInfo',
  'bi-statusen',
  'bi-lasthistory',
]);
const known = new Set([
  ...supervisor,
  ...ownIdentity,
  ...conversation,
  'bi-liststa',
  'bi-report2',
  'sentinel_clients_queue',
  'team-work-watch',
  'bi-historyone',
  'bi-livehistory',
  'bi-mailativo',
  'bi-training',
  'add user',
  'disconnect',
]);
async function authorize(event, input, user, db) {
  if (!known.has(event)) throw fail('FORBIDDEN');
  if (supervisor.has(event) && !isSupervisor(user)) throw fail('FORBIDDEN');
  // Only managers can administer accounts, roles and passwords.
  if (['add_agent', 'upd_agent', 'del_agent'].includes(event) && Number(user.perfil) !== 1)
    throw fail('FORBIDDEN');
  if (event === 'bi-addativo') {
    if (!Array.isArray(input) || input.length > 1000)
      throw fail('VALIDATION', 'Importe no máximo 1000 linhas por lote');
    return input.map((row) => {
      if (!row || typeof row !== 'object') throw fail('VALIDATION');
      return {
        ...row,
        telefone: mobile(row.telefone),
        nome: text(row.nome, 200),
        filename: text(row.filename, 50),
        codigoDoador: String(row.codigoDoador || '').slice(0, 50),
      };
    });
  }
  if (input != null && (typeof input !== 'object' || Array.isArray(input)))
    throw fail('VALIDATION');
  const p = { ...(input || {}) };
  if (ownIdentity.has(event) || event === 'add user')
    Object.assign(p, {
      fkid: user.id,
      fkname: user.nome,
      userId: user.id,
      nivel: isSupervisor(user) ? 'Supervisor' : 'Atendente',
    });
  if (event === 'upd_agent_tracking')
    Object.assign(p, { supervisor: user.nome, supervisorId: user.id });
  if (event === 'unblock_agent')
    Object.assign(p, { fkid_supervisor: user.id, fkname_supervisor: user.nome });
  if (['add_agent', 'upd_agent'].includes(event) && p.pwd !== true && p.pwd !== 'true') {
    if (![1, 2, 3, 4].includes(Number(p.perfil))) throw fail('VALIDATION', 'Perfil inválido');
    p.nome = text(p.nome, 100);
    p.usuario = text(p.usuario, 30);
    if (!p.usuario.trim() || !p.nome.trim()) throw fail('VALIDATION');
  }
  if (event === 'send_chat') {
    p.message = text(p.message);
    if (!p.message.trim()) throw fail('VALIDATION');
    p.type = 'chat';
  }
  if (event === 'send_media' && !/^[-a-zA-Z0-9_]{16,64}$/.test(p.clientMessageId || ''))
    throw fail('VALIDATION', 'Identificador de mensagem inválido');
  if (
    event === 'send_media' &&
    (!['image', 'audio', 'ptt', 'video', 'document'].includes(p.type) ||
      !/^[a-zA-Z0-9_.-]{1,200}$/.test(p.hashfile || '') ||
      String(p.hashfile).includes('..'))
  )
    throw fail('VALIDATION');
  if (conversation.has(event)) {
    p.mobile = mobile(p.mobile);
    if (!isSupervisor(user)) {
      const rows = await access.currentOwner(db, p.mobile, user.id);
      if (!rows.length) throw fail('FORBIDDEN');
    }
  }
  if (['bi-historyone', 'bi-livehistory'].includes(event) && !isSupervisor(user)) {
    const rows = await access.historyOwner(db, p.sessionid, user.id, event === 'bi-livehistory');
    if (!rows.length) throw fail('FORBIDDEN');
  }
  if (event === 'bi-transferagent') {
    const targets = await access.transferTarget(db, p.fkid);
    if (!targets.length) throw fail('VALIDATION', 'Atendente indisponível');
    p.fkname = targets[0].nome;
  }
  return require('../modules/messaging').catalogValidation.validate(event, p);
}
function guardSocket(socket, auth, db) {
  const original = socket.on.bind(socket);
  let count = 0,
    windowStart = Date.now();
  socket.on = function (event, handler) {
    if (event === 'disconnect') return original(event, handler);
    return original(event, async (input, ack) => {
      try {
        if (Date.now() - windowStart > 60000) {
          count = 0;
          windowStart = Date.now();
        }
        if (++count > 180) throw fail('RATE_LIMIT', 'Muitas solicitações');
        const user = await auth.authenticate(socket.handshake.headers);
        const payload = await authorize(event, input, user, db);
        socket.user = user;
        socket.fkid = user.id;
        socket.fkname = user.nome;
        socket.nivel = isSupervisor(user) ? 'Supervisor' : 'Atendente';
        const result = await handler(payload);
        if (typeof ack === 'function') {
          if (event === 'team-work-watch')
            await atPolicyRevision(db, result.accessRevision, () =>
              ack({ ok: true, total: result.total }),
            );
          else ack({ ok: true, ...(result || {}) });
        }
      } catch (err) {
        const code = [
          'UNAUTHENTICATED',
          'FORBIDDEN',
          'VALIDATION',
          'RATE_LIMIT',
          'CONFLICT',
        ].includes(err.code)
          ? err.code
          : 'OPERATION_FAILED';
        socket.emit('operation_error', {
          event,
          code,
          message:
            code === 'OPERATION_FAILED'
              ? 'A operação falhou; tente novamente ou consulte o suporte.'
              : err.message,
        });
        if (typeof ack === 'function')
          ack({
            ok: false,
            code,
            message:
              code === 'OPERATION_FAILED'
                ? 'Não foi possível concluir a operação. Tente novamente ou consulte o suporte.'
                : err.message,
          });
        if (code === 'UNAUTHENTICATED') socket.disconnect(true);
        if (code === 'OPERATION_FAILED')
          console.error(
            JSON.stringify({ event: 'socket_error', command: event, code: err.code || 'ERROR' }),
          );
      }
    });
  };
}
module.exports = { authorize, guardSocket, known };
