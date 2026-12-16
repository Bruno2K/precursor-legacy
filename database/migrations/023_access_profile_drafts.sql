-- Drafts are independent of live accounts, sessions and entitlements.
CREATE TABLE IF NOT EXISTS app_access_profile_drafts (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  base_role TINYINT UNSIGNED NOT NULL,
  grants JSON NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  source_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  source_revision INT UNSIGNED NULL,
  creation_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_by VARCHAR(36) NOT NULL,
  updated_by VARCHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT ck_access_draft_role CHECK (base_role IN (1,3)),
  CONSTRAINT ck_access_draft_revision CHECK (revision >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
