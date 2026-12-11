-- One configuration per channel account in the clinic's database.
ALTER TABLE app_inbox ADD COLUMN IF NOT EXISTS arrival_seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE;

ALTER TABLE tab_filain ADD INDEX IF NOT EXISTS idx_queue_intake (sessionBotCcs);

CREATE TABLE IF NOT EXISTS app_journey_channels (
  scope CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  revision INT UNSIGNED NOT NULL DEFAULT 0,
  last_version INT UNSIGNED NOT NULL DEFAULT 0,
  published_version INT UNSIGNED NULL,
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  draft JSON NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_journey_versions (
  scope CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version INT UNSIGNED NOT NULL,
  graph JSON NOT NULL,
  published_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (scope,version),
  CONSTRAINT fk_journey_version_channel FOREIGN KEY (scope) REFERENCES app_journey_channels (scope)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_journey_sectors (
  scope CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(50) NOT NULL,
  operator_id VARCHAR(36) NOT NULL,
  PRIMARY KEY (scope,name,operator_id),
  CONSTRAINT fk_journey_sector_channel FOREIGN KEY (scope) REFERENCES app_journey_channels (scope)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_journey_sessions (
  queue_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  scope CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  address_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version INT UNSIGNED NULL,
  mode ENUM('simulated','blocked') NOT NULL,
  state ENUM('automation','human','released') NOT NULL,
  node_key VARCHAR(36) NULL,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  steps TINYINT UNSIGNED NOT NULL DEFAULT 0,
  last_ms BIGINT UNSIGNED NOT NULL DEFAULT 0,
  due_ms BIGINT UNSIGNED NULL,
  intent VARCHAR(24) NULL,
  reason VARCHAR(32) NULL,
  sector VARCHAR(50) NULL,
  claimed_session VARCHAR(36) NULL,
  UNIQUE KEY uq_journey_claimed (claimed_session),
  KEY idx_journey_scope_state (scope,state),
  KEY idx_journey_due (state,due_ms),
  KEY idx_journey_address (address_key,state),
  CONSTRAINT fk_journey_session_version FOREIGN KEY (scope,version) REFERENCES app_journey_versions (scope,version),
  CONSTRAINT fk_journey_session_intake FOREIGN KEY (queue_id) REFERENCES app_response_intakes (queue_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_journey_metrics (
  scope CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version INT UNSIGNED NOT NULL,
  mode ENUM('simulated','blocked') NOT NULL,
  day DATE NOT NULL,
  event VARCHAR(24) NOT NULL,
  reason VARCHAR(32) NOT NULL,
  total BIGINT UNSIGNED NOT NULL DEFAULT 1,
  PRIMARY KEY (scope,version,mode,day,event,reason)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
