'use strict';
const { randomBytes, randomUUID } = require('node:crypto');
const { query, transaction, withLock } = require('../../../platform/database');
const { fail } = require('../../../platform/security');
const channelState = require('../../../integrations/channel-state');
const {
  defaults,
  intentNames,
  invalidNode,
  label,
  normalize,
  prepare,
  validate,
  attachmentKey,
} = require('./graph');
const { progress } = require('./progress');
const {
  channelScope,
  channel,
  version,
  metric,
  sectorReady,
  recordAudit,
} = require('./repository');
const { handoff, release, mode, closed } = require('./engine');
const { listDestinations, requireDestination } = require('../../teams');
const { previewPlacement } = require('../conversations/coverage');
const { checkEffective, policyRevision } = require('../../access');
const corrections = require('./corrections');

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
  await checkEffective(db, actor, 'journey.edit');
  const scope = currentScope();
  return transaction(
    db,
    async (conn) => {
      const settings = await channel(conn, scope);
      const versions = await query(
        conn,
        'SELECT version,published_at AS publishedAt FROM app_journey_versions WHERE scope=? ORDER BY version DESC',
        [scope],
      );
      const draftRevisions = await query(
        conn,
        'SELECT revision, actor_name AS author, saved_at AS savedAt, restored_from AS restoredFrom FROM app_journey_draft_revisions WHERE scope=? ORDER BY revision DESC LIMIT 50',
        [scope],
      );
      return {
        channel:
          process.env.MESSAGING_PROVIDER === 'baileys' ? 'WhatsApp · Baileys' : 'WhatsApp · Ótima',
        mode: mode(),
        capabilities: { buttons: false, draftHistory: true, flowSchema: 3 },
        revision: settings?.revision ?? 0,
        publishedVersion: settings?.published_version ?? null,
        paused: !!settings?.paused,
        draft: settings?.draft ? JSON.parse(settings.draft) : defaults(),
        versions,
        draftRevisions,
        sectors: await sectors(conn, scope),
        operators: await operators(conn),
        teams: await listDestinations(conn, 'conversation'),
        customIntents: await listIntents(conn, scope),
        hasDraft: !!settings?.draft,
      };
    },
    { repeatableRead: true },
  );
}

async function agendaCatalog(db, actor, agendaLookup) {
  requireManager(actor);
  await checkEffective(db, actor, 'journey.edit');
  return (await agendaLookup.catalog(db)).map(
    ({ professionalId, professional, serviceId, service }) => ({
      professionalId,
      professional,
      serviceId,
      service,
    }),
  );
}

