ALTER TABLE app_agenda_bookings
  ADD COLUMN IF NOT EXISTS status ENUM('scheduled','cancelled','completed','no_show') NOT NULL DEFAULT 'scheduled',
  ADD COLUMN IF NOT EXISTS revision INT UNSIGNED NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS active_request_slot TINYINT UNSIGNED
    AS (IF(status='cancelled',NULL,1)) PERSISTENT,
  ADD UNIQUE INDEX IF NOT EXISTS uq_agenda_booking_active_request (request_id,active_request_slot),
  DROP INDEX IF EXISTS uq_agenda_booking_request;

CREATE TABLE IF NOT EXISTS app_agenda_booking_events (
  booking_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision INT UNSIGNED NOT NULL,
  action ENUM('rescheduled','cancelled','completed','no_show','attendance_corrected') NOT NULL,
  reason ENUM('patient_request','clinic_request','scheduling_error','attendance_record_error') NULL,
  previous_status ENUM('scheduled','cancelled','completed','no_show') NOT NULL,
  status ENUM('scheduled','cancelled','completed','no_show') NOT NULL,
  previous_start_ms BIGINT UNSIGNED NOT NULL,
  previous_end_ms BIGINT UNSIGNED NOT NULL,
  start_ms BIGINT UNSIGNED NOT NULL,
  end_ms BIGINT UNSIGNED NOT NULL,
  actor_id VARCHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (booking_id,revision),
  CONSTRAINT fk_agenda_event_booking FOREIGN KEY (booking_id) REFERENCES app_agenda_bookings (id),
  CONSTRAINT ck_agenda_event_revision CHECK (revision>=2)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
