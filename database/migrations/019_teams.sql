-- One operation per database. Teams belong to that operation.
CREATE TABLE IF NOT EXISTS app_teams (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  receives_conversations BOOLEAN NOT NULL DEFAULT FALSE,
  receives_requests BOOLEAN NOT NULL DEFAULT FALSE,
  revision INT UNSIGNED NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS app_team_members (
  team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id VARCHAR(36) NOT NULL,
  PRIMARY KEY (team_id, user_id),
  KEY idx_team_member_user (user_id),
  FOREIGN KEY (team_id) REFERENCES app_teams(id),
  FOREIGN KEY (user_id) REFERENCES tab_usuarios(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Preparatory links to immutable published route nodes. Legacy readers keep using the graph.
CREATE TABLE IF NOT EXISTS app_team_journey_mappings (
  scope CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  journey_version INT UNSIGNED NOT NULL,
  node_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  team_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (scope, journey_version, node_id),
  KEY idx_team_journey_team (team_id),
  FOREIGN KEY (scope, journey_version) REFERENCES app_journey_versions(scope, version),
  FOREIGN KEY (team_id) REFERENCES app_teams(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
