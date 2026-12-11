-- Native schedule configuration. No professionals, services or patient data are imported.
CREATE TABLE IF NOT EXISTS app_agenda_settings (
  id TINYINT UNSIGNED NOT NULL,
  time_zone VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (id),
  CONSTRAINT ck_agenda_single_clinic CHECK (id=1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

INSERT INTO app_agenda_settings (id) VALUES (1) ON DUPLICATE KEY UPDATE id=VALUES(id);

-- The professional row is also the capacity lock, including when there are no blocks or bookings.
CREATE TABLE IF NOT EXISTS app_agenda_professionals (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  display_name VARCHAR(100) NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  CONSTRAINT ck_agenda_professional_revision CHECK (revision>=1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_agenda_services (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  professional_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  display_name VARCHAR(100) NOT NULL,
  duration_minutes SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY idx_agenda_service_professional (professional_id,display_name,id),
  CONSTRAINT fk_agenda_service_professional FOREIGN KEY (professional_id) REFERENCES app_agenda_professionals (id),
  CONSTRAINT ck_agenda_service_duration CHECK (duration_minutes BETWEEN 1 AND 1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_agenda_hours (
  professional_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  weekday TINYINT UNSIGNED NOT NULL,
  start_minute SMALLINT UNSIGNED NOT NULL,
  end_minute SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (professional_id,weekday,start_minute),
  CONSTRAINT fk_agenda_hour_professional FOREIGN KEY (professional_id) REFERENCES app_agenda_professionals (id),
  CONSTRAINT ck_agenda_hour_weekday CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT ck_agenda_hour_range CHECK (start_minute<end_minute AND end_minute<=1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_agenda_blocks (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  professional_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  start_ms BIGINT UNSIGNED NOT NULL,
  end_ms BIGINT UNSIGNED NOT NULL,
  released_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_agenda_block_capacity (professional_id,released_at,start_ms,end_ms),
  CONSTRAINT fk_agenda_block_professional FOREIGN KEY (professional_id) REFERENCES app_agenda_professionals (id),
  CONSTRAINT ck_agenda_block_range CHECK (start_ms<end_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
