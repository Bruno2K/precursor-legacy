'use strict';
const { createHash } = require('node:crypto');
const { query, transaction } = require('../../platform/database');
const { fail } = require('../../platform/errors');
const { requireLegacyAccess } = require('./decision');
const { actions } = require('./profile-catalog');
const { validateDraft } = require('./profile-drafts');
const { permits, subjects, policyRevision, delegatedTeams, delegationFor } = require('./effective');

const models = ['publish', 'assign', 'rollback'];
const accountActions = ['assign', 'rollback', 'delegate', 'label'];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const empty = {
  profileId: null,
  revision: null,
  modelRole: null,
  grants: null,
  delegations: [],
  denials: [],
  label: null,
};

function normalized(input) {
  const kind = input?.kind;
  if (![...models, ...accountActions].includes(kind))
    throw fail('VALIDATION', 'Escolha uma mudança de acesso.');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason || reason.length > 300)
    throw fail('VALIDATION', 'Informe o motivo em até 300 caracteres.');
  const command = { kind, reason };
  if (accountActions.includes(kind)) {
    if (typeof input.userId !== 'string' || !input.userId || input.userId.length > 36)
      throw fail('VALIDATION', 'Escolha uma conta.');
    command.userId = input.userId;
  }
  if (models.includes(kind)) {
    if (
      typeof input.profileId !== 'string' ||
      !uuid.test(input.profileId) ||
      !Number.isSafeInteger(input.revision) ||
      input.revision < 1
    )
      throw fail('VALIDATION', 'Escolha um modelo e sua revisão.');
    Object.assign(command, { profileId: input.profileId, revision: input.revision });
  }
  if (kind === 'delegate') {
    if (
      !Array.isArray(input.teamIds) ||
      input.teamIds.some((id) => typeof id !== 'string' || !uuid.test(id))
    )
      throw fail('VALIDATION', 'Confira as equipes da delegação.');
    command.teamIds = [...new Set(input.teamIds)].sort();
  }
  if (kind === 'assign') command.restore = input.restore === true;
  if (kind === 'label') {
    if (typeof input.label !== 'string' || input.label.length > 100)
      throw fail('VALIDATION', 'Informe um rótulo de até 100 caracteres.');
    command.label = input.label.trim() || null;
  }
  return command;
}

async function currentManager(conn, actor, lock) {
  requireLegacyAccess(actor, 'profiles.drafts');
  const [row] = await query(
    conn,
    `SELECT u.id,u.perfil FROM tab_usuarios u JOIN app_sessions s ON s.user_id=u.id
     WHERE u.id=? AND u.status=1 AND LOWER(u.bloqueado)<>'sim'
       AND s.token_hash=? AND s.expires_at>UTC_TIMESTAMP()` + (lock ? ' FOR UPDATE' : ''),
    [actor.id, actor.token_hash],
  );
  if (!row) throw fail('UNAUTHENTICATED', 'Entre novamente para continuar.');
  requireLegacyAccess(row, 'profiles.drafts');
}

async function snapshot(conn, lock) {
  const fence = lock ? ' FOR UPDATE' : '';
  const users = await query(
    conn,
    `SELECT u.id,u.nome AS name,u.perfil,u.status=1 AND LOWER(u.bloqueado)<>'sim' AS eligible,
       l.professional_id FROM tab_usuarios u
       LEFT JOIN app_professional_access l ON l.user_id=u.id ORDER BY u.id` + fence,
  );
  const teams = await query(
    conn,
    'SELECT id,name FROM app_teams WHERE retired_at IS NULL AND receives_conversations=1 ORDER BY id' +
      fence,
  );
  const members = await query(
    conn,
    'SELECT team_id AS teamId,user_id AS userId FROM app_team_members ORDER BY team_id,user_id' +
      fence,
  );
  const managers = await query(
    conn,
    `SELECT u.id FROM tab_usuarios u WHERE u.perfil=1 AND u.status=1 AND LOWER(u.bloqueado)<>'sim'
     AND EXISTS (SELECT 1 FROM app_sessions s WHERE s.user_id=u.id AND s.expires_at>UTC_TIMESTAMP()) ORDER BY u.id`,
  );
  const plans = await query(
    conn,
    `SELECT r.profile_id AS profileId,r.revision,r.base_role AS baseRole,d.name,r.grants
     FROM app_access_profile_revisions r JOIN app_access_profile_drafts d ON d.id=r.profile_id
     ORDER BY r.profile_id,r.revision`,
  );
  const memberships = new Map();
  for (const { userId, teamId } of members) {
    if (!memberships.has(userId)) memberships.set(userId, new Set());
    memberships.get(userId).add(teamId);
  }
  return { users, teams, memberships, managers, plans, effective: await subjects(conn) };
}

