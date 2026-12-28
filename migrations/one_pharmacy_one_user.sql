-- The one-account-per-pharmacy rule has been retired.
-- Multiple users per pharmacy are supported.
DROP INDEX IF EXISTS public.users_one_account_per_pharmacy_idx;
