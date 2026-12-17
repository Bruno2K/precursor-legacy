CREATE TABLE IF NOT EXISTS app_journey_draft_revisions (
  scope CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision INT UNSIGNED NOT NULL,
  graph JSON NOT NULL,
  actor_id VARCHAR(36) NOT NULL,
  actor_name VARCHAR(200) NOT NULL,
  restored_from INT UNSIGNED NULL,
  saved_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (scope, revision),
  CONSTRAINT fk_journey_draft_revision_channel FOREIGN KEY (scope) REFERENCES app_journey_channels (scope)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

ALTER TABLE app_journey_sessions ADD COLUMN IF NOT EXISTS draft_variables JSON NULL;
