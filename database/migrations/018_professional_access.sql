ALTER TABLE app_agenda_professionals
  ADD COLUMN IF NOT EXISTS category ENUM('medical','nursing','other') NULL,
  ADD COLUMN IF NOT EXISTS specialty VARCHAR(100) NULL;

CREATE TABLE IF NOT EXISTS app_professional_access (
  professional_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL UNIQUE,
  FOREIGN KEY (professional_id) REFERENCES app_agenda_professionals(id),
  FOREIGN KEY (user_id) REFERENCES tab_usuarios(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