async function uploadAttachment(db, actor, { mime, data }) {
  requireManager(actor);
  await checkEffective(db, actor, 'journey.edit');
  const scope = currentScope();
  const limit = 192 * 1024;
  if (
    typeof data !== 'string' ||
    !data ||
    data.length > Math.ceil(limit / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
  )
    throw fail('VALIDATION', 'Selecione um PNG ou JPEG de até 192 KB.');
  const content = Buffer.from(data, 'base64');
  const png =
    content.length >= 33 &&
    content.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
    content.subarray(12, 16).toString('ascii') === 'IHDR' &&
    [content.readUInt32BE(16), content.readUInt32BE(20)].every((size) => size > 0 && size <= 4096);
  const jpeg =
    content.length > 12 &&
    content[0] === 0xff &&
    content[1] === 0xd8 &&
    content[2] === 0xff &&
    content.at(-2) === 0xff &&
    content.at(-1) === 0xd9;
  if (content.length > limit || !((mime === 'image/png' && png) || (mime === 'image/jpeg' && jpeg)))
    throw fail('VALIDATION', 'A imagem deve ser PNG ou JPEG de até 192 KB.');
  const id = randomUUID();
  await transaction(db, async (conn) => {
    await policyRevision(conn, true);
    await checkEffective(conn, actor, 'journey.edit');
    await query(
      conn,
      'INSERT INTO app_journey_attachments (scope,id,mime,content,actor_id) VALUES (?,?,?,?,?)',
      [scope, id, mime, content, actor.id],
    );
    await recordAudit(conn, actor.id, 'attachment_added', id);
  });
  return { id };
}

async function readAttachment(db, actor, id) {
  requireManager(actor);
  await checkEffective(db, actor, 'journey.edit');
  if (!attachmentKey.test(id)) throw fail('NOT_FOUND');
  const [file] = await query(
    db,
    'SELECT mime,content FROM app_journey_attachments WHERE scope=? AND id=?',
    [currentScope(), id],
  );
  if (!file) throw fail('NOT_FOUND');
  return file;
}

function change(db, actor, revision, action, execute) {
  requireManager(actor);
  if (!Number.isInteger(revision) || revision < 0)
    throw fail('VALIDATION', 'Atualize a configuração antes de salvar.');
  const scope = currentScope();
  // The same lock fences queued messages, timeout transitions and emergency pause.
  return withLock(db, 'lm:sentinel', () =>
    transaction(db, async (conn) => {
      await policyRevision(conn, true);
      await checkEffective(conn, actor, 'journey.' + action);
      await query(conn, 'INSERT IGNORE INTO app_journey_channels (scope) VALUES (?)', [scope]);
      const settings = await channel(conn, scope);
      if (settings.revision !== revision)
        throw Object.assign(
          fail('CONFLICT', 'A configuração mudou. Revise sua edição sobre a versão atual.'),
          {
            currentRevision: settings.revision,
          },
        );
      const result = await execute(conn, scope, settings);
      await query(conn, 'UPDATE app_journey_channels SET revision=revision+1 WHERE scope=?', [
        scope,
      ]);
      return { revision: revision + 1, ...result };
    }),
  );
}

function saveDraft(db, actor, { revision, draft }) {
  return change(db, actor, revision, 'edit', async (conn, scope) => {
    const graph = prepare(draft, { draft: true, customIntents: await listIntents(conn, scope) });
    return writeDraft(conn, scope, actor, revision + 1, graph, null);
  });
}

async function writeDraft(conn, scope, actor, revision, graph, source) {
  const serialized = JSON.stringify(graph);
  await query(conn, 'UPDATE app_journey_channels SET draft=? WHERE scope=?', [serialized, scope]);
  await query(
    conn,
    'INSERT INTO app_journey_draft_revisions (scope,revision,graph,actor_id,actor_name,restored_from) VALUES (?,?,?,?,?,?)',
    [scope, revision, serialized, actor.id, actor.nome || actor.id, source],
  );
  await recordAudit(conn, actor.id, source == null ? 'draft_saved' : 'draft_restored', scope);
  return { savedDraft: graph };
}

function restoreDraft(db, actor, { revision, source }) {
  if (!Number.isInteger(source) || source < 1) throw fail('VALIDATION', 'Selecione uma revisão.');
  return change(db, actor, revision, 'edit', async (conn, scope) => {
    const [saved] = await query(
      conn,
      'SELECT graph FROM app_journey_draft_revisions WHERE scope=? AND revision=?',
      [scope, source],
    );
    if (!saved) throw fail('NOT_FOUND', 'Revisão do rascunho indisponível.');
    const graph = prepare(JSON.parse(saved.graph), {
      draft: true,
      customIntents: await listIntents(conn, scope),
    });
    return writeDraft(conn, scope, actor, revision + 1, graph, source);
  });
}

function listIntents(conn, scope) {
  return query(conn, 'SELECT id,name FROM app_journey_intents WHERE scope=? ORDER BY name,id', [
    scope,
  ]);
}

function createIntent(db, actor, { revision, name: input }) {
  requireManager(actor);
  const name = label(input, 60, 'o nome da intenção');
  const key = normalize(name);
  if (!key) throw fail('VALIDATION', 'Confira o nome da intenção.');
  return change(db, actor, revision, 'edit', async (conn, scope) => {
    const customIntents = await listIntents(conn, scope);
    if (
      [...Object.values(intentNames), ...customIntents.map((item) => item.name)].some(
        (existing) => normalize(existing) === key,
      )
    )
      throw fail('CONFLICT', 'Já existe uma intenção com esse nome.');
    const id = 'custom_' + randomBytes(8).toString('hex');
    await query(conn, 'INSERT INTO app_journey_intents (scope,id,name,name_key) VALUES (?,?,?,?)', [
      scope,
      id,
      name,
      key,
    ]);
    await recordAudit(conn, actor.id, 'intent_created', id);
    return { customIntents: await listIntents(conn, scope) };
  });
}

function saveSectors(db, actor, { revision, sectors: input }) {
  requireManager(actor);
  if (!Array.isArray(input) || input.length > 12)
    throw fail('VALIDATION', 'Cadastre até 12 setores.');
  return change(db, actor, revision, 'edit', async (conn, scope) => {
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

async function validated(
  conn,
  scope,
  source,
  mappings = [],
  customIntents,
  { checkOffers = true, agendaLookup } = {},
) {
  const graph = prepare(source, {
    customIntents: customIntents ?? (await listIntents(conn, scope)),
  });
  const linked = new Map(mappings.map(({ node_id, team_id }) => [node_id, team_id]));
  validate(
    {
      ...graph,
      nodes: graph.nodes.map((node) => (linked.has(node.id) ? { ...node, sector: null } : node)),
    },
    (await sectors(conn, scope)).map(({ name }) => name),
  );
  for (const node of graph.nodes.filter((item) => checkOffers && item.type === 'agenda')) {
    const pairs = await agendaLookup.offeredPairs(conn, node.pairs);
    if (pairs.length !== node.pairs.length)
      throw invalidNode(
        node,
        'Revise as ofertas deste passo. Um profissional ou serviço foi removido.',
      );
  }
  for (const node of graph.nodes.filter((item) => item.type === 'image')) {
    const [file] = await query(
      conn,
      'SELECT id FROM app_journey_attachments WHERE scope=? AND id=?',
      [scope, node.attachmentId],
    );
    if (!file)
      throw invalidNode(node, 'A imagem da etapa está indisponível. Selecione outro arquivo.');
  }
  for (const node of graph.nodes.filter(({ type }) => type === 'route')) {
    const destination = node.teamId ?? linked.get(node.id);
    if (!destination) continue;
    try {
      await requireDestination(conn, 'conversation', destination);
    } catch (error) {
      if (!['CONFLICT', 'VALIDATION'].includes(error.code)) throw error;
      const [team] = await query(conn, 'SELECT name FROM app_teams WHERE id=?', [destination]);
      throw invalidNode(
        node,
        '“' +
          node.name +
          '” aponta para ' +
          (team ? '“' + team.name + '”, que não recebe conversas.' : 'uma equipe indisponível.') +
          ' Selecione outro destino.',
      );
    }
  }
  return graph;
}

async function inheritedMappings(conn, scope, settings, draft) {
  if (!settings?.published_version) return [];
  const published = await version(conn, scope, settings.published_version);
  const unchanged = new Set(
    (draft?.nodes ?? [])
      .filter(
        (node) =>
          node?.type === 'route' &&
          node.sector &&
          !node.teamId &&
          published?.nodes.some((old) => old.id === node.id && old.sector === node.sector),
      )
      .map(({ id }) => id),
  );
  const mappings = await query(
    conn,
    'SELECT node_id,team_id FROM app_team_journey_mappings WHERE scope=? AND journey_version=?',
    [scope, settings.published_version],
  );
  return mappings.filter(({ node_id }) => unchanged.has(node_id));
}

async function preflight(db, actor, { revision, draft }, { agendaLookup } = {}) {
  requireManager(actor);
  await checkEffective(db, actor, 'journey.publish');
  const scope = currentScope();
  return transaction(db, async (conn) => {
    const settings = await channel(conn, scope);
    if ((settings?.revision ?? 0) !== revision) throw fail('CONFLICT', 'A configuração mudou.');
    const graph = await validated(
      conn,
      scope,
      draft,
      await inheritedMappings(conn, scope, settings, draft),
      undefined,
      { agendaLookup },
    );
    return { valid: true, routes: graph.nodes.filter(({ type }) => type === 'route').length };
  });
}

async function createPublication(conn, scope, actor, settings, graph, mappings) {
  const next = settings.last_version + 1;
  await query(conn, 'INSERT INTO app_journey_versions (scope,version,graph) VALUES (?,?,?)', [
    scope,
    next,
    JSON.stringify(graph),
  ]);
  const links = new Map(mappings.map(({ node_id, team_id }) => [node_id, team_id]));
  for (const node of graph.nodes) if (node.teamId) links.set(node.id, node.teamId);
  if (links.size)
    await query(
      conn,
      'INSERT INTO app_team_journey_mappings (scope,journey_version,node_id,team_id) VALUES ?',
      [[...links].map(([node, team]) => [scope, next, node, team])],
    );
  await query(
    conn,
    'UPDATE app_journey_channels SET published_version=?,last_version=? WHERE scope=?',
    [next, next, scope],
  );
  await query(
    conn,
    'INSERT INTO app_audit (actor_id,action,resource_id,details) VALUES (?,?,?,?)',
    [
      actor.id,
      'journey.published',
      scope + ':' + next,
      JSON.stringify({ previous: settings.published_version, restoredFrom: null }),
    ],
  );
  return { publishedVersion: next };
}

function publish(db, actor, { revision }, { agendaLookup } = {}) {
  return change(db, actor, revision, 'publish', async (conn, scope, settings) => {
    if (!settings.draft) throw fail('VALIDATION', 'Salve um rascunho.');
    const draft = JSON.parse(settings.draft);
    const mappings = await inheritedMappings(conn, scope, settings, draft);
    const graph = await validated(conn, scope, draft, mappings, undefined, { agendaLookup });
    return createPublication(conn, scope, actor, settings, graph, mappings);
  });
}

function restore(db, actor, { revision, version: selected }, { agendaLookup } = {}) {
  return change(db, actor, revision, 'restore', async (conn, scope, settings) => {
    const graph = Number.isInteger(selected) && (await version(conn, scope, selected));
    if (!graph) throw fail('NOT_FOUND', 'Versão indisponível.');
    const mappings = await query(
      conn,
      'SELECT node_id,team_id FROM app_team_journey_mappings WHERE scope=? AND journey_version=?',
      [scope, selected],
    );
    await validated(conn, scope, graph, mappings, undefined, { agendaLookup });
    // Reactivation moves only the pointer. The version, route mappings and publication
    // timestamp remain immutable, and any in-flight session stays on its version.
    await query(conn, 'UPDATE app_journey_channels SET published_version=? WHERE scope=?', [
      selected,
      scope,
    ]);
    await query(
      conn,
      'INSERT INTO app_audit (actor_id,action,resource_id,details) VALUES (?,?,?,?)',
      [
        actor.id,
        'journey.restored',
        scope + ':' + selected,
        JSON.stringify({ previous: settings.published_version, restoredFrom: selected }),
      ],
    );
    return { publishedVersion: selected };
  });
}

function pause(db, actor, { revision, paused }, { online }) {
  if (typeof paused !== 'boolean') throw fail('VALIDATION', 'Selecione pausar ou retomar.');
  return change(db, actor, revision, 'pause', async (conn, scope) => {
    await query(conn, 'UPDATE app_journey_channels SET paused=? WHERE scope=?', [paused, scope]);
    if (paused) {
      const rows = await query(
        conn,
        "SELECT * FROM app_journey_sessions WHERE scope=? AND state='automation' FOR UPDATE",
        [scope],
      );
      for (const row of rows)
        await handoff(conn, row, {
          reason: 'paused',
          graph: await version(conn, row.scope, row.version),
          online,
        });
    }
    await recordAudit(conn, actor.id, paused ? 'paused' : 'resumed', scope);
    return { paused };
  });
}

async function simulate(
  db,
  actor,
  { draft, answers, scenario = 'normal', version: selected },
  { online, agendaLookup },
) {
  requireManager(actor);
  await checkEffective(db, actor, 'journey.simulate');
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
      'media',
      'agenda_failure',
      'agenda_empty',
      'timeout',
    ].includes(scenario)
  )
    throw fail('VALIDATION', 'Confira o cenário e use até 20 seleções fictícias.');
  return transaction(
    db,
    async (conn) => {
      const saved = Number.isInteger(selected) && (await version(conn, scope, selected));
      if (selected != null && !saved) throw fail('NOT_FOUND', 'Versão indisponível.');
      const mappings = saved
        ? await query(
            conn,
            'SELECT node_id,team_id FROM app_team_journey_mappings WHERE scope=? AND journey_version=?',
            [scope, selected],
          )
        : [];
      const customIntents = await listIntents(conn, scope);
      const graph = await validated(
        conn,
        scope,
        saved || draft,
        saved ? mappings : await inheritedMappings(conn, scope, await channel(conn, scope), draft),
        customIntents,
        { checkOffers: false },
      );
      const linked = new Map(mappings.map(({ node_id, team_id }) => [node_id, team_id]));
      const transcript = [];
      const turns = [];
      function say(text) {
        transcript.push(text);
        turns.push({ role: 'bot', text });
      }
      async function result(reason, intent = 'human_handoff', sector = null, teamId = null) {
        let queue = sector ?? 'Recepção geral';
        let placement;
        if (reason !== 'human_active' && (teamId || (graph.triage && !sector))) {
          placement = await previewPlacement(
            conn,
            teamId,
            online,
            scenario === 'sector_unavailable',
          );
          queue = placement.name ?? 'Aguardando cobertura';
          if (teamId && placement.kind !== 'original') reason = 'sector_unavailable';
        }
        return {
          transcript,
          turns,
          quickReplies: [],
          status: 'human',
          reason,
          intent,
          intentLabel: customIntents.find(({ id }) => id === intent)?.name,
          queue,
          identity: 'manual_review',
          version: selected ?? null,
          mode: 'preview',
          idleMinutes: graph.idleMinutes,
          originalTeamId: placement?.original ?? teamId,
          ...(placement ? { coverage: placement.kind } : {}),
        };
      }
      if (scenario === 'shared_phone') return result('shared_phone');
      if (scenario === 'reminder_reply') return result('reminder_reply');
      if (scenario === 'active_human') return result('human_active');
      if (scenario === 'off_hours' || (await closed(conn, Date.now()))) return result('off_hours');
      if (scenario === 'send_failure') return result('send_failed');
      if (scenario === 'media') return result('media');
      const now = Date.now();
      const options = {
        agendaLookup,
        agendaFailure: scenario === 'agenda_failure',
        agendaEmpty: scenario === 'agenda_empty',
      };
      let current = await progress(conn, graph, null, null, now, options);
      const first = current;
      transcript.push(first.text || (first.messages || []).join('\n'));
      turns.push(...(first.messages || []).map((text) => ({ role: 'bot', text })));
      if (!first.text)
        return result(
          first.reason,
          first.intent,
          first.sector,
          linked.get(first.route) ?? first.teamId,
        );
      let state = {
        node_key: first.node,
        attempts: first.attempts,
        steps: first.steps,
        variables: first.variables,
      };
      for (const answer of answers) {
        turns.push({ role: 'patient', text: answer });
        const next = await progress(conn, graph, state, answer, now, options);
        if (!next.text) {
          for (const text of next.messages || []) say(text);
          const teamId = linked.get(next.route) ?? next.teamId;
          if (
            next.sector &&
            !teamId &&
            (scenario === 'sector_unavailable' || !(await sectorReady(conn, scope, next.sector)))
          )
            return result('sector_unavailable', next.intent);
          return result(next.reason, next.intent, next.sector, teamId);
        }
        state = {
          node_key: next.node,
          attempts: next.attempts,
          steps: next.steps,
          variables: next.variables,
        };
        current = next;
        for (const text of next.messages || [next.text]) say(text);
      }
      if (scenario === 'timeout') return result('timeout');
      return {
        transcript,
        turns,
        quickReplies:
          current.quickReplies ||
          graph.nodes
            .find(({ id }) => id === state.node_key)
            .options.map(({ label }) => ({ label, answer: label })),
        status: 'waiting',
        identity: 'manual_review',
        version: selected ?? null,
        mode: 'preview',
      };
    },
    { repeatableRead: true },
  );
}

async function metrics(db, actor) {
  requireManager(actor);
  await checkEffective(db, actor, 'journey.metrics');
  return query(
    db,
    `SELECT version,mode,DATE_FORMAT(day,'%Y-%m-%d') AS day,event,reason,total
    FROM app_journey_metrics WHERE scope=? AND day>=UTC_DATE()-INTERVAL 30 DAY
    ORDER BY day DESC,version DESC,mode,event,reason LIMIT 1000`,
    [currentScope()],
  );
}

const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
function date(value) {
  if (
    !dayPattern.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw fail('VALIDATION', 'Informe uma data válida.');
  return Date.parse(value);
}

async function indicators(db, actor, filters) {
  requireManager(actor);
  await checkEffective(db, actor, 'journey.metrics');
  const now = new Date();
  const end = filters.end || now.toISOString().slice(0, 10);
  const start = filters.start || new Date(date(end) - 29 * 86400000).toISOString().slice(0, 10);
  const from = date(start);
  const until = date(end) + 86400000;
  const selected = filters.version ? Number(filters.version) : null;
  const team = filters.team || null;
  const mode = filters.mode || 'simulated';
  if (
    until <= from ||
    until - from > 93 * 86400000 ||
    (selected !== null && (!Number.isInteger(selected) || selected < 1)) ||
    (team && !/^[\w-]{1,36}$/.test(team)) ||
    !['simulated', 'blocked', 'preview'].includes(mode)
  )
    throw fail('VALIDATION', 'Confira os filtros e selecione até 93 dias.');
  const scope = currentScope();
  return transaction(
    db,
    async (conn) => {
      const versions = await query(
        conn,
        'SELECT version FROM app_journey_versions WHERE scope=? ORDER BY version DESC LIMIT 100',
        [scope],
      );
      const teams = await query(conn, 'SELECT id,name FROM app_teams ORDER BY name,id');
      const result = { filters: { start, end, version: selected, team, mode }, versions, teams };
      const cohort = `FROM app_journey_sessions j JOIN app_response_intakes i ON i.queue_id=j.queue_id
      LEFT JOIN app_work_coverage c ON c.kind='intake' AND c.work_id=j.queue_id
      WHERE j.scope=? AND j.mode=? AND i.entered_ms>=? AND i.entered_ms<?
      AND (? IS NULL OR j.version=?) AND (? IS NULL OR c.original_team_id=?)`;
      const args = [scope, mode, from, until, selected, selected, team, team];
      const [totals] = await query(
        conn,
        `SELECT COUNT(*) AS entries,
      COUNT(CASE WHEN j.state<>'automation' THEN 1 END) AS handoffs,
      COUNT(CASE WHEN j.state<>'automation' AND (
        j.reason NOT IN ('routed','human_requested','human_takeover') OR
        c.reason IN ('no_coverage','contingency_unavailable')
      ) THEN 1 END) AS fallbacks,
      COUNT(j.first_claim_ms) AS taken,
      COUNT(CASE WHEN j.claimed_session IS NULL AND j.first_claim_ms IS NULL THEN 1 END) AS waiting,
      COUNT(CASE WHEN j.claimed_session IS NOT NULL AND j.first_claim_ms IS NULL THEN 1 END) AS unmeasured,
      AVG(GREATEST(j.first_claim_ms-i.entered_ms,0)) / 1000 AS averageSeconds ${cohort}`,
        args,
      );
      const [corrections] = await query(
        conn,
        `SELECT COUNT(*) AS total FROM app_journey_corrections
      WHERE queue_id IN (SELECT j.queue_id ${cohort})`,
        args,
      );
      const audit = await query(
        conn,
        `SELECT e.protocol,e.reason,e.created_at AS at,e.actor_id AS actor,u.nome AS actorName,
      e.from_team_id AS fromTeam,e.to_team_id AS toTeam,j.version
      FROM app_journey_corrections e JOIN app_journey_sessions j ON j.queue_id=e.queue_id
      LEFT JOIN tab_usuarios u ON u.id=e.actor_id
      WHERE e.queue_id IN (SELECT j.queue_id ${cohort})
      ORDER BY e.created_at DESC,e.operation_id DESC LIMIT 50`,
        args,
      );
      return {
        ...result,
        totals: {
          ...Object.fromEntries(
            Object.entries(totals).map(([key, value]) => [
              key,
              value === null ? null : Number(value),
            ]),
          ),
          corrections: Number(corrections.total),
        },
        audit,
      };
    },
    { repeatableRead: true },
  );
}

async function queue(db, actor) {
  requireManager(actor);
  await checkEffective(db, actor, 'journey.metrics');
  return query(
    db,
    `SELECT j.queue_id AS id,j.state,j.version,j.reason,j.intent,j.sector,j.selected_option AS option,c.team_id AS teamId,
    c.revision AS queueRevision,t.name AS team,c.state AS coverage,i.name AS intentLabel,
    q.protocolo AS protocol FROM app_journey_sessions j JOIN tab_filain q ON q.sessionBotCcs=j.queue_id
    LEFT JOIN app_work_coverage c ON c.kind='intake' AND c.work_id=j.queue_id
    LEFT JOIN app_teams t ON t.id=c.team_id
    LEFT JOIN app_journey_intents i ON i.scope=j.scope AND i.id=j.intent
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
    `SELECT a.sessionid AS id,a.protocolo AS protocol,j.intent,j.reason,j.sector,j.selected_option AS option,t.name AS team,i.name AS intentLabel
    FROM tab_atendein a JOIN app_journey_sessions j ON j.claimed_session=a.sessionid LEFT JOIN app_teams t ON t.id=a.work_team_id
    LEFT JOIN app_journey_intents i ON i.scope=j.scope AND i.id=j.intent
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
  agendaCatalog,
  uploadAttachment,
  readAttachment,
  saveDraft,
  restoreDraft,
  createIntent,
  saveSectors,
  publish,
  preflight,
  restore,
  pause,
  simulate,
  metrics,
  indicators,
  queue,
  correct,
  correctionDestinations: corrections.destinations,
  correctionReceipt: (db, actor, input) => corrections.receipt(db, actor, currentScope(), input),
  correctTeam: (db, actor, input, { online }) =>
    corrections.correct(db, actor, currentScope(), input, online),
  assigned,
  releaseAssignment,
};
