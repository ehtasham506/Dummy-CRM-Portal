-- =============================================================================
-- 0004 — Row Level Security policies and table/function privileges
-- =============================================================================
-- Permission model (single clinic, two roles):
--
--   | Action                                   | anon | inactive | staff | admin |
--   |------------------------------------------|------|----------|-------|-------|
--   | Read contacts / tasks / notes / activity |  no  |    no    |  yes  |  yes  |
--   | Create + edit contacts and tasks         |  no  |    no    |  yes  |  yes  |
--   | Add notes, log interactions              |  no  |    no    |  yes  |  yes  |
--   | Delete own note                          |  no  |    no    |  yes  |  yes  |
--   | Delete any note                          |  no  |    no    |  no   |  yes  |
--   | Delete contacts / tasks (incl. bulk)     |  no  |    no    |  no   |  yes  |
--   | Clear activity log                       |  no  |    no    |  no   |  yes  |
--   | Read staff list                          |  no  | own row  |  yes  |  yes  |
--   | Edit own display name                    |  no  |    no    |  yes  |  yes  |
--   | Change roles / activate / deactivate     |  no  |    no    |  no   |  yes  |
--
-- Two layers enforce this:
--   1. Column-level GRANTs — the API can only touch the columns listed here
--      (e.g. clients can never set is_demo, created_by, completed_at, actor_id).
--   2. RLS policies — decide which ROWS each user can touch.
-- Plus the guard trigger from 0001 for role / is_active changes.
--
-- The service_role key bypasses RLS. It is used ONLY in server-side code
-- for staff invitations (never shipped to the browser).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Enable RLS on every app table
-- -----------------------------------------------------------------------------
alter table public.profiles      enable row level security;
alter table public.contacts      enable row level security;
alter table public.contact_notes enable row level security;
alter table public.tasks         enable row level security;
alter table public.activities    enable row level security;

-- -----------------------------------------------------------------------------
-- Table privileges: start from nothing, then grant the minimum.
-- (Supabase grants ALL to anon/authenticated by default — remove that.)
-- -----------------------------------------------------------------------------
revoke all on public.profiles, public.contacts, public.contact_notes, public.tasks, public.activities
  from anon, authenticated;

grant select on public.profiles, public.contacts, public.contact_notes, public.tasks, public.activities
  to authenticated;

-- profiles: name is self-editable; role / is_active further guarded by trigger
grant update (full_name, role, is_active) on public.profiles to authenticated;

-- contacts
grant insert (first_name, last_name, email, phone, company, job_title, stage, source, owner_id, deal_value)
  on public.contacts to authenticated;
grant update (first_name, last_name, email, phone, company, job_title, stage, source, owner_id, deal_value)
  on public.contacts to authenticated;
grant delete on public.contacts to authenticated;           -- rows limited to admins by RLS

-- contact_notes
grant insert (contact_id, content) on public.contact_notes to authenticated;
grant delete on public.contact_notes to authenticated;      -- rows limited by RLS

-- tasks
grant insert (title, description, type, priority, due_date, contact_id, completed)
  on public.tasks to authenticated;
grant update (title, description, type, priority, due_date, contact_id, completed)
  on public.tasks to authenticated;
grant delete on public.tasks to authenticated;              -- rows limited to admins by RLS

-- activities: read-only for users; admins may clear via RLS-limited delete
grant delete on public.activities to authenticated;

-- -----------------------------------------------------------------------------
-- Function privileges
-- -----------------------------------------------------------------------------
-- Belt and braces: every function in 0001–0003 already revokes itself; this
-- catches anything missed. Then re-grant only what users need.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.is_active_user()               to authenticated;
grant execute on function public.is_admin()                     to authenticated;
grant execute on function public.log_interaction(uuid, text)    to authenticated;

-- Future objects start locked (also set in 0001; repeated so this file is
-- correct on its own). The PUBLIC execute default is global in Postgres, so
-- it must be revoked WITHOUT "in schema"; a per-schema revoke is a no-op.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- -----------------------------------------------------------------------------
-- Policies (drop first so the script can be re-run safely)
-- -----------------------------------------------------------------------------

-- profiles ---------------------------------------------------------------------
drop policy if exists "profiles: read own or as active user" on public.profiles;
create policy "profiles: read own or as active user"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_active_user()));

drop policy if exists "profiles: update own (active) or admin" on public.profiles;
create policy "profiles: update own (active) or admin"
  on public.profiles for update to authenticated
  using ((id = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()))
  with check ((id = (select auth.uid()) and (select public.is_active_user())) or (select public.is_admin()));

-- contacts ---------------------------------------------------------------------
drop policy if exists "contacts: active users read"   on public.contacts;
drop policy if exists "contacts: active users insert" on public.contacts;
drop policy if exists "contacts: active users update" on public.contacts;
drop policy if exists "contacts: admins delete"       on public.contacts;

create policy "contacts: active users read"
  on public.contacts for select to authenticated
  using ((select public.is_active_user()));

create policy "contacts: active users insert"
  on public.contacts for insert to authenticated
  with check ((select public.is_active_user()) and created_by = (select auth.uid()));

create policy "contacts: active users update"
  on public.contacts for update to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

create policy "contacts: admins delete"
  on public.contacts for delete to authenticated
  using ((select public.is_admin()));

-- contact_notes ----------------------------------------------------------------
drop policy if exists "notes: active users read"          on public.contact_notes;
drop policy if exists "notes: active users insert"        on public.contact_notes;
drop policy if exists "notes: author or admin delete"     on public.contact_notes;

create policy "notes: active users read"
  on public.contact_notes for select to authenticated
  using ((select public.is_active_user()));

create policy "notes: active users insert"
  on public.contact_notes for insert to authenticated
  with check ((select public.is_active_user()) and author_id = (select auth.uid()));

create policy "notes: author or admin delete"
  on public.contact_notes for delete to authenticated
  using (
    (select public.is_admin())
    or (author_id = (select auth.uid()) and (select public.is_active_user()))
  );

-- tasks ------------------------------------------------------------------------
drop policy if exists "tasks: active users read"   on public.tasks;
drop policy if exists "tasks: active users insert" on public.tasks;
drop policy if exists "tasks: active users update" on public.tasks;
drop policy if exists "tasks: admins delete"       on public.tasks;

create policy "tasks: active users read"
  on public.tasks for select to authenticated
  using ((select public.is_active_user()));

create policy "tasks: active users insert"
  on public.tasks for insert to authenticated
  with check ((select public.is_active_user()) and created_by = (select auth.uid()));

create policy "tasks: active users update"
  on public.tasks for update to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

create policy "tasks: admins delete"
  on public.tasks for delete to authenticated
  using ((select public.is_admin()));

-- activities -------------------------------------------------------------------
drop policy if exists "activities: active users read" on public.activities;
drop policy if exists "activities: admins delete"     on public.activities;

create policy "activities: active users read"
  on public.activities for select to authenticated
  using ((select public.is_active_user()));

create policy "activities: admins delete"
  on public.activities for delete to authenticated
  using ((select public.is_admin()));
-- No INSERT / UPDATE policy: activities are written only by database triggers.
