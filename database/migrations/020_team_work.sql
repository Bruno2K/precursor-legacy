-- A waiting handoff retains the active session and has an empty legacy owner.
ALTER TABLE tab_atendein
  ADD COLUMN IF NOT EXISTS work_team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN IF NOT EXISTS work_revision INT UNSIGNED NOT NULL DEFAULT 0,
  ADD INDEX IF NOT EXISTS idx_work_team_waiting (work_team_id,fkto,dtin);

CREATE TABLE IF NOT EXISTS app_team_work_events (
  actor_id VARCHAR(36) NOT NULL,
  operation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  session_id VARCHAR(36) NOT NULL,
  action ENUM('claim','handoff') NOT NULL,
  from_team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  to_team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  expected_revision INT UNSIGNED NULL,
  recorded_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (actor_id,operation_id),
  KEY idx_team_work_session (session_id,recorded_at),
  FOREIGN KEY (from_team_id) REFERENCES app_teams(id),
  FOREIGN KEY (to_team_id) REFERENCES app_teams(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
