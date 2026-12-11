ALTER TABLE app_agenda_reminder_permissions
  ADD COLUMN IF NOT EXISTS revision INT UNSIGNED NOT NULL DEFAULT 1;

-- A reminder is scheduled in the common outbox, with an isolated endpoint and exact booking revision.
CREATE TABLE IF NOT EXISTS app_agenda_reminder_jobs (
  outbox_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  booking_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  booking_revision INT UNSIGNED NOT NULL,
  policy_revision INT UNSIGNED NOT NULL,
  permission_revision INT UNSIGNED NULL,
  kind ENUM('reminder') NOT NULL DEFAULT 'reminder',
  due_ms BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY uq_agenda_reminder_revision (booking_id,booking_revision,kind),
  KEY idx_agenda_reminder_due (due_ms,outbox_id),
  CONSTRAINT fk_agenda_reminder_outbox FOREIGN KEY (outbox_id) REFERENCES app_outbox (id),
  CONSTRAINT fk_agenda_reminder_booking FOREIGN KEY (booking_id) REFERENCES app_agenda_bookings (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
