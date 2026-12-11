-- Requests have their own lifecycle and retain the legacy session ID after close.
ALTER TABLE app_conversation_patient_contexts
  ADD UNIQUE INDEX IF NOT EXISTS uq_conversation_patient_session (id,session_id);

CREATE TABLE IF NOT EXISTS app_attendance_requests (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  session_id VARCHAR(36) NOT NULL,
  context_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  operation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  intent ENUM('first_appointment','follow_up','reschedule','cancellation','question','human_handoff') NOT NULL,
  review_reason ENUM('identity_unconfirmed','authority_unconfirmed','off_hours','human_handoff') NULL,
  state ENUM('open','resolved','cancelled') NOT NULL DEFAULT 'open',
  next_action ENUM('review_identity','review_authority','work_request','follow_up','human_handoff','none') NOT NULL,
  outcome ENUM('handled','answered','handed_off','withdrawn','duplicate') NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_attendance_request_operation (session_id,operation_id),
  KEY idx_attendance_request_session (session_id,state,id),
  KEY idx_attendance_request_pending (state,id),
  CONSTRAINT fk_attendance_request_context FOREIGN KEY (context_id,session_id)
    REFERENCES app_conversation_patient_contexts (id,session_id),
  CONSTRAINT ck_attendance_request_review CHECK (context_id IS NOT NULL OR review_reason IS NOT NULL),
  CONSTRAINT ck_attendance_request_disposition CHECK (
    (state='open' AND outcome IS NULL AND next_action<>'none')
    OR (state='resolved' AND outcome IS NOT NULL AND outcome IN ('handled','answered','handed_off') AND next_action='none')
    OR (state='cancelled' AND outcome IS NOT NULL AND outcome IN ('withdrawn','duplicate') AND next_action='none')
  ),
  CONSTRAINT ck_attendance_request_revision CHECK (revision>=1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
