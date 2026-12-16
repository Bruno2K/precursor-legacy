'use strict';
const { createHash } = require('node:crypto');
const { eligible, sectorMatch } = require('../journeys/repository');

// The same eligibility rule serves the legacy next action and the explicit intake list.
const intakeScope = `NOT EXISTS (
  SELECT 1 FROM app_journey_sessions j WHERE j.queue_id=q.sessionBotCcs AND j.sector IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM app_journey_sectors s WHERE ${sectorMatch} AND s.operator_id=?)
    AND EXISTS (SELECT 1 FROM app_journey_sectors s JOIN tab_usuarios u ON u.id=s.operator_id AND ${eligible}
      WHERE ${sectorMatch} AND (SELECT COUNT(*) FROM tab_atendein a WHERE a.fkto=u.id) < ?)
)`;

function intakeKey(row) {
  return createHash('sha256')
    .update(JSON.stringify([String(row.mobile), row.dtin, row.sessionBotCcs, row.protocolo]))
    .digest('hex');
}

module.exports = { intakeScope, intakeKey };
