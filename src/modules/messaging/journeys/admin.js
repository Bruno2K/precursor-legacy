'use strict';
const { query, transaction, withLock } = require('../../../platform/database');
const { fail } = require('../../../platform/security');
const channelState = require('../../../integrations/channel-state');
const { advance, defaults, label, prepare, prompt, validate } = require('./graph');
const {
  channelScope,
  channel,
  version,
  metric,
  sectorReady,
  recordAudit,
} = require('./repository');
const { handoff, release, mode, closed } = require('./engine');

function requireManager(actor) {
  if (!actor?.id || Number(actor.perfil) !== 1)
    throw fail('FORBIDDEN', 'A gestão da jornada exige perfil gerente.');
}

function currentScope() {
  const account = channelState.currentAccount();
  if (!account) throw fail('CONFLICT', 'Aguarde a identificação do canal configurado.');
  return channelScope(account);
}

async function operators(conn) {
  return query(
    conn,
    'SELECT id,nome AS name FROM tab_usuarios WHERE perfil=3 AND status=1 ORDER BY nome,id',
  );
}

async function sectors(conn, scope) {
  const membership = await query(
    conn,
    'SELECT name,operator_id FROM app_journey_sectors WHERE scope=? ORDER BY name,operator_id',
    [scope],
  );
  const result = new Map();
  for (const { name, operator_id } of membership) {
    if (!result.has(name)) result.set(name, []);
    result.get(name).push(operator_id);
  }
  return Array.from(result, ([name, members]) => ({ name, members: members.filter(Boolean) }));
}

async function overview(db, actor) {
  requireManager(actor);
  const scope = currentScope();
  return transaction(
    db,
    async (conn) => {
      const settings = await channel(conn, scope);
      const versions = await query(
        conn,
        'SELECT version,published_at AS publishedAt FROM app_journey_versions WHERE scope=? ORDER BY version DESC LIMIT 100',
        [scope],
      );
      return {
        channel:
          process.env.MESSAGING_PROVIDER === 'baileys' ? 'WhatsApp · Baileys' : 'WhatsApp · Ótima',
        mode: mode(),
        capabilities: { buttons: false },
        revision: settings?.revision ?? 0,
        publishedVersion: settings?.published_version ?? null,
        paused: !!settings?.paused,
        draft: settings?.draft ? JSON.parse(settings.draft) : defaults(),
        versions,
        sectors: await sectors(conn, scope),
        operators: await operators(conn),
      };
    },
    { repeatableRead: true },
  );
}

function change(db, actor, revision, execute) {
  requireManager(actor);
  if (!Number.isInteger(revision) || revision < 0)
    throw fail('VALIDATION', 'Atualize a configuração antes de salvar.');
  const scope = currentScope();
  // The same lock fences queued messages, timeout transitions and emergency pause.
  return withLock(db, 'lm:sentinel', () =>
    transaction(db, async (conn) => {
      await query(conn, 'INSERT IGNORE INTO app_journey_channels (scope) VALUES (?)', [scope]);
      const settings = await channel(conn, scope);
      if (settings.revision !== revision)
        throw fail('CONFLICT', 'A configuração mudou. Atualize a tela.');
      const result = await execute(conn, scope, settings);
      await query(conn, 'UPDATE app_journey_channels SET revision=revision+1 WHERE scope=?', [
        scope,
      ]);
      return { revision: revision + 1, ...result };
    }),
  );
}

function saveDraft(db, actor, { revision, draft }) {
  requireManager(actor);
  const graph = prepare(draft, { draft: true });
  return change(db, actor, revision, async (conn, scope) => {
    await query(conn, 'UPDATE app_journey_channels SET draft=? WHERE scope=?', [
      JSON.stringify(graph),
      scope,
    ]);
    await recordAudit(conn, actor.id, 'draft_saved', scope);
  });
}

function saveSectors(db, actor, { revision, sectors: input }) {
  requireManager(actor);
  if (!Array.isArray(input) || input.length > 12)
    throw fail('VALIDATION', 'Cadastre até 12 setores.');
  return change(db, actor, revision, async (conn, scope) => {
    const known = new Set((await operators(conn)).map(({ id }) => id));
    const names = new Set();
    const rows = [];
    for (const sector of input) {
      const name = label(sector?.name, 50, 'o nome do setor');
      const unique = name
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();
      if (
        names.has(unique) ||
        unique === 'recepcao geral' ||
        !Array.isArray(sector.members) ||
        sector.members.length > 60 ||
        sector.members.some((id) => !known.has(id))
      )
        throw fail('VALIDATION', 'Confira os nomes dos setores e seus atendentes.');
      names.add(unique);
      for (const id of new Set(sector.members.length ? sector.members : ['']))
        rows.push([scope, name, id]);
    }
    await query(conn, 'DELETE FROM app_journey_sectors WHERE scope=?', [scope]);
    if (rows.length)
      await query(conn, 'INSERT INTO app_journey_sectors (scope,name,operator_id) VALUES ?', [
        rows,
      ]);
    await recordAudit(conn, actor.id, 'sectors_saved', scope);
  });
}

