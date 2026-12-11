-- Composite references retain the exact professional, patient and optional conversation scope.
ALTER TABLE app_agenda_services
  ADD UNIQUE INDEX IF NOT EXISTS uq_agenda_service_identity (id,professional_id);
ALTER TABLE app_conversation_patient_contexts
  ADD UNIQUE INDEX IF NOT EXISTS uq_conversation_patient_scope (id,session_id,patient_id);
ALTER TABLE app_attendance_requests
  ADD UNIQUE INDEX IF NOT EXISTS uq_attendance_request_scope (id,session_id,context_id);

CREATE TABLE IF NOT EXISTS app_agenda_bookings (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  professional_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  service_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  patient_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  session_id VARCHAR(36) NULL,
  context_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  duration_minutes SMALLINT UNSIGNED NOT NULL,
  start_ms BIGINT UNSIGNED NOT NULL,
  end_ms BIGINT UNSIGNED NOT NULL,
  created_by VARCHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_agenda_booking_operation (operation_id),
  UNIQUE KEY uq_agenda_booking_request (request_id),
  KEY idx_agenda_booking_capacity (professional_id,start_ms,end_ms),
  CONSTRAINT fk_agenda_booking_service FOREIGN KEY (service_id,professional_id)
    REFERENCES app_agenda_services (id,professional_id),
  CONSTRAINT fk_agenda_booking_patient FOREIGN KEY (patient_id) REFERENCES app_patients (id),
  CONSTRAINT fk_agenda_booking_context FOREIGN KEY (context_id,session_id,patient_id)
    REFERENCES app_conversation_patient_contexts (id,session_id,patient_id),
  CONSTRAINT fk_agenda_booking_request FOREIGN KEY (request_id,session_id,context_id)
    REFERENCES app_attendance_requests (id,session_id,context_id),
  CONSTRAINT ck_agenda_booking_scope CHECK (
    (session_id IS NULL AND context_id IS NULL AND request_id IS NULL)
    OR (session_id IS NOT NULL AND context_id IS NOT NULL)
  ),
  CONSTRAINT ck_agenda_booking_interval CHECK (
    duration_minutes BETWEEN 1 AND 1440 AND end_ms = start_ms + duration_minutes * 60000
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
