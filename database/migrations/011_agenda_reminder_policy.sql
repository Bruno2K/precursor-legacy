-- One policy per installation. Activation requires an explicit decision.
CREATE TABLE IF NOT EXISTS app_agenda_reminder_policy (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  paused BOOLEAN NOT NULL DEFAULT TRUE,
  lead_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 1440,
  window_start SMALLINT UNSIGNED NOT NULL DEFAULT 540,
  window_end SMALLINT UNSIGNED NOT NULL DEFAULT 1080,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  CONSTRAINT ck_reminder_policy_singleton CHECK (id=1),
  CONSTRAINT ck_reminder_policy_lead CHECK (lead_minutes BETWEEN 15 AND 10080),
  CONSTRAINT ck_reminder_policy_window CHECK (window_start<window_end AND window_end<=1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO app_agenda_reminder_policy (id) VALUES (1) ON DUPLICATE KEY UPDATE id=VALUES(id);

CREATE TABLE IF NOT EXISTS app_agenda_reminder_permissions (
  contact_link_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  allowed BOOLEAN NOT NULL,
  origin ENUM('in_person','phone','clinic_record') NOT NULL,
  actor_id VARCHAR(36) NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_reminder_permission_link FOREIGN KEY (contact_link_id)
    REFERENCES app_patient_contact_links (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS app_agenda_reminder_opposition (
  contact_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  actor_id VARCHAR(36) NOT NULL,
  opposed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_reminder_opposition_contact FOREIGN KEY (contact_id)
    REFERENCES app_patient_contacts (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
