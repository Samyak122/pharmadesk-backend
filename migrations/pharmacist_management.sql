-- Run manually in PostgreSQL before deploying Pharmacist Management.
-- Existing users are retained; legacy profile/date fields remain nullable.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS full_name VARCHAR(150),
  ADD COLUMN IF NOT EXISTS phone VARCHAR(30),
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE users
  ALTER COLUMN created_at SET DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique_idx
  ON users (username);

CREATE INDEX IF NOT EXISTS users_pharmacy_role_idx
  ON users (pharmacy_id, role);