function publish(db, actor, { revision }) {
  return change(db, actor, revision, async (conn, scope, settings) => {
    if (!settings.draft) throw fail('VALIDATION', 'Salve um rascunho.');
    const graph = validate(
      prepare(JSON.parse(settings.draft)),
      (await sectors(conn, scope)).map(({ name }) => name),
    );
    const next = settings.last_version + 1;
    await query(conn, 'INSERT INTO app_journey_versions (scope,version,graph) VALUES (?,?,?)', [
      scope,
      next,
      JSON.stringify(graph),
    ]);
    await query(
      conn,
      'UPDATE app_journey_channels SET published_version=?,last_version=? WHERE scope=?',
      [next, next, scope],
    );
    await recordAudit(conn, actor.id, 'published', scope + ':' + next);
    return { publishedVersion: next };
  });
}

function restore(db, actor, { revision, version: selected }) {
  return change(db, actor, revision, async (conn, scope) => {
    if (!Number.isInteger(selected) || !(await version(conn, scope, selected)))
      throw fail('NOT_FOUND', 'Versão indisponível.');
    await query(conn, 'UPDATE app_journey_channels SET published_version=? WHERE scope=?', [
      selected,
      scope,
    ]);
    await recordAudit(conn, actor.id, 'restored', scope + ':' + selected);
    return { publishedVersion: selected };
  });
}

function pause(db, actor, { revision, paused }) {
  if (typeof paused !== 'boolean') throw fail('VALIDATION', 'Selecione pausar ou retomar.');
  return change(db, actor, revision, async (conn, scope) => {
    await query(conn, 'UPDATE app_journey_channels SET paused=? WHERE scope=?', [paused, scope]);
    if (paused) {
      const rows = await query(
        conn,
        "SELECT * FROM app_journey_sessions WHERE scope=? AND state='automation' FOR UPDATE",
        [scope],
      );
      for (const row of rows) await handoff(conn, row, { reason: 'paused' });
    }
    await recordAudit(conn, actor.id, paused ? 'paused' : 'resumed', scope);
    return { paused };
  });
}

async function simulate(db, actor, { draft, answers, scenario = 'normal' }) {
  requireManager(actor);
  const scope = currentScope();
  if (
    !Array.isArray(answers) ||
    answers.length > 20 ||
    answers.some((answer) => typeof answer !== 'string' || answer.length > 80) ||
    ![
      'normal',
      'shared_phone',
      'off_hours',
      'send_failure',
      'sector_unavailable',
      'reminder_reply',
      'active_human',
    ].includes(scenario)
  )
    throw fail('VALIDATION', 'Confira o cenário e use até 20 seleções fictícias.');
  return transaction(
    db,
    async (conn) => {
      const graph = validate(
        prepare(draft),
        (await sectors(conn, scope)).map(({ name }) => name),
      );
      const outside = await closed(conn, Date.now());
      const transcript = [];
      const result = (reason, intent = 'human_handoff', sector = null) => ({
        transcript,
        status: 'human',
        reason,
        intent,
        queue: sector ?? 'Recepção geral',
        identity: 'manual_review',
      });
      if (scenario === 'shared_phone') return result('shared_phone');
      if (scenario === 'reminder_reply') return result('reminder_reply');
      if (scenario === 'active_human') return result('human_active');
      if (scenario === 'off_hours' || outside) return result('off_hours');
      if (scenario === 'send_failure') return result('send_failed');
      let state = { node_key: graph.start, attempts: 0, steps: 0 };
      transcript.push(
        graph.greeting + '\n' + prompt(graph.nodes.find(({ id }) => id === graph.start)),
      );
      for (const answer of answers) {
        const next = advance(graph, state, answer);
        if (!next.text) {
          if (
            next.sector &&
            (scenario === 'sector_unavailable' || !(await sectorReady(conn, scope, next.sector)))
          )
            return result('sector_unavailable', next.intent);
          return result(next.reason, next.intent, next.sector);
        }
        state = { node_key: next.node, attempts: next.attempts, steps: next.steps };
        transcript.push(next.text);
      }
      return { transcript, status: 'waiting', identity: 'manual_review' };
    },
    { repeatableRead: true },
  );
}

