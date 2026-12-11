-- Administrative recovery uses the existing patient, service and native capacity records.
CREATE TABLE IF NOT EXISTS app_agenda_wait_entries (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  context_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  patient_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  service_name VARCHAR(100) NOT NULL,
  preferred_professional_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  available_from_ms BIGINT UNSIGNED NOT NULL,
  available_until_ms BIGINT UNSIGNED NOT NULL,
  state ENUM('waiting','withdrawn','booked') NOT NULL DEFAULT 'waiting',
  active_slot TINYINT AS (IF(state='waiting',1,NULL)) PERSISTENT,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_wait_patient_service (patient_id,service_name,active_slot),
  KEY idx_wait_candidates (service_name,state,created_at,id),
  CONSTRAINT fk_wait_context FOREIGN KEY (context_id) REFERENCES app_conversation_patient_contexts (id),
  CONSTRAINT fk_wait_patient FOREIGN KEY (patient_id) REFERENCES app_patients (id),
  CONSTRAINT fk_wait_professional FOREIGN KEY (preferred_professional_id) REFERENCES app_agenda_professionals (id),
  CONSTRAINT ck_wait_availability CHECK (available_from_ms < available_until_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_agenda_recovery_offers (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  wait_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  duration_minutes SMALLINT UNSIGNED NOT NULL,
  expires_ms BIGINT UNSIGNED NOT NULL,
  state ENUM('pending','accepted','declined','expired','ineligible','manual_review','resolved_manually') NOT NULL DEFAULT 'pending',
  pending_slot TINYINT AS (IF(state='pending',1,NULL)) PERSISTENT,
  booking_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_recovery_pending_source (source_id,pending_slot),
  UNIQUE KEY uq_recovery_pending_patient (wait_id,pending_slot),
  CONSTRAINT fk_recovery_offer_wait FOREIGN KEY (wait_id) REFERENCES app_agenda_wait_entries (id),
  CONSTRAINT fk_recovery_offer_source FOREIGN KEY (source_id) REFERENCES app_agenda_bookings (id),
  CONSTRAINT fk_recovery_offer_booking FOREIGN KEY (booking_id) REFERENCES app_agenda_bookings (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_agenda_recovery_tasks (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  patient_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  context_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  booking_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  kind ENUM('no_show','follow_up') NOT NULL,
  due_date DATE NOT NULL,
  state ENUM('open','completed','corrected','rebooked','cancelled') NOT NULL DEFAULT 'open',
  UNIQUE KEY uq_recovery_task_booking (booking_id),
  KEY idx_recovery_task_patient (patient_id,state),
  KEY idx_recovery_task_queue (state,due_date,id),
  CONSTRAINT fk_recovery_task_patient FOREIGN KEY (patient_id) REFERENCES app_patients (id),
  CONSTRAINT fk_recovery_task_context FOREIGN KEY (context_id) REFERENCES app_conversation_patient_contexts (id),
  CONSTRAINT fk_recovery_task_booking FOREIGN KEY (booking_id) REFERENCES app_agenda_bookings (id),
  CONSTRAINT ck_recovery_task_source CHECK (
    (kind='no_show' AND booking_id IS NOT NULL)
    OR (kind='follow_up' AND booking_id IS NULL AND context_id IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_agenda_recovery_task_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  task_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state ENUM('open','completed','corrected','rebooked','cancelled') NOT NULL,
  due_date DATE NOT NULL,
  recorded_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_recovery_task_history (task_id,id),
  CONSTRAINT fk_recovery_event_task FOREIGN KEY (task_id) REFERENCES app_agenda_recovery_tasks (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

ALTER TABLE app_agenda_bookings ADD INDEX IF NOT EXISTS idx_agenda_booking_patient_future (patient_id,status,start_ms);
