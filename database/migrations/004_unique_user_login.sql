-- MariaDB 11.8. Additive constraint; no rows are deleted or renamed.
-- Run inspect-legacy before adoption. Duplicate usernames must be reconciled explicitly.
-- The statement fails without dropping data if the source contains duplicates.
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username ON tab_usuarios (usuario);
