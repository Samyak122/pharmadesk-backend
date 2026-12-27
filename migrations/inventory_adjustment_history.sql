-- Apply once to PostgreSQL databases that already have inventory_price_history.
BEGIN;

ALTER TABLE public.inventory_price_history
  ADD COLUMN IF NOT EXISTS adjustment_type VARCHAR(30) NOT NULL DEFAULT 'selling_price',
  ADD COLUMN IF NOT EXISTS previous_value TEXT,
  ADD COLUMN IF NOT EXISTS updated_value TEXT,
  ADD COLUMN IF NOT EXISTS reason TEXT,
  ADD COLUMN IF NOT EXISTS authorization_reference VARCHAR(200),
  ADD COLUMN IF NOT EXISTS adjusted_by_name VARCHAR(100);

UPDATE public.inventory_price_history
SET previous_value = COALESCE(previous_value, previous_selling_price::TEXT),
    updated_value = COALESCE(updated_value, new_selling_price::TEXT);

ALTER TABLE public.inventory_price_history
  ALTER COLUMN previous_value SET NOT NULL,
  ALTER COLUMN updated_value SET NOT NULL,
  ALTER COLUMN previous_selling_price DROP NOT NULL,
  ALTER COLUMN new_selling_price DROP NOT NULL,
  ALTER COLUMN adjustment_scope DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'inventory_price_history_adjustment_type_check'
  ) THEN
    ALTER TABLE public.inventory_price_history
      ADD CONSTRAINT inventory_price_history_adjustment_type_check
      CHECK (adjustment_type IN ('selling_price', 'quantity', 'schedule_h1', 'narcotic', 'rack_location'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS inventory_price_history_type_idx
  ON public.inventory_price_history (adjustment_type, adjusted_at DESC);
CREATE INDEX IF NOT EXISTS inventory_price_history_adjusted_at_idx
  ON public.inventory_price_history (adjusted_at DESC);

COMMIT;
