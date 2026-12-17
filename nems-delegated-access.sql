CREATE TABLE IF NOT EXISTS public.nems_delegated_access (
    account_email text PRIMARY KEY,
    auth_user_id uuid NOT NULL,
    add_users boolean NOT NULL DEFAULT false,
    add_stores boolean NOT NULL DEFAULT false,
    changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.nems_pending_dc_users (
    dc_name text PRIMARY KEY
);

INSERT INTO public.nems_pending_dc_users(dc_name)
VALUES ('DC BS'), ('DC WAWA'), ('DC GS')
ON CONFLICT (dc_name) DO NOTHING;
