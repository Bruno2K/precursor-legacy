-- MariaDB 11.8. Select the target database explicitly. Backup and rehearse first.
-- Additive migration: never drops legacy data. DDL is not transactionally rolled back.
ALTER TABLE tab_usuarios MODIFY senha VARCHAR(255) NOT NULL;
ALTER TABLE tab_ativo ADD COLUMN IF NOT EXISTS codigo_template VARCHAR(250) NULL;
ALTER TABLE tab_ativo MODIFY cpf VARCHAR(50) NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  INDEX idx_session_user (user_id), INDEX idx_session_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS app_audit (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_id VARCHAR(36) NOT NULL,
  action VARCHAR(100) NOT NULL,
  resource_id VARCHAR(100) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_audit_actor_time (actor_id,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS app_inbox (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  event_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  kind VARCHAR(20) NOT NULL,
  payload LONGTEXT NOT NULL,
  state VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  processed_at DATETIME(3) NULL,
  INDEX idx_inbox_pending (state,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS app_receipts (
  account VARCHAR(100) NOT NULL,
  provider_id VARCHAR(512) NOT NULL,
  ack INT NOT NULL DEFAULT 0,
  PRIMARY KEY (account,provider_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS app_outbox (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  client_key VARCHAR(100) NOT NULL UNIQUE,
  endpoint VARCHAR(50) NOT NULL,
  payload LONGTEXT NOT NULL,
  payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state VARCHAR(20) NOT NULL DEFAULT 'pending',
  provider_id VARCHAR(512) NULL,
  error_code VARCHAR(60) NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  attempted_at DATETIME(3) NULL,
  finished_at DATETIME(3) NULL,
  INDEX idx_outbox_pending (state,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
