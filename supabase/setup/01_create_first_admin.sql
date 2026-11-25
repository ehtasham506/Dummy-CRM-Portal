-- =============================================================================
-- SETUP 01 — Promote the first Admin
-- =============================================================================
-- Before running:
--   1. Run all files in supabase/migrations/ (0001 → 0005).
--   2. Supabase Dashboard → Authentication → Users → "Add user".
--      Create the clinic admin's account there (Supabase stores only a hash
--      of the password; it is never written into this project).
--   3. Replace the placeholder email below with that account's email.
--
-- Safe to re-run.
-- =============================================================================

-- Backfill profiles for any auth users created before migration 0001 ran.
-- They are created INACTIVE; only the admin below is activated. Activate any
-- other legitimate staff later from the app (or with an explicit UPDATE).
insert into public.profiles (id, email, full_name, role, is_active)
select u.id, lower(coalesce(u.email, '')), left(coalesce(u.raw_user_meta_data ->> 'full_name', ''), 120), 'staff', false
from auth.users u
on conflict (id) do nothing;

-- ⬇️  CHANGE THIS EMAIL  ⬇️
update public.profiles
set role = 'admin', is_active = true
where email = lower('admin@your-clinic.example');

-- Verify: you should see exactly the account you expect, with role = admin.
select id, email, full_name, role, is_active
from public.profiles
where role = 'admin';
