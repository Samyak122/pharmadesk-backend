-- Apply manually to PostgreSQL databases before deploying inventory adjustments.
BEGIN;

CREATE TABLE IF NOT EXISTS inventory_price_history (
  inventory_price_history_id BIGSERIAL PRIMARY KEY,
  medicine_id INTEGER NOT NULL REFERENCES medicine_master(medicine_id),
  stock_id INTEGER NOT NULL REFERENCES inventory(stock_id),
  previous_selling_price NUMERIC(12, 2) CHECK (previous_selling_price >= 0),
  new_selling_price NUMERIC(12, 2) CHECK (new_selling_price >= 0),
  adjustment_scope VARCHAR(20) CHECK (adjustment_scope IN ('selected_batch', 'all_batches')),
  adjusted_by INTEGER NOT NULL REFERENCES users(user_id),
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
  ON inventory_price_history (medicine_id, adjusted_at DESC);
CREATE INDEX IF NOT EXISTS inventory_price_history_stock_idx
  ON inventory_price_history (stock_id, adjusted_at DESC);
CREATE INDEX IF NOT EXISTS inventory_price_history_adjusted_at_idx
  ON inventory_price_history (adjusted_at DESC);

COMMIT;