function capabilities(user, data) {
  const member = data.memberships.get(user.id);
  const eligible = data.teams.filter(({ id }) => member?.has(id));
  if (Number(user.perfil) === 4)
    return user.professional_id
      ? eligible.map(({ id }) => ({ action: 'work.queue', teamId: id }))
      : [];
  return actions(user.perfil).flatMap(({ id: action, scope }) =>
    scope === 'team'
      ? [{ action, teamId: null }, ...eligible.map((team) => ({ action, teamId: team.id }))]
      : [{ action, teamId: null }],
  );
}

function has(user, state, { action, teamId }) {
  return permits(user, action, state, {
    teamId,
    member: !!teamId,
    acceptsConversations: !!teamId,
    ownerId: user.id,
  });
}

function diff(user, old, next, caps) {
  const gain = [],
    loss = [];
  for (const entry of caps) {
    const before = has(user, old, entry);
    const after = has(user, next, entry);
    if (after && !before) gain.push(entry);
    if (before && !after) loss.push(entry);
  }
  return { gain, loss };
}

function same(left, right) {
  return left.action === right.action && left.teamId === right.teamId;
}

function fenceRights(entries, addition) {
  return [
    ...entries,
    ...addition.filter((entry) => !entries.some((current) => same(current, entry))),
  ];
}

function canRecover(user, policy) {
  return ['coverage.read', 'coverage.recover'].every((action) => permits(user, action, policy));
}

function canDelegate(actor, actorState, grants) {
  for (const grant of grants) {
    // Retirement stays with the incumbent operational manager. Models cannot transfer it.
    if (grant.action === 'teams.retire')
      throw fail('FORBIDDEN', 'Desativar equipe é uma ação não delegável.');
    const authority = grant.scope === 'operation' ? grant.action : 'teams.write';
    if (!permits(actor, authority, actorState))
      throw fail('FORBIDDEN', 'Sua autoridade atual não permite conceder esta ação.');
  }
}

async function selectedModel(conn, cmd, data, lock) {
  if (cmd.kind === 'publish') {
    const [draft] = await query(
      conn,
      'SELECT id,name,base_role AS baseRole,grants,revision FROM app_access_profile_drafts WHERE id=?' +
        (lock ? ' FOR UPDATE' : ''),
      [cmd.profileId],
    );
    if (
      !draft ||
      draft.revision !== cmd.revision ||
      data.plans.some((plan) => plan.profileId === cmd.profileId && plan.revision >= cmd.revision)
    )
      throw fail('CONFLICT', 'O rascunho ou a revisão publicada mudou. Solicite nova prévia.');
    return {
      ...validateDraft({ ...draft, grants: JSON.parse(draft.grants) }, data.teams),
      profileId: cmd.profileId,
      revision: draft.revision,
    };
  }
  const revisions = data.plans.filter((plan) => plan.profileId === cmd.profileId);
  const model = revisions.find((plan) => plan.revision === cmd.revision);
  if (!model || (cmd.kind === 'assign' && revisions.at(-1).revision !== cmd.revision))
    throw fail('CONFLICT', 'A revisão publicada mudou. Solicite nova prévia.');
  const value = { ...model, grants: JSON.parse(model.grants) };
  // A rollback can keep obsolete scope references, but the effective barriers below
  // prevent it from granting access. New assignments validate current prerequisites.
  return cmd.kind === 'rollback' ? value : { ...value, ...validateDraft(value, data.teams) };
}

