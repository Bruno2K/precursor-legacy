ALTER TABLE app_teams
  ADD COLUMN IF NOT EXISTS retired_at DATETIME(3) NULL;

ALTER TABLE app_work_coverage
  MODIFY COLUMN original_team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  MODIFY COLUMN reason ENUM('direct','no_coverage','contingency_unavailable','owner_revoked','team_retired') NOT NULL;

ALTER TABLE app_audit
  ADD COLUMN IF NOT EXISTS details JSON NULL,
  ADD INDEX IF NOT EXISTS idx_audit_resource_time (resource_id,created_at);
