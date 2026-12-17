CREATE TABLE IF NOT EXISTS app_journey_intents (
  scope CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  id VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(60) NOT NULL,
  name_key VARCHAR(60) COLLATE utf8mb4_bin NOT NULL,
  PRIMARY KEY (scope,id),
  UNIQUE KEY uq_journey_intent_name (scope,name_key),
  CONSTRAINT fk_journey_intent_channel FOREIGN KEY (scope) REFERENCES app_journey_channels (scope)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
