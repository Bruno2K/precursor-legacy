'use strict';
const { query, transaction, withLock } = require('../../../platform/database');
const { fail } = require('../../../platform/security');
const { defaults, validate } = require('./policy');
const { observeCalendar } = require('../response-observation');
const CONFIG_ID = 'operation-availability-v1',
  LEGACY_ID = 'c102ba05-422c-11ea-8db1-000c290cc03d';
async function read(db, { legacy = false } = {}) {
  const rows = await query(db, 'SELECT training FROM tab_treinamento WHERE id=?', [CONFIG_ID]);
  if (!rows.length) {
    const settings = defaults();
    if (legacy) {
      const flags = await query(db, 'SELECT training FROM tab_treinamento WHERE id=?', [LEGACY_ID]);
      settings.manual.enabled = flags[0]?.training === 'true';
      const closures = await query(
        db,
        'SELECT d.data,m.texto FROM tab_data_fechado d JOIN tab_msg_fechado m ON m.id=d.fk_msg WHERE d.data>=CURRENT_DATE() AND d.status=1 AND m.status=1 ORDER BY d.data LIMIT 61',
      );
      if (closures.length > 60)
        throw fail(
          'CONFLICT',
          'Há mais de 60 datas de ausência antigas. Revise o cadastro antes de migrar.',
        );
      settings.holidays = closures.map((r) => ({
        date:
          r.data instanceof Date ? r.data.toISOString().slice(0, 10) : String(r.data).slice(0, 10),
        name: 'Fechamento cadastrado',
        message: String(r.texto || ''),
      }));
      settings.holidaysEnabled = settings.holidays.length > 0;
    }
    return { configured: false, revision: 0, settings };
  }
  if (rows.length !== 1) throw fail('CONFLICT', 'Configuração duplicada; revisão necessária.');
  let stored;
  try {
    stored = JSON.parse(rows[0].training);
  } catch (_) {
    throw fail('CONFLICT', 'Configuração de ausência inválida.');
  }
  if (!Number.isSafeInteger(stored.revision) || stored.revision < 1)
    throw fail('CONFLICT', 'Revisão inválida.');
  return { configured: true, revision: stored.revision, settings: validate(stored.settings) };
}
async function save(db, value, revision) {
  const settings = validate(value);
  if (!Number.isSafeInteger(revision) || revision < 0)
    throw fail('VALIDATION', 'Revisão inválida.');
  return withLock(db, 'lm:availability-config', () =>
    transaction(db, async (conn) => {
      const previous = await read(conn);
      if (previous.revision !== revision)
        throw fail('CONFLICT', 'Outra pessoa alterou a configuração. Reabra antes de salvar.');
      const next = { revision: revision + 1, settings };
      if (previous.configured)
        await query(conn, 'UPDATE tab_treinamento SET training=? WHERE id=?', [
          JSON.stringify(next),
          CONFIG_ID,
        ]);
      else
        await query(conn, 'INSERT INTO tab_treinamento (id,training) VALUES (?,?)', [
          CONFIG_ID,
          JSON.stringify(next),
        ]);
      await query(conn, 'UPDATE tab_treinamento SET training=? WHERE id=?', ['false', LEGACY_ID]);
      await observeCalendar(conn, next);
      return { configured: true, ...next };
    }),
  );
}
async function recordReply(connection, { id, sessionId, mobile, name, text, channelMobile }) {
  const inserted = await query(
    connection,
    `INSERT IGNORE INTO tab_logs (id,sessionid,fromid,fromname,toid,toname,msgdir,msgtype,msgtext,serialized,infraMobile) VALUES (?,?,?,?,?,?,'o','chat',?,?,?)`,
    [
      id,
      sessionId,
      'operation',
      'Ausência da operação',
      mobile,
      name || '',
      text,
      id,
      channelMobile || '',
    ],
  );
  return inserted.affectedRows === 1;
}
module.exports = { CONFIG_ID, read, save, recordReply };
