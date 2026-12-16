CREATE TABLE IF NOT EXISTS app_access_policy_state (
  singleton TINYINT UNSIGNED PRIMARY KEY,
  revision INT UNSIGNED NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

INSERT IGNORE INTO app_access_policy_state (singleton) VALUES (1);

CREATE TABLE IF NOT EXISTS app_access_profile_revisions (
  profile_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision INT UNSIGNED NOT NULL,
  base_role TINYINT UNSIGNED NOT NULL,
  grants JSON NOT NULL,
  PRIMARY KEY (profile_id,revision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_access_subjects (
  user_id VARCHAR(36) PRIMARY KEY,
  profile_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  profile_revision INT UNSIGNED NULL,
  delegations JSON NOT NULL,
  denials JSON NOT NULL,
  label VARCHAR(100) NULL,
  KEY idx_access_model (profile_id,profile_revision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_access_operations (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  actor_id VARCHAR(36) NOT NULL,
  fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  result JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
