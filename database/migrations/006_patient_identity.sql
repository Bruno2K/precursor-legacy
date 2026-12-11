-- Additive identity and authority records. No import from CRM or conversations.
CREATE TABLE IF NOT EXISTS app_patients (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  display_name VARCHAR(100) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_patient_contacts (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  mobile VARCHAR(15) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_patient_contact_mobile (mobile),
  CONSTRAINT ck_patient_contact_mobile CHECK (mobile REGEXP '^[0-9]{8,15}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_patient_contact_links (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  patient_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  contact_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  relationship ENUM('self','representative') NOT NULL,
  scope ENUM('administrative_scheduling') NOT NULL,
  verified_by VARCHAR(36) NOT NULL,
  verified_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  revoked_at DATETIME(3) NULL,
  replaces_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  active_slot TINYINT AS (IF(revoked_at IS NULL, 1, NULL)) PERSISTENT,
  PRIMARY KEY (id),
  UNIQUE KEY uq_patient_contact_link_identity (id,patient_id),
  UNIQUE KEY uq_patient_contact_link_active (patient_id,contact_id,active_slot),
  UNIQUE KEY uq_patient_contact_link_replacement (replaces_id),
  CONSTRAINT fk_patient_contact_link_patient FOREIGN KEY (patient_id) REFERENCES app_patients (id),
  CONSTRAINT fk_patient_contact_link_contact FOREIGN KEY (contact_id) REFERENCES app_patient_contacts (id),
  CONSTRAINT fk_patient_contact_link_previous FOREIGN KEY (replaces_id,patient_id)
    REFERENCES app_patient_contact_links (id,patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- The same session ID survives transfer and moves to history on close.
-- There is deliberately no foreign key to the legacy active conversation row.
CREATE TABLE IF NOT EXISTS app_conversation_patient_contexts (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  session_id VARCHAR(36) NOT NULL,
  patient_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  contact_link_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_patient BOOLEAN NOT NULL,
  resolved_by VARCHAR(36) NOT NULL,
  resolved_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  retired_at DATETIME(3) NULL,
  active_slot TINYINT AS (IF(retired_at IS NULL, 1, NULL)) PERSISTENT,
  PRIMARY KEY (id),
  UNIQUE KEY uq_conversation_patient_active (session_id,patient_id,active_slot),
  CONSTRAINT fk_conversation_patient_link FOREIGN KEY (contact_link_id,patient_id)
    REFERENCES app_patient_contact_links (id,patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
