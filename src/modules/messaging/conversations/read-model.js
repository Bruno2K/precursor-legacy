'use strict';
const { query } = require('../../../platform/database');
const { mobile, text, isSupervisor, fail } = require('../../../platform/security');
function createReadModel(database) {
  const execute = (sql, parameters = []) => query(database, sql, parameters);
  function ids(contacts) {
    return [
      ...new Set(
        contacts
          .flatMap((row) => [row.sessionid, row.sessionBot, row.sessionBotCcs])
          .filter((value) => typeof value === 'string' && value),
      ),
    ];
  }
  async function logs(contacts, { offset = false, ack = true, recorded = false } = {}) {
    const sessions = ids(contacts);
    if (!sessions.length) return [];
    const timestamp = offset ? 'DATE_ADD(dt,INTERVAL 3 HOUR) AS dt' : 'dt';
    return execute(
      `SELECT sessionid,${timestamp}${recorded ? ',dt AS recordedAt' : ''},fromname,msgdir,msgtype,msgtext,msgurl,msgcaption${ack ? ',ack' : ''} FROM tab_logs WHERE sessionid IN (${sessions.map(() => '?').join(',')}) ORDER BY dt`,
      sessions,
    );
  }
  function authenticated(actor) {
    if (!actor?.id) throw fail('UNAUTHENTICATED');
  }
  async function active(actor, phone) {
    authenticated(actor);
    return execute(
      'SELECT sessionid,mobile,name,account,photo,codigoDoador FROM tab_atendein WHERE mobile=?' +
        (isSupervisor(actor) ? '' : ' AND fkto=?'),
      isSupervisor(actor) ? [mobile(phone)] : [mobile(phone), actor.id],
    );
  }
  return {
    all: () => execute('SELECT * FROM tab_atendein ORDER BY fkname'),
    bySession: (session) =>
      execute('SELECT * FROM tab_atendein WHERE sessionid=?', [text(session, 50)]),
    sessionLogs: (session) =>
      execute(
        'SELECT sessionid,dt,msgdir,msgtype,msgtext,msgurl,msgcaption,fromname FROM tab_logs WHERE sessionid=? ORDER BY dt',
        [text(session, 50)],
      ),
    active,
    async assigned(actor, phone) {
      authenticated(actor);
      const parameters = phone ? [mobile(phone)] : [actor.id];
      const contacts = await execute(
        'SELECT A.sessionid,A.mobile,A.account,A.photo,A.name,A.atendir,B.codigoDoador,A.origem,A.sessionBot,A.sessionBotCcs,A.protocolo FROM tab_atendein A LEFT JOIN tab_ativo B ON B.mobile=A.mobile WHERE ' +
          (phone ? 'A.mobile=?' : 'A.fkto=?') +
          ' GROUP BY A.mobile ORDER BY ' +
          (phone
            ? 'A.dtin'
            : '(SELECT MAX(recent.dt) FROM tab_logs recent WHERE recent.sessionid=A.sessionid) DESC'),
        parameters,
      );
      if (
        phone &&
        !isSupervisor(actor) &&
        !(await active(actor, phone).then((rows) => rows.length))
      )
        throw fail('FORBIDDEN');
      return { contacts, logs: await logs(contacts, { offset: !!phone }) };
    },
    async history(actor, session, { live = false } = {}) {
      authenticated(actor);
      const parameters = [text(session, 50)];
      if (!isSupervisor(actor)) parameters.push(actor.id);
      const table = live ? 'tab_atendein' : 'tab_encerrain';
      const contacts = await execute(
        `SELECT sessionid,dtin,mobile,account,photo,sessionBot,sessionBotCcs FROM ${table} WHERE sessionid=?${isSupervisor(actor) ? '' : ' AND fkto=?'} ORDER BY dtin DESC LIMIT 1`,
        parameters,
      );
      return { contacts, logs: await logs(contacts, { offset: true, recorded: true, ack: live }) };
    },
    async recent(actor, phone) {
      if (!(await active(actor, phone)).length) throw fail('FORBIDDEN');
      const contacts = await execute(
        'SELECT sessionid,dtin,mobile,account,photo,sessionBot,sessionBotCcs FROM tab_encerrain WHERE mobile=? AND dtin BETWEEN CURDATE()-INTERVAL 30 DAY AND CURDATE()+INTERVAL 1 DAY ORDER BY dtin DESC',
        [mobile(phone)],
      );
      return { contacts, logs: await logs(contacts, { ack: false }) };
    },
    donorCode: (phone) =>
      execute(
        'SELECT codigoDoador FROM tab_atendein WHERE mobile=? AND codigoDoador IS NOT NULL ORDER BY dtin DESC LIMIT 1',
        [mobile(phone)],
      ),
  };
}
module.exports = { createReadModel };