async function plan(conn, actor, cmd, revision, lock) {
  const data = await snapshot(conn, lock);
  const acting = data.users.find(({ id }) => id === actor.id);
  const actorState = data.effective.get(actor.id);
  const model = models.includes(cmd.kind) ? await selectedModel(conn, cmd, data, lock) : null;
  if (model) canDelegate(acting, actorState, model.grants);
  if (cmd.kind === 'delegate' && !permits(acting, 'teams.write', actorState))
    throw fail('FORBIDDEN', 'Sua autoridade atual não permite delegar esta equipe.');
  const ids =
    cmd.kind === 'publish'
      ? [...data.effective.values()]
          .filter((state) => state.profileId === cmd.profileId)
          .map(({ id }) => id)
      : [cmd.userId];
  const updates = [];
  for (const id of ids) {
    const user = data.users.find((entry) => entry.id === id);
    if (!user && cmd.kind === 'publish') continue;
    if (
      !user ||
      (cmd.kind !== 'publish' && !user.eligible) ||
      (model && Number(user.perfil) !== Number(model.baseRole))
    )
      throw fail('FORBIDDEN', 'A conta ou o perfil-base não é elegível.');
    const old = data.effective.get(id) ?? empty;
    const next = { ...old };
    const caps = capabilities(user, data);
    if (model) {
      if (
        cmd.kind === 'rollback' &&
        (old.profileId !== model.profileId || !(model.revision < old.revision))
      )
        throw fail(
          'FORBIDDEN',
          'O recuo exige uma versão anterior do modelo atualmente atribuído.',
        );
      Object.assign(next, {
        profileId: model.profileId,
        revision: model.revision,
        modelRole: model.baseRole,
        grants: model.grants,
      });
      if (cmd.kind === 'assign' && cmd.restore) {
        next.denials = old.denials.filter(
          (entry) =>
            !model.grants.some(
              (grant) =>
                grant.action === entry.action &&
                (entry.teamId === null || grant.teamIds?.includes(entry.teamId)),
            ),
        );
      }
    } else if (cmd.kind === 'delegate') {
      if (
        !(Number(user.perfil) === 3 || (Number(user.perfil) === 4 && user.professional_id)) ||
        cmd.teamIds.some(
          (teamId) =>
            !data.teams.some(({ id }) => id === teamId) || !data.memberships.get(id)?.has(teamId),
        )
      )
        throw fail('FORBIDDEN', 'A delegação exige perfil e filiação vigentes, dentro do teto.');
      const previouslyDelegated = delegatedTeams(user, old);
      next.delegations = delegationFor(user, cmd.teamIds);
      next.denials = old.denials.filter(
        (entry) =>
          !(
            entry.action === 'work.queue' &&
            cmd.teamIds.includes(entry.teamId) &&
            !previouslyDelegated.includes(entry.teamId)
          ),
      );
    } else next.label = cmd.label;
    if (cmd.kind === 'rollback')
      next.denials = fenceRights(next.denials, diff(user, old, next, caps).gain);
    const delta = diff(user, old, next, caps);
    if (id === actor.id && delta.gain.length)
      throw fail('FORBIDDEN', 'A mudança elevaria seu próprio acesso.');
    next.denials = fenceRights(next.denials, delta.loss);
    updates.push({ id, next, eligible: !!user.eligible, ...delta });
  }
  const remaining = data.managers.filter(({ id }) => {
    const user = data.users.find((entry) => entry.id === id);
    const next = updates.find((entry) => entry.id === id)?.next ?? data.effective.get(id);
    return user && canRecover(user, next);
  });
  if (!remaining.length)
    throw fail('FORBIDDEN', 'A mudança retiraria o último gestor validado com recuperação.');
  const risk = {
    revision,
    actor: actor.id,
    authority: actorState ?? null,
    command: cmd,
    model,
    updates,
    remaining: remaining.map(({ id }) => id),
  };
  const token = createHash('sha256').update(JSON.stringify(risk)).digest('hex');
  return {
    model,
    updates,
    result: {
      revision,
      token,
      affected: updates.filter(
        ({ eligible, gain, loss }) => eligible && (gain.length || loss.length),
      ).length,
      changes: updates
        .filter(({ eligible }) => eligible)
        .map(({ id, gain, loss }) => ({ id, gain, loss })),
    },
  };
}

async function overview(db, actor) {
  return transaction(
    db,
    async (conn) => {
      await currentManager(conn, actor);
      const { users, teams, memberships, plans, effective } = await snapshot(conn);
      return {
        revision: await policyRevision(conn),
        teams,
        publications: plans.map(({ profileId, revision, baseRole, name }) => ({
          profileId,
          revision,
          baseRole,
          name,
        })),
        accounts: users
          .filter(({ eligible }) => eligible)
          .map((account) => {
            const { id, name, perfil, professional_id } = account;
            const state = effective.get(id) ?? empty;
            return {
              id,
              name,
              role: perfil,
              profileId: state.profileId,
              revision: state.revision,
              label: state.label,
              delegations: delegatedTeams(account, state),
              canSupervise:
                Number(perfil) === 3 || (Number(perfil) === 4 && Boolean(professional_id)),
              teams: [...(memberships.get(id) ?? [])],
            };
          }),
      };
    },
    { repeatableRead: true },
  );
}

async function preview(db, actor, input) {
  const command = normalized(input);
  return transaction(
    db,
    async (conn) => {
      await currentManager(conn, actor);
      return (await plan(conn, actor, command, await policyRevision(conn), false)).result;
    },
    { repeatableRead: true },
  );
}

