-- New observations only. Historical entries retain their original timestamps and versions.
ALTER TABLE app_journey_sessions
  ADD COLUMN IF NOT EXISTS first_claim_ms BIGINT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS selected_option VARCHAR(50) NULL;

CREATE TABLE IF NOT EXISTS app_journey_corrections (
  actor_id VARCHAR(36) NOT NULL,
  operation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  queue_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  from_team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  to_team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  protocol VARCHAR(100) NOT NULL,
  expected_revision INT UNSIGNED NOT NULL,
  reason ENUM('wrong_destination','ambiguous_option','other_administrative') NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (actor_id,operation_id),
  KEY idx_journey_correction_entry (queue_id,created_at),
  CONSTRAINT fk_journey_correction_entry FOREIGN KEY (queue_id) REFERENCES app_journey_sessions(queue_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
