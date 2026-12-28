-- Review and run manually; this migration is not applied by application startup.
BEGIN;

DROP INDEX IF EXISTS public.users_one_account_per_pharmacy_idx;

ALTER TABLE public.pharmacy_settings
  ADD COLUMN IF NOT EXISTS license_number VARCHAR(100),
  ADD COLUMN IF NOT EXISTS license_expiry_date DATE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.pharmacy_settings
    GROUP BY pharmacy_id
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot enforce one shared settings row per pharmacy while duplicate pharmacy_settings.pharmacy_id values exist. Review them without deleting records, then rerun this migration.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS pharmacy_settings_one_row_per_pharmacy_idx
  ON public.pharmacy_settings (pharmacy_id);

COMMIT;
