-- Additive CRM profile. Legacy conversations/contacts remain unchanged.
-- Phone is the current single-organization identity; do not enable multi-tenancy
-- without adding organization scoping to this key and every access path.
CREATE TABLE IF NOT EXISTS crm_customers (
  mobile VARCHAR(15) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  full_name VARCHAR(100) NOT NULL,
  birth_date DATE NULL,
  email VARCHAR(254) NULL,
  additional_phone VARCHAR(15) CHARACTER SET ascii COLLATE ascii_bin NULL,
  cpf VARCHAR(11) CHARACTER SET ascii COLLATE ascii_bin NULL,
  postal_code VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NULL,
  street VARCHAR(160) NULL,
  address_number VARCHAR(20) NULL,
  address_complement VARCHAR(120) NULL,
  neighborhood VARCHAR(100) NULL,
  city VARCHAR(100) NULL,
  state CHAR(2) CHARACTER SET ascii COLLATE ascii_bin NULL,
  notes TEXT NULL,
  source VARCHAR(80) NULL,
  relationship_status VARCHAR(20) NOT NULL DEFAULT 'active',
  contact_preference VARCHAR(20) NOT NULL DEFAULT 'whatsapp',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (mobile),
  KEY idx_crm_customers_name (full_name),
  KEY idx_crm_customers_status (relationship_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
