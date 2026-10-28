-- Align session ownership with the legacy user ID collation.
-- MariaDB 11.8 defaults differ from the legacy tables' utf8mb4_general_ci.
ALTER TABLE app_sessions MODIFY user_id VARCHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL;
-- Provider identifiers must remain case-sensitive, including receipt reconciliation.
ALTER TABLE app_receipts MODIFY account VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  MODIFY provider_id VARCHAR(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;
