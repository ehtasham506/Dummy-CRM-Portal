-- =============================================================================
-- 0006 — Database support for the Supabase-backed app (Stage 3)
-- =============================================================================
-- Run AFTER 0001–0005, in the Supabase SQL Editor. Safe to re-run.
--
-- 1. Unique contact email (case-insensitive) — previously only checked in the
--    browser; now enforced by the database for every client.
-- 2. 'data_imported' activity type (admin audit entry).
-- 3. import_crm_backup(jsonb): ADMIN-ONLY, all-or-nothing import of a JSON
--    backup (or data left in a browser's localStorage by the old version of
--    the app). Keeps original dates, maps old ids to new ones, assigns owners
--    (active staff only) by matching names, and never trusts ownership/audit
--    fields from the file: created_by / author = the importing admin,
--    is_demo = false.
--
-- If step 1 fails with "could not create unique index", two contacts already
-- share an email address: fix or merge them, then re-run this file.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Unique email (empty emails are allowed and not compared)
-- -----------------------------------------------------------------------------
create unique index if not exists contacts_email_unique_idx
  on public.contacts (lower(email))
  where email <> '';

-- -----------------------------------------------------------------------------
-- 2. Activity types (same list as 0002, plus 'data_imported')
-- -----------------------------------------------------------------------------
alter table public.activities drop constraint if exists activities_type_check;
alter table public.activities add constraint activities_type_check check (type in (
  'contact_created', 'contact_updated', 'contact_deleted', 'stage_changed', 'note_added',
  'task_created', 'task_completed', 'task_reopened', 'task_deleted',
  'email_sent', 'call_logged', 'meeting_held',
  'demo_data_reset', 'demo_data_removed', 'data_cleared', 'data_imported'
));

