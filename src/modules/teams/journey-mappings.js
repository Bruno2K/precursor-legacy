'use strict';
const { query, transaction } = require('../../platform/database');
const { fail } = require('../../platform/security');

function routeNodes(graph) {
  return (graph ? JSON.parse(graph).nodes : []).filter(
    (node) => node.type === 'route' && node.sector,
  );
}

async function inventory(conn) {
  const channels = await query(
    conn,
    'SELECT scope, draft, published_version FROM app_journey_channels ORDER BY scope',
  );
  const memberships = await query(
    conn,
    `SELECT s.scope,s.name,s.operator_id,u.nome AS member,u.status=1 AS active
     FROM app_journey_sectors s LEFT JOIN tab_usuarios u ON u.id=s.operator_id ORDER BY s.name,u.nome`,
  );
  const versions = await query(
    conn,
    `SELECT v.scope,v.version,v.graph FROM app_journey_versions v ORDER BY v.version DESC`,
  );
  const sessions = await query(
    conn,
    `SELECT scope,sector,state,COUNT(*) AS total FROM app_journey_sessions
     WHERE sector IS NOT NULL GROUP BY scope,sector,state`,
  );
  const mappings = await query(conn, 'SELECT * FROM app_team_journey_mappings');
  return channels.map(({ scope, draft, published_version: publishedVersion }) => {
    const sectors = new Map();
    function sector(label) {
      if (!sectors.has(label))
        sectors.set(label, {
          name: label,
          registered: false,
          members: [],
          draft: [],
          versions: [],
          sessions: [],
        });
      return sectors.get(label);
    }
    for (const row of memberships.filter((entry) => entry.scope === scope)) {
      const entry = sector(row.name);
      entry.registered = true;
      if (row.operator_id) entry.members.push({ name: row.member, active: !!row.active });
    }
    for (const node of routeNodes(draft)) sector(node.sector).draft.push(node.name);
    for (const row of versions.filter((entry) => entry.scope === scope)) {
      const links = new Map(
        mappings
          .filter((entry) => entry.scope === scope && entry.journey_version === row.version)
          .map((entry) => [entry.node_id, entry.team_id]),
      );
      for (const node of routeNodes(row.graph)) {
        sector(node.sector).versions.push({
          version: row.version,
          node: node.id,
          name: node.name,
          teamId: links.get(node.id) ?? null,
        });
      }
    }
    for (const row of sessions.filter((entry) => entry.scope === scope))
      sector(row.sector).sessions.push({ state: row.state, total: Number(row.total) });
    return { scope, publishedVersion, sectors: [...sectors.values()] };
  });
}

async function saveMapping(db, actor, input, requireDestination, authorize = async () => {}) {
  const { scope, version, node, teamId, expectedTeamId } = input ?? {};
  if (
    typeof scope !== 'string' ||
    !/^[a-f0-9]{64}$/.test(scope) ||
    !Number.isInteger(version) ||
    version < 1 ||
    typeof node !== 'string' ||
    !/^[a-z0-9-]{1,36}$/.test(node) ||
    (expectedTeamId !== null && typeof expectedTeamId !== 'string')
  )
    throw fail('VALIDATION', 'Selecione uma etapa publicada e uma equipe.');
  return transaction(db, async (conn) => {
    await authorize(conn);
    const [channel] = await query(
      conn,
      'SELECT published_version FROM app_journey_channels WHERE scope=? FOR UPDATE',
      [scope],
    );
    if (channel?.published_version !== version)
      throw fail('CONFLICT', 'A versão publicada mudou. Atualize o inventário.');
    const [published] = await query(
      conn,
      'SELECT graph FROM app_journey_versions WHERE scope=? AND version=?',
      [scope, version],
    );
    if (!routeNodes(published?.graph).some((entry) => entry.id === node))
      throw fail('NOT_FOUND', 'Referência de setor não encontrada.');
    const team = await requireDestination(conn, 'conversation', teamId);
    const key = [scope, version, node];
    const [current] = await query(
      conn,
      'SELECT team_id FROM app_team_journey_mappings WHERE scope=? AND journey_version=? AND node_id=? FOR UPDATE',
      key,
    );
    if ((current?.team_id ?? null) !== expectedTeamId)
      throw fail('CONFLICT', 'O mapeamento mudou. Atualize o inventário antes de confirmar.');
    if (current?.team_id !== team.id) {
      await query(
        conn,
        `INSERT INTO app_team_journey_mappings (scope,journey_version,node_id,team_id) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE team_id=VALUES(team_id)`,
        [...key, team.id],
      );
      await query(conn, 'INSERT INTO app_audit (actor_id,action,resource_id) VALUES (?,?,?)', [
        actor.id,
        'team.journey_mapping_prepared',
        team.id,
      ]);
    }
    return { teamId: team.id };
  });
}

module.exports = { inventory, saveMapping };
