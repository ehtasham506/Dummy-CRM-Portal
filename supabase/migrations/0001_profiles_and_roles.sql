-- =============================================================================
-- 0001 — Profiles, roles and permission helper functions
-- =============================================================================
-- Run in the Supabase SQL Editor (see supabase/README.md for the full order).
--
-- Every Supabase Auth user gets exactly one row in public.profiles.
-- The role (admin | staff) and is_active flag live here and drive every
-- Row Level Security policy in the database.
--
-- Security notes
--   * A new user is ALWAYS created as 'staff' and INACTIVE. The role is never
--     read from user-supplied metadata. An account only becomes active when
--     the app's server invites it (app_metadata.crm_invited = true, which only
--     the service role can set) or an admin activates it. So even if public
--     sign-up is accidentally enabled, a self-registered user sees nothing.
--   * Only an active admin (or the database owner / service role) can change
--     role or is_active — enforced by a trigger, not by the UI.
--   * The last active admin can never be demoted, deactivated or deleted
--     (serialised with a transaction-level advisory lock).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Safeguards for FUTURE objects created by this role (postgres)
-- Supabase's defaults grant anon/authenticated full access to every new table
-- and function in `public`. Remove that so anything added later (e.g. the
-- DentalFlow tables) starts locked and must be opened explicitly.
-- Note: the PUBLIC execute default is global in Postgres and cannot be revoked
-- per schema, hence the first statement has no "in schema" clause.
-- -----------------------------------------------------------------------------
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- -----------------------------------------------------------------------------
-- Table (locked immediately: RLS on, no API access until 0004 grants it)
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text not null,
  full_name   text not null default '',
  role        text not null default 'staff',
  is_active   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint profiles_role_check      check (role in ('admin', 'staff')),
  constraint profiles_full_name_len   check (char_length(full_name) <= 120),
  constraint profiles_email_len       check (char_length(email) <= 320)
);

alter table public.profiles alter column is_active set default false;
alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;

comment on table public.profiles is 'One row per Supabase Auth user. role + is_active drive all RLS policies.';

create index if not exists profiles_role_active_idx on public.profiles (role, is_active);

-- -----------------------------------------------------------------------------
-- Generic updated_at trigger function (reused by later migrations)
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function public.set_updated_at() from public, anon, authenticated;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Permission helpers used by RLS policies
-- SECURITY DEFINER so they can read profiles without recursing through RLS.
-- They only ever answer about the *calling* user (auth.uid()).
-- -----------------------------------------------------------------------------
create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active and p.role = 'admin'
  );
$$;

comment on function public.is_active_user() is 'True when the caller is a signed-in user whose profile is active.';
comment on function public.is_admin()       is 'True when the caller is a signed-in, active admin.';

revoke execute on function public.is_active_user() from public, anon;
revoke execute on function public.is_admin()       from public, anon;
grant  execute on function public.is_active_user() to authenticated;
grant  execute on function public.is_admin()       to authenticated;

-- -----------------------------------------------------------------------------
-- Create a profile automatically for every new auth user.
-- Active ONLY if the server-side invite flow set app_metadata.crm_invited.
-- (raw_app_meta_data can only be written with the service role key;
--  raw_user_meta_data is user-controlled and is never trusted here.)
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, role, is_active)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 120),
    'staff',                                                         -- never trust metadata for the role
    coalesce(new.raw_app_meta_data ->> 'crm_invited', '') = 'true'   -- inactive unless invited by the server
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep profiles.email in sync when a user changes their auth email.
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = lower(coalesce(new.email, '')) where id = new.id;
  end if;
  return new;
end;
$$;
revoke execute on function public.handle_user_email_change() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row execute function public.handle_user_email_change();

-- -----------------------------------------------------------------------------
-- Guard privileged profile columns + last-admin protection (UPDATE).
-- SECURITY INVOKER on purpose: current_user must be the real caller.
--   * API callers (role 'authenticated') may only change role / is_active
--     if they are an active admin; nobody can change id / email via the API.
--   * The database owner (SQL Editor) and service_role skip the column check.
--   * Nobody — not even the owner — can remove the last active admin.
--     An advisory lock serialises concurrent admin changes so two admins
--     cannot demote each other at the same moment.
-- -----------------------------------------------------------------------------
create or replace function public.guard_profile_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  remaining_admins integer;
begin
  if current_user in ('authenticated', 'anon') then
    if new.id is distinct from old.id then
      raise exception 'Profile id cannot be changed' using errcode = '42501';
    end if;
    if new.email is distinct from old.email then
      raise exception 'Email can only be changed through Supabase Auth' using errcode = '42501';
    end if;
    if (new.role is distinct from old.role or new.is_active is distinct from old.is_active)
       and not public.is_admin() then
      raise exception 'Only an admin can change roles or account status' using errcode = '42501';
    end if;
  end if;

  if old.role = 'admin' and old.is_active
     and (new.role <> 'admin' or not new.is_active) then
    perform pg_advisory_xact_lock(hashtext('crm_last_admin_guard'));
    select count(*) into remaining_admins
    from public.profiles
    where role = 'admin' and is_active and id <> old.id;
    if remaining_admins = 0 then
      raise exception 'Cannot demote or deactivate the last active admin' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;
revoke execute on function public.guard_profile_changes() from public, anon, authenticated;

drop trigger if exists profiles_guard_changes on public.profiles;
create trigger profiles_guard_changes
  before update on public.profiles
  for each row execute function public.guard_profile_changes();

-- -----------------------------------------------------------------------------
-- Last-admin protection (DELETE).
-- Deleting an auth user cascades to profiles; without this trigger that
-- would silently bypass the UPDATE guard. Blocking here makes the whole
-- auth-user deletion fail for the last active admin.
-- -----------------------------------------------------------------------------
create or replace function public.guard_profile_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  remaining_admins integer;
begin
  if old.role = 'admin' and old.is_active then
    perform pg_advisory_xact_lock(hashtext('crm_last_admin_guard'));
    select count(*) into remaining_admins
    from public.profiles
    where role = 'admin' and is_active and id <> old.id;
    if remaining_admins = 0 then
      raise exception 'Cannot delete the last active admin' using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;
revoke execute on function public.guard_profile_delete() from public, anon, authenticated;

drop trigger if exists profiles_guard_delete on public.profiles;
create trigger profiles_guard_delete
  before delete on public.profiles
  for each row execute function public.guard_profile_delete();
