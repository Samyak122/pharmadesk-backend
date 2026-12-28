-- Run manually in PostgreSQL after reviewing legacy pharmacy/user assignments.
-- This does not alter or delete existing pharmacy or user rows.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM users
    GROUP BY pharmacy_id
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot enforce one account per pharmacy: duplicate users.pharmacy_id values exist. Resolve them without deleting records, then rerun this migration.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pharmacies p
    LEFT JOIN users u ON u.pharmacy_id = p.pharmacy_id
    WHERE u.user_id IS NULL
  ) THEN
    RAISE EXCEPTION
      'Cannot enforce one account per pharmacy: pharmacies without a user account exist. Review them without deleting records, then rerun this migration.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS users_one_account_per_pharmacy_idx
  ON users (pharmacy_id);
