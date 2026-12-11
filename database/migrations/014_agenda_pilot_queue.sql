-- Handling metadata for source items. Booking-linked work follows the existing agenda ownership.
CREATE TABLE IF NOT EXISTS app_agenda_pilot_handling (
  item_kind ENUM('response','reminder') NOT NULL,
  item_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  triaged_by VARCHAR(36) NULL,
  closed_by VARCHAR(36) NULL,
  closed_at DATETIME(3) NULL,
  PRIMARY KEY (item_kind,item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
