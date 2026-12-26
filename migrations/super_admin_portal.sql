-- Run manually in Neon/PostgreSQL. Do not run automatically.

ALTER TABLE pharmacies
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMP;

CREATE TABLE IF NOT EXISTS super_admins (
  super_admin_id SERIAL PRIMARY KEY,
  username VARCHAR(100) NOT NULL UNIQUE,
  display_name VARCHAR(150),
  password_hash VARCHAR(255) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  mfa_enabled BOOLEAN NOT NULL DEFAULT false,
  mfa_secret_encrypted TEXT,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMP,
  last_login_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS super_admin_audit_logs (
  audit_log_id SERIAL PRIMARY KEY,
  action VARCHAR(100) NOT NULL,
  acting_admin_id INTEGER,
  acting_admin_name VARCHAR(150),
  target_type VARCHAR(50),
  target_id VARCHAR(100),
  details JSONB,
  ip_address VARCHAR(80),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pharmacy_subscriptions (
  subscription_id SERIAL PRIMARY KEY,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(pharmacy_id) ON DELETE CASCADE,
  plan_name VARCHAR(20) NOT NULL CHECK (plan_name IN ('Free', 'Basic', 'Premium')),
  start_date DATE NOT NULL,
  expiry_date DATE,
  renewal_status VARCHAR(30) NOT NULL DEFAULT 'Active',
  payment_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_super_admin_audit_created ON super_admin_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pharmacy_subscriptions_pharmacy ON pharmacy_subscriptions(pharmacy_id);

CREATE TABLE IF NOT EXISTS platform_settings (
  setting_key VARCHAR(100) PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