async function confirm(db, actor, input) {
  const command = normalized(input);
  if (
    typeof input.operationId !== 'string' ||
    !uuid.test(input.operationId) ||
    typeof input.token !== 'string' ||
    !/^[a-f0-9]{64}$/.test(input.token) ||
    !Number.isSafeInteger(input.policyRevision)
  )
    throw fail('VALIDATION', 'Solicite uma prévia antes de confirmar.');
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([actor.id, command, input.token, input.policyRevision]))
    .digest('hex');
  return transaction(db, async (conn) => {
    const revision = await policyRevision(conn, true);
    await currentManager(conn, actor, true);
    const [receipt] = await query(
      conn,
      'SELECT fingerprint,result FROM app_access_operations WHERE id=?',
      [input.operationId],
    );
    if (receipt) {
      if (receipt.fingerprint !== fingerprint) throw fail('CONFLICT', 'Este pedido já foi usado.');
      return JSON.parse(receipt.result);
    }
    if (revision !== input.policyRevision)
      throw fail('CONFLICT', 'O acesso vigente mudou. Solicite nova prévia.');
    const next = await plan(conn, actor, command, revision, true);
    if (next.result.token !== input.token)
      throw fail('CONFLICT', 'O impacto ou a autoridade mudou. Solicite nova prévia.');
    if (command.kind === 'publish')
      await query(
        conn,
        'INSERT INTO app_access_profile_revisions (profile_id,revision,base_role,grants) VALUES (?,?,?,?)',
        [
          next.model.profileId,
          next.model.revision,
          next.model.baseRole,
          JSON.stringify(next.model.grants),
        ],
      );
    for (const { id, next: state } of next.updates) {
      await query(
        conn,
        `INSERT INTO app_access_subjects (user_id,profile_id,profile_revision,delegations,denials,label) VALUES (?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE profile_id=VALUES(profile_id),profile_revision=VALUES(profile_revision),
         delegations=VALUES(delegations),denials=VALUES(denials),label=VALUES(label)`,
        [
          id,
          state.profileId,
          state.revision,
          JSON.stringify(state.delegations),
          JSON.stringify(state.denials),
          state.label,
        ],
      );
    }
    const result = {
      revision: revision + 1,
      accounts: next.updates
        .filter(({ eligible, gain, loss }) => eligible && (gain.length || loss.length))
        .map(({ id }) => id),
      operationId: input.operationId,
    };
    await query(conn, 'UPDATE app_access_policy_state SET revision=revision+1 WHERE singleton=1');
    await query(
      conn,
      'INSERT INTO app_access_operations (id,actor_id,fingerprint,result) VALUES (?,?,?,?)',
      [input.operationId, actor.id, fingerprint, JSON.stringify(result)],
    );
    await query(
      conn,
      'INSERT INTO app_audit (actor_id,action,resource_id,details) VALUES (?,?,?,?)',
      [
        actor.id,
        'access.' + command.kind,
        command.userId ?? command.profileId,
        JSON.stringify({
          command,
          revision: result.revision,
          changes: next.updates.map(({ id, next, eligible, gain, loss }) => ({
            id,
            modelRevision: next.revision,
            eligible,
            gain,
            loss,
          })),
          operationId: input.operationId,
        }),
      ],
    );
    return result;
  });
}

async function protectRecoverer(conn, userId) {
  await policyRevision(conn, true);
  const [target] = await query(conn, 'SELECT id,perfil FROM tab_usuarios WHERE id=? AND status=1', [
    userId,
  ]);
  if (
    !target ||
    Number(target.perfil) !== 1 ||
    !canRecover(target, (await subjects(conn, [userId])).get(userId))
  )
    return;
  const { users, managers, effective } = await snapshot(conn, true);
  if (
    !managers.some(
      ({ id }) =>
        id !== userId &&
        canRecover(
          users.find((entry) => entry.id === id),
          effective.get(id),
        ),
    )
  )
    throw fail('FORBIDDEN', 'Esta mudança retiraria o último gestor validado com recuperação.');
}

async function outcome(db, actor, id) {
  requireLegacyAccess(actor, 'profiles.drafts');
  if (typeof id !== 'string' || !uuid.test(id)) throw fail('VALIDATION', 'Pedido inválido.');
  const [receipt] = await query(
    db,
    'SELECT result FROM app_access_operations WHERE id=? AND actor_id=?',
    [id, actor.id],
  );
  if (!receipt) throw fail('NOT_FOUND', 'Pedido ainda não confirmado.');
  return JSON.parse(receipt.result);
}

module.exports = { overview, preview, confirm, outcome, protectRecoverer };
