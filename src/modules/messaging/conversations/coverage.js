'use strict';
const { query } = require('../../../platform/database');
const { subjects, permits } = require('../../access');

const mappedQueueStatus = 10;
const operatorScope = "u.perfil=3 AND u.status=1 AND LOWER(u.bloqueado)<>'sim'";
const available = operatorScope + ' AND u.userLock=1 AND u.work_absent=0';

async function coveredTeams(conn, onlineIds) {
  if (!onlineIds.length) return new Set();
  const candidates = await query(
    conn,
    `SELECT u.id,m.team_id AS teamId FROM app_team_members m JOIN tab_usuarios u ON u.id=m.user_id
     WHERE ${available} AND u.id IN (?)`,
    [onlineIds],
  );
  return coveredCandidates(conn, candidates);
}

async function coveredCandidates(conn, candidates) {
  const states = await subjects(conn, [...new Set(candidates.map(({ id }) => id))]);
  return new Set(
    candidates
      .filter(({ id, teamId }) =>
        permits({ id, perfil: 3 }, 'work.claim', states.get(id), {
          teamId,
          member: true,
          acceptsConversations: true,
        }),
      )
      .map(({ teamId }) => teamId),
  );
}

async function coveredTeam(conn, teamId, online, exclude = '') {
  if (!teamId) return null;
  const [team] = await query(
    conn,
    'SELECT id,name,receives_conversations FROM app_teams WHERE id=? FOR UPDATE',
    [teamId],
  );
  if (!team?.receives_conversations) return null;
  const candidates = await query(
    conn,
    `SELECT u.id,m.team_id AS teamId FROM app_team_members m JOIN tab_usuarios u ON u.id=m.user_id
     WHERE m.team_id=? AND ${available} AND u.id<>? ORDER BY u.id FOR UPDATE`,
    [teamId, exclude],
  );
  const connected = new Set(online());
  return (
    await coveredCandidates(
      conn,
      candidates.filter(({ id }) => connected.has(id)),
    )
  ).has(teamId)
    ? team
    : null;
}

async function contingency(conn) {
  const [settings] = await query(
    conn,
    'SELECT team_id AS teamId,revision FROM app_work_contingency WHERE singleton=1 FOR UPDATE',
  );
  return settings;
}

async function placement(conn, original, online, exclude) {
  const direct = await coveredTeam(conn, original, online, exclude);
  if (direct) return { kind: 'original', teamId: direct.id, name: direct.name };
  const { teamId } = await contingency(conn);
  const alternate = teamId !== original && (await coveredTeam(conn, teamId, online, exclude));
  return alternate
    ? { kind: 'contingency', teamId: alternate.id, name: alternate.name }
    : { kind: 'waiting', teamId: null };
}

async function saveCoverage(conn, { kind, workId, original, choice, entered }) {
  await query(
    conn,
    `INSERT INTO app_work_coverage (kind,work_id,state,original_team_id,team_id,reason,entered_ms)
     VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE state=VALUES(state),
     original_team_id=VALUES(original_team_id),team_id=VALUES(team_id),reason=VALUES(reason),
     revision=revision+1`,
    [
      kind,
      workId,
      choice.teamId ? 'ready' : 'waiting',
      original,
      choice.teamId,
      choice.kind === 'original'
        ? 'direct'
        : choice.teamId
          ? 'no_coverage'
          : 'contingency_unavailable',
      entered,
    ],
  );
}

async function previewPlacement(conn, original, online, unavailable = false) {
  if (original && !unavailable) return placement(conn, original, online);
  if (original) {
    const { teamId } = await contingency(conn);
    const alternate = teamId !== original && (await coveredTeam(conn, teamId, online));
    return alternate
      ? { kind: 'contingency', teamId: alternate.id, name: alternate.name }
      : { kind: 'waiting', teamId: null };
  }
  const { teamId } = await contingency(conn);
  if (!teamId) return { kind: 'waiting', teamId: null, original: null };
  return { ...(await placement(conn, teamId, online)), original: teamId };
}

async function journeyArrival(conn, row, original, online) {
  const [intake] = await query(
    conn,
    `SELECT COALESCE(i.entered_ms,UNIX_TIMESTAMP(q.dtin)*1000) AS entered
     FROM tab_filain q LEFT JOIN app_response_intakes i ON i.queue_id=q.sessionBotCcs
     WHERE q.sessionBotCcs=? FOR UPDATE`,
    [row.queue_id],
  );
  if (!intake) return null;
  const choice = await previewPlacement(conn, original, online);
  const destination = choice.original ?? original ?? null;
  await saveCoverage(conn, {
    kind: 'intake',
    workId: row.queue_id,
    original: destination,
    choice,
    entered: intake.entered,
  });
  return { ...choice, original: destination };
}

async function mappedArrival(conn, row, route, online) {
  const [mapping] = await query(
    conn,
    `SELECT team_id FROM app_team_journey_mappings
     WHERE scope=? AND journey_version=? AND node_id=? FOR UPDATE`,
    [row.scope, row.version, route],
  );
  if (!mapping) return false;
  return journeyArrival(conn, row, mapping.team_id, online);
}

module.exports = {
  mappedQueueStatus,
  operatorScope,
  available,
  coveredTeam,
  coveredTeams,
  contingency,
  placement,
  saveCoverage,
  mappedArrival,
  journeyArrival,
  previewPlacement,
};
