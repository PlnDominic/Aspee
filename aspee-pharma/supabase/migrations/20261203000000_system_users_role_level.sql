-- Manager vs Officer distinction. Officers keep their department's role in
-- system_users.role so all existing RLS policies and RPC role checks apply to
-- them unchanged; role_level only drives the label shown in the UI (and is
-- available for future Officer-specific restrictions).
ALTER TABLE public.system_users
    ADD COLUMN IF NOT EXISTS role_level text NOT NULL DEFAULT 'Manager';

ALTER TABLE public.system_users
    DROP CONSTRAINT IF EXISTS system_users_role_level_check;
ALTER TABLE public.system_users
    ADD CONSTRAINT system_users_role_level_check CHECK (role_level IN ('Manager', 'Officer'));