-- -----------------------------------------------------------------------------
-- 3. Admin-only import
-- Payload shape (the app's backup format):
--   { "contacts":  [{ id, firstName, lastName, email, phone, company, jobTitle,
--                     stage, source, owner (staff name) | ownerId, dealValue,
--                     createdAt, updatedAt, lastContactedAt,
--                     notes: [{ content, createdAt }] }],
--     "tasks":     [{ title, description, type, priority, dueDate, completed,
--                     completedAt, contactId, createdAt }],
--     "activities":[{ type, description, contactId, timestamp }] }
--
-- Rules:
--   * Contacts whose email already exists are SKIPPED (with their notes, tasks
--     and activities), so importing the same backup twice does not duplicate it.
--   * Every contactId used by a task or activity must belong to a contact in
--     the same backup; duplicate contact ids are rejected.
--   * Owners are matched to ACTIVE staff only (by name, or by ownerId).
--   * A missing lastContactedAt stays empty (never set to the import time).
--   * Admin audit entries (demo_data_reset, demo_data_removed, data_cleared,
--     data_imported) cannot be imported, so the audit log cannot be forged.
--   * Any invalid value aborts the whole import: nothing is written.
-- -----------------------------------------------------------------------------
create or replace function public.import_crm_backup(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c            jsonb;
  n            jsonb;
  t            jsonb;
  a            jsonb;
  id_map       jsonb := '{}'::jsonb;   -- old contact id -> new contact id
  skipped_ids  jsonb := '{}'::jsonb;   -- old contact ids that already existed
  new_id       uuid;
  existing_id  uuid;
  v_owner      uuid;
  v_email      text;
  v_contact    uuid;
  n_contacts   int := 0;
  n_skipped    int := 0;
  n_notes      int := 0;
  n_tasks      int := 0;
  n_acts       int := 0;
  v_now        timestamptz := now();
begin
  if not public.is_admin() then
    raise exception 'Only an admin can import data' using errcode = '42501';
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or jsonb_typeof(coalesce(p_payload -> 'contacts',   '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_payload -> 'tasks',      '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_payload -> 'activities', '[]'::jsonb)) <> 'array' then
    raise exception 'Invalid backup format' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_payload -> 'contacts',   '[]'::jsonb)) > 5000
     or jsonb_array_length(coalesce(p_payload -> 'tasks',      '[]'::jsonb)) > 20000
     or jsonb_array_length(coalesce(p_payload -> 'activities', '[]'::jsonb)) > 20000 then
    raise exception 'Backup is too large to import in one go' using errcode = '22023';
  end if;

  -- Historical activities are imported from the file; don't also log every insert.
  perform set_config('app.skip_activity_log', 'on', true);

  -- Contacts + their notes ----------------------------------------------------
  for c in select value from jsonb_array_elements(coalesce(p_payload -> 'contacts', '[]'::jsonb)) loop
    if jsonb_typeof(c) <> 'object' then
      raise exception 'Invalid contact entry' using errcode = '22023';
    end if;
    if c ? 'id' and (id_map ? (c ->> 'id') or skipped_ids ? (c ->> 'id')) then
      raise exception 'The backup contains duplicate contact ids' using errcode = '22023';
    end if;

    v_email := lower(btrim(coalesce(c ->> 'email', '')));
    existing_id := null;
    if v_email <> '' then
      select id into existing_id from public.contacts
      where email <> '' and lower(email) = v_email
      limit 1;
    end if;
    if existing_id is not null then
      if c ? 'id' then skipped_ids := skipped_ids || jsonb_build_object(c ->> 'id', existing_id); end if;
      n_skipped := n_skipped + 1;
      continue;
    end if;

    -- Owner: active staff only (by name first, then by id).
    v_owner := null;
    if nullif(btrim(coalesce(c ->> 'owner', '')), '') is not null then
      select p.id into v_owner from public.profiles p
      where p.is_active and lower(btrim(p.full_name)) = lower(btrim(c ->> 'owner'))
      order by p.created_at limit 1;
    end if;
    if v_owner is null and c ? 'ownerId' then
      select p.id into v_owner from public.profiles p
      where p.is_active and p.id::text = c ->> 'ownerId';
    end if;

    new_id := gen_random_uuid();
    if c ? 'id' then id_map := id_map || jsonb_build_object(c ->> 'id', new_id); end if;

    insert into public.contacts (
      id, first_name, last_name, email, phone, company, job_title, stage, source,
      owner_id, deal_value, created_at, updated_at, last_contacted_at, created_by, is_demo
    ) values (
      new_id,
      btrim(coalesce(c ->> 'firstName', '')),
      btrim(coalesce(c ->> 'lastName', '')),
      v_email,
      btrim(coalesce(c ->> 'phone', '')),
      btrim(coalesce(c ->> 'company', '')),
      btrim(coalesce(c ->> 'jobTitle', '')),
      coalesce(c ->> 'stage', 'Subscriber'),
      coalesce(c ->> 'source', 'Website'),
      v_owner,
      coalesce((c ->> 'dealValue')::numeric, 0),
      least(coalesce((c ->> 'createdAt')::timestamptz, v_now), v_now),
      least(coalesce((c ->> 'updatedAt')::timestamptz, v_now), v_now),
      -- LEAST() ignores NULLs, so a missing value must stay NULL explicitly.
      case when nullif(c ->> 'lastContactedAt', '') is null then null
           else least((c ->> 'lastContactedAt')::timestamptz, v_now) end,
      auth.uid(),
      false
    );
    n_contacts := n_contacts + 1;

    for n in select value from jsonb_array_elements(coalesce(c -> 'notes', '[]'::jsonb)) loop
      insert into public.contact_notes (contact_id, content, author_id, created_at, is_demo)
      values (new_id, btrim(coalesce(n ->> 'content', '')), auth.uid(),
              least(coalesce((n ->> 'createdAt')::timestamptz, v_now), v_now), false);
      n_notes := n_notes + 1;
    end loop;
  end loop;

  -- Tasks ----------------------------------------------------------------------
  for t in select value from jsonb_array_elements(coalesce(p_payload -> 'tasks', '[]'::jsonb)) loop
    if jsonb_typeof(t) <> 'object' then
      raise exception 'Invalid task entry' using errcode = '22023';
    end if;
    if t ->> 'contactId' is not null and skipped_ids ? (t ->> 'contactId') then
      continue; -- belongs to a contact that was already in the CRM
    end if;
    if t ->> 'contactId' is not null and not (id_map ? (t ->> 'contactId')) then
      raise exception 'A task or activity refers to a contact that is not in the backup' using errcode = '22023';
    end if;
    v_contact := case when t ->> 'contactId' is null then null else (id_map ->> (t ->> 'contactId'))::uuid end;

    insert into public.tasks (
      title, description, type, priority, due_date, completed, completed_at,
      contact_id, created_by, created_at, is_demo
    ) values (
      btrim(coalesce(t ->> 'title', '')),
      coalesce(t ->> 'description', ''),
      coalesce(t ->> 'type', 'To-do'),
      coalesce(t ->> 'priority', 'Medium'),
      coalesce((t ->> 'dueDate')::date, current_date),
      coalesce((t ->> 'completed')::boolean, false),
      case when coalesce((t ->> 'completed')::boolean, false)
           then least(coalesce((t ->> 'completedAt')::timestamptz, v_now), v_now) end,
      v_contact,
      auth.uid(),
      least(coalesce((t ->> 'createdAt')::timestamptz, v_now), v_now),
      false
    );
    n_tasks := n_tasks + 1;
  end loop;

  -- Activities (history) ---------------------------------------------------------
  for a in select value from jsonb_array_elements(coalesce(p_payload -> 'activities', '[]'::jsonb)) loop
    if jsonb_typeof(a) <> 'object' then
      raise exception 'Invalid activity entry' using errcode = '22023';
    end if;
    if a ->> 'type' in ('demo_data_reset', 'demo_data_removed', 'data_cleared', 'data_imported') then
      raise exception 'Backups cannot contain admin audit entries' using errcode = '22023';
    end if;
    if a ->> 'contactId' is not null and skipped_ids ? (a ->> 'contactId') then
      continue;
    end if;
    if a ->> 'contactId' is not null and not (id_map ? (a ->> 'contactId')) then
      raise exception 'A task or activity refers to a contact that is not in the backup' using errcode = '22023';
    end if;
    insert into public.activities (type, description, contact_id, actor_id, created_at, is_demo)
    values (
      a ->> 'type',
      left(coalesce(a ->> 'description', ''), 500),
      case when a ->> 'contactId' is null then null else (id_map ->> (a ->> 'contactId'))::uuid end,
      null,
      least(coalesce((a ->> 'timestamp')::timestamptz, v_now), v_now),
      false
    );
    n_acts := n_acts + 1;
  end loop;

  perform set_config('app.skip_activity_log', 'off', true);

  perform public.write_activity(
    'data_imported',
    format('Backup imported by an admin: %s contacts (%s already existed), %s tasks', n_contacts, n_skipped, n_tasks),
    null, false);

  return jsonb_build_object(
    'contacts', n_contacts, 'skipped', n_skipped, 'notes', n_notes,
    'tasks', n_tasks, 'activities', n_acts);
end;
$$;

-- Signed-in users only; the function itself refuses anyone who is not an
-- active admin. service_role does not need it (the app imports as the admin).
revoke execute on function public.import_crm_backup(jsonb) from public, anon, service_role;
grant  execute on function public.import_crm_backup(jsonb) to authenticated;
