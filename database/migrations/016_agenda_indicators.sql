-- Prospective intake and outbound attribution. No backfill of a missing observation.
CREATE TABLE IF NOT EXISTS app_response_intakes (
  queue_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  session_id VARCHAR(36) NULL,
  entered_ms BIGINT UNSIGNED NOT NULL,
  work_calendar JSON NULL,
  UNIQUE KEY uq_response_live_session (session_id),
  KEY idx_response_intake_period (entered_ms,queue_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_response_messages (
  outbox_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  queue_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  origin ENUM('human','automatic') NOT NULL,
  KEY idx_response_message_queue (queue_id,origin),
  CONSTRAINT fk_response_message_outbox FOREIGN KEY (outbox_id) REFERENCES app_outbox (id),
  CONSTRAINT fk_response_message_intake FOREIGN KEY (queue_id) REFERENCES app_response_intakes (queue_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Changes to the existing operating calendar become observable from this version onward.
CREATE TABLE IF NOT EXISTS app_response_calendars (
  revision INT UNSIGNED NOT NULL PRIMARY KEY,
  effective_ms BIGINT UNSIGNED NOT NULL,
  calendar JSON NULL,
  KEY idx_response_calendar_effective (effective_ms,revision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

ALTER TABLE app_agenda_services
  ADD COLUMN IF NOT EXISTS consultation_type ENUM('both','first_appointment','follow_up') NOT NULL DEFAULT 'both',
  ADD COLUMN IF NOT EXISTS admin_instruction VARCHAR(1000) NULL,
  ADD COLUMN IF NOT EXISTS quick_reply VARCHAR(1000) NULL,
  ADD COLUMN IF NOT EXISTS return_days SMALLINT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS waitlist_name VARCHAR(100) NULL;

ALTER TABLE app_attendance_requests ADD INDEX IF NOT EXISTS idx_request_created (created_at,id);
ALTER TABLE app_agenda_bookings ADD INDEX IF NOT EXISTS idx_booking_start (start_ms,id);
ALTER TABLE app_agenda_booking_events ADD INDEX IF NOT EXISTS idx_booking_event_action_date (action,created_at,booking_id),
  ADD INDEX IF NOT EXISTS idx_booking_event_previous_start (previous_start_ms,created_at,booking_id);
