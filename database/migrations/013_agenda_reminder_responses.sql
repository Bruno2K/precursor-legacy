-- The provider reference is scoped to the channel account and the exact accepted dispatch.
CREATE TABLE IF NOT EXISTS app_agenda_reminder_targets (
  outbox_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  reference_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  contact_link_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  accepted_ms BIGINT UNSIGNED NOT NULL,
  KEY idx_reminder_reference (reference_key),
  CONSTRAINT fk_reminder_target_outbox FOREIGN KEY (outbox_id) REFERENCES app_agenda_reminder_jobs (outbox_id),
  CONSTRAINT fk_reminder_target_link FOREIGN KEY (contact_link_id) REFERENCES app_patient_contact_links (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS app_agenda_reminder_responses (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  event_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  booking_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  booking_revision INT UNSIGNED NULL,
  intent ENUM('confirm','cancel','reschedule','unknown') NOT NULL,
  disposition ENUM('review_required','action_required','confirmed','already_confirmed') NOT NULL,
  code VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_reminder_response_queue (disposition,created_at,id),
  CONSTRAINT fk_reminder_response_booking FOREIGN KEY (booking_id) REFERENCES app_agenda_bookings (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS app_agenda_booking_confirmations (
  booking_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  booking_revision INT UNSIGNED NOT NULL,
  response_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  actor_id VARCHAR(36) NULL,
  confirmed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (booking_id,booking_revision),
  CONSTRAINT fk_booking_confirmation_booking FOREIGN KEY (booking_id) REFERENCES app_agenda_bookings (id),
  CONSTRAINT fk_booking_confirmation_response FOREIGN KEY (response_id) REFERENCES app_agenda_reminder_responses (id),
  CONSTRAINT ck_booking_confirmation_source CHECK ((response_id IS NULL) <> (actor_id IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
