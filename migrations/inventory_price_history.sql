-- Apply manually to PostgreSQL databases before deploying inventory adjustments.
BEGIN;

-- user_id is globally unique in the User model, but older databases may lack
-- that constraint. Refuse to add it if existing rows violate that assumption.
DO $$
DECLARE
  user_id_attnum SMALLINT;
BEGIN
  IF to_regclass('public.users') IS NULL THEN
    RAISE EXCEPTION 'public.users must exist before creating inventory history';
  END IF;

  SELECT attnum
  INTO user_id_attnum
  FROM pg_attribute
  WHERE attrelid = 'public.users'::regclass
    AND attname = 'user_id'
    AND NOT attisdropped;

  IF user_id_attnum IS NULL THEN
    RAISE EXCEPTION 'public.users.user_id must exist before creating inventory history';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_index i
    WHERE i.indrelid = 'public.users'::regclass
      AND i.indisunique
      AND i.indisvalid
      AND i.indimmediate
      AND i.indpred IS NULL
      AND i.indexprs IS NULL
      AND i.indnkeyatts = 1
      AND i.indkey[0] = user_id_attnum
  ) THEN
    IF EXISTS (
      SELECT 1
      FROM public.users
      GROUP BY user_id
      HAVING COUNT(*) > 1
    ) THEN
      RAISE EXCEPTION 'public.users.user_id contains duplicates; resolve them before adding the inventory history foreign key';
    END IF;

    ALTER TABLE public.users
      ADD CONSTRAINT users_user_id_inventory_history_unique UNIQUE (user_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.inventory_price_history (
  inventory_price_history_id BIGSERIAL PRIMARY KEY,
  medicine_id INTEGER NOT NULL REFERENCES public.medicine_master(medicine_id),
  stock_id INTEGER NOT NULL REFERENCES public.inventory(stock_id),
  previous_selling_price NUMERIC(12, 2) CHECK (previous_selling_price >= 0),
  new_selling_price NUMERIC(12, 2) CHECK (new_selling_price >= 0),
  adjustment_scope VARCHAR(20) CHECK (adjustment_scope IN ('selected_batch', 'all_batches')),
  adjusted_by INTEGER NOT NULL REFERENCES public.users(user_id),
  adjustment_type VARCHAR(30) NOT NULL DEFAULT 'selling_price'
    CHECK (adjustment_type IN ('selling_price', 'quantity', 'schedule_h1', 'narcotic', 'rack_location')),
  previous_value TEXT NOT NULL,
  updated_value TEXT NOT NULL,
  reason TEXT,
  authorization_reference VARCHAR(200),
  adjusted_by_name VARCHAR(100),
  adjusted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS inventory_price_history_medicine_idx
  ON public.inventory_price_history (medicine_id, adjusted_at DESC);
CREATE INDEX IF NOT EXISTS inventory_price_history_stock_idx
  ON public.inventory_price_history (stock_id, adjusted_at DESC);
CREATE INDEX IF NOT EXISTS inventory_price_history_adjusted_at_idx
  ON public.inventory_price_history (adjusted_at DESC);

COMMIT;
