ALTER TABLE tab_usuarios
  ADD COLUMN IF NOT EXISTS work_absent BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE app_team_work_events
  ADD COLUMN IF NOT EXISTS requested_team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN IF NOT EXISTS coverage_choice ENUM('original','contingency','waiting') NULL;

CREATE TABLE IF NOT EXISTS app_work_contingency (
  singleton TINYINT UNSIGNED PRIMARY KEY,
  team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 0,
  FOREIGN KEY (team_id) REFERENCES app_teams(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

INSERT IGNORE INTO app_work_contingency (singleton) VALUES (1);

CREATE TABLE IF NOT EXISTS app_work_coverage (
  kind ENUM('intake','handoff') NOT NULL,
  work_id VARCHAR(36) NOT NULL,
  state ENUM('ready','waiting','claimed') NOT NULL,
  original_team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  reason ENUM('direct','no_coverage','contingency_unavailable') NOT NULL,
  entered_ms BIGINT UNSIGNED NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (kind,work_id),
  KEY idx_work_coverage_queue (state,team_id,entered_ms),
  FOREIGN KEY (original_team_id) REFERENCES app_teams(id),
  FOREIGN KEY (team_id) REFERENCES app_teams(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