async function metrics(db, actor) {
  requireManager(actor);
  return query(
    db,
    `SELECT version,mode,DATE_FORMAT(day,'%Y-%m-%d') AS day,event,reason,total
    FROM app_journey_metrics WHERE scope=? AND day>=UTC_DATE()-INTERVAL 30 DAY
    ORDER BY day DESC,version DESC,mode,event,reason LIMIT 1000`,
    [currentScope()],
  );
}

async function queue(db, actor) {
  requireManager(actor);
  return query(
    db,
    `SELECT j.queue_id AS id,j.state,j.version,j.reason,j.intent,j.sector,
    q.protocolo AS protocol FROM app_journey_sessions j JOIN tab_filain q ON q.sessionBotCcs=j.queue_id
    WHERE j.scope=? ORDER BY q.dtin,q.mobile LIMIT 100`,
    [currentScope()],
  );
}

async function correct(db, actor, { id, sector, expectedSector, expectedState }) {
  requireManager(actor);
  if (
    typeof id !== 'string' ||
    id.length !== 36 ||
    !['automation', 'human'].includes(expectedState) ||
    (expectedSector !== null && typeof expectedSector !== 'string') ||
    (sector !== null && typeof sector !== 'string')
  )
    throw fail('VALIDATION', 'Selecione uma entrada da fila e o setor.');
  const scope = currentScope();
  return withLock(db, 'lm:sentinel', () =>
    transaction(db, async (conn) => {
      const [row] = await query(
        conn,
        `SELECT j.*,q.status AS intake_status FROM tab_filain q JOIN app_journey_sessions j ON j.queue_id=q.sessionBotCcs
      WHERE j.queue_id=? AND j.scope=? FOR UPDATE`,
        [id, scope],
      );
      if (!row || row.state !== expectedState || row.sector !== expectedSector)
        throw fail('CONFLICT', 'A fila mudou. Atualize a tela.');
      if (row.intake_status === require('../conversations/coverage').mappedQueueStatus)
        throw fail('CONFLICT', 'Gerencie a cobertura desta entrada em Equipe e acessos.');
      if (sector && !(await sectorReady(conn, scope, sector)))
        throw fail('CONFLICT', 'Setor indisponível.');
      if (row.state === 'automation')
        await handoff(conn, row, { reason: 'human_takeover', sector });
      else if (sector !== row.sector) {
        await query(conn, 'UPDATE app_journey_sessions SET sector=? WHERE queue_id=?', [
          sector,
          id,
        ]);
        await query(conn, 'UPDATE tab_filain SET optValue=? WHERE sessionBotCcs=?', [
          sector ?? 'Recepção geral',
          id,
        ]);
        await metric(conn, row, 'route_corrected', 'manual');
      } else return { ok: true };
      await recordAudit(
        conn,
        actor.id,
        row.state === 'automation' ? 'taken_over' : 'route_corrected',
        id,
      );
      return { ok: true };
    }),
  );
}

async function assigned(db, actor) {
  if (!actor?.id) throw fail('FORBIDDEN');
  return query(
    db,
    `SELECT a.sessionid AS id,a.protocolo AS protocol,j.intent,j.reason,j.sector
    FROM tab_atendein a JOIN app_journey_sessions j ON j.claimed_session=a.sessionid
    WHERE a.fkto=? AND j.state='human' ORDER BY a.dtin LIMIT 100`,
    [actor.id],
  );
}

async function releaseAssignment(db, actor, session) {
  if (!actor?.id || typeof session !== 'string' || session.length !== 36) throw fail('FORBIDDEN');
  return withLock(db, 'lm:sentinel', () =>
    transaction(db, async (conn) => {
      const [row] = await query(
        conn,
        `SELECT j.* FROM tab_atendein a
      JOIN app_journey_sessions j ON j.claimed_session=a.sessionid
      WHERE a.sessionid=? AND (a.fkto=? OR ?=1) FOR UPDATE`,
        [session, actor.id, Number(actor.perfil)],
      );
      if (!row) throw fail('FORBIDDEN', 'O atendimento precisa estar atribuído.');
      if (row.state === 'human') await release(conn, row, actor);
      return { ok: true };
    }),
  );
}

module.exports = {
  overview,
  saveDraft,
  saveSectors,
  publish,
  restore,
  pause,
  simulate,
  metrics,
  queue,
  correct,
  assigned,
  releaseAssignment,
};
