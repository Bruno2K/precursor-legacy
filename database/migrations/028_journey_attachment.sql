CREATE TABLE IF NOT EXISTS app_journey_attachments (
  scope CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  mime VARCHAR(16) CHARACTER SET ascii NOT NULL,
  content MEDIUMBLOB NOT NULL,
  actor_id VARCHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (scope,id),
  CONSTRAINT ck_journey_attachment_mime CHECK (mime IN ('image/png','image/jpeg'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
