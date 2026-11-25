-- =============================================================================
-- 0003 — Activity timeline written by the database
-- =============================================================================
-- In the old localStorage app the browser wrote activity rows itself, so they
-- could be faked. Now activities are produced only by these triggers and the
-- log_interaction() RPC. App users have no INSERT/UPDATE rights on activities.
--
-- Descriptions match the wording the existing UI already uses.
--
-- The demo seed script sets `app.skip_activity_log = 'on'` for its own
-- transaction so it can insert historical activities with past timestamps.
-- App users cannot set that setting through the Supabase API.
--
-- Every function is followed by an explicit REVOKE so its exposure does not
-- depend on 0004 having run. Only log_interaction() is callable by users.
-- =============================================================================

create or replace function public.contact_display_name(first_name text, last_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''));
$$;
revoke execute on function public.contact_display_name(text, text) from public, anon, authenticated;

create or replace function public.activity_logging_disabled()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(current_setting('app.skip_activity_log', true), '') = 'on';
$$;
revoke execute on function public.activity_logging_disabled() from public, anon, authenticated;

-- Internal helper. NEVER expose to API roles: it could forge activity entries.
create or replace function public.write_activity(
  p_type text, p_description text, p_contact_id uuid, p_is_demo boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.activities (type, description, contact_id, actor_id, is_demo)
  values (p_type, left(p_description, 500), p_contact_id, auth.uid(), coalesce(p_is_demo, false));
end;
$$;
revoke execute on function public.write_activity(text, text, uuid, boolean) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- contacts
-- -----------------------------------------------------------------------------
create or replace function public.log_contact_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  name text;
begin
  if public.activity_logging_disabled() then
    return null;
  end if;

  if tg_op = 'INSERT' then
    name := public.contact_display_name(new.first_name, new.last_name);
    perform public.write_activity(
      'contact_created',
      format('%s was added as %s %s', name,
             case when new.stage ~ '^[AEIOUaeiou]' then 'an' else 'a' end, new.stage),
      new.id, new.is_demo);

  elsif tg_op = 'UPDATE' then
    name := public.contact_display_name(new.first_name, new.last_name);
    if new.stage is distinct from old.stage then
      perform public.write_activity(
        'stage_changed', format('%s moved from %s to %s', name, old.stage, new.stage),
        new.id, new.is_demo);
    end if;
    if (new.first_name, new.last_name, new.email, new.phone, new.company, new.job_title,
        new.source, new.owner_id, new.deal_value)
       is distinct from
       (old.first_name, old.last_name, old.email, old.phone, old.company, old.job_title,
        old.source, old.owner_id, old.deal_value) then
      perform public.write_activity(
        'contact_updated', format('Contact details updated for %s', name), new.id, new.is_demo);
    end if;

  elsif tg_op = 'DELETE' then
    name := public.contact_display_name(old.first_name, old.last_name);
    perform public.write_activity('contact_deleted', format('%s was deleted', name), null, old.is_demo);
  end if;

  return null;
end;
$$;

revoke execute on function public.log_contact_activity() from public, anon, authenticated;

drop trigger if exists contacts_log_activity on public.contacts;
create trigger contacts_log_activity
  after insert or update or delete on public.contacts
  for each row execute function public.log_contact_activity();

-- -----------------------------------------------------------------------------
-- contact_notes
-- -----------------------------------------------------------------------------
create or replace function public.log_note_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
begin
  if public.activity_logging_disabled() then
    return null;
  end if;
  select first_name, last_name into c from public.contacts where id = new.contact_id;
  perform public.write_activity(
    'note_added', format('Note added to %s', public.contact_display_name(c.first_name, c.last_name)),
    new.contact_id, new.is_demo);
  return null;
end;
$$;

revoke execute on function public.log_note_activity() from public, anon, authenticated;

drop trigger if exists contact_notes_log_activity on public.contact_notes;
create trigger contact_notes_log_activity
  after insert on public.contact_notes
  for each row execute function public.log_note_activity();

-- -----------------------------------------------------------------------------
-- tasks
-- -----------------------------------------------------------------------------
create or replace function public.log_task_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.activity_logging_disabled() then
    return null;
  end if;

  if tg_op = 'INSERT' then
    perform public.write_activity('task_created', format('Task created: %s', new.title),
                                  new.contact_id, new.is_demo);
  elsif tg_op = 'UPDATE' then
    if new.completed is distinct from old.completed then
      perform public.write_activity(
        case when new.completed then 'task_completed' else 'task_reopened' end,
        format('%s task: %s', case when new.completed then 'Completed' else 'Reopened' end, new.title),
        new.contact_id, new.is_demo);
    end if;
  elsif tg_op = 'DELETE' then
    perform public.write_activity('task_deleted', format('Deleted task: %s', old.title),
                                  old.contact_id, old.is_demo);
  end if;
  return null;
end;
$$;

revoke execute on function public.log_task_activity() from public, anon, authenticated;

drop trigger if exists tasks_log_activity on public.tasks;
create trigger tasks_log_activity
  after insert or update or delete on public.tasks
  for each row execute function public.log_task_activity();

-- -----------------------------------------------------------------------------
-- RPC: log an email / call / meeting against a contact
-- Called from the app as supabase.rpc('log_interaction', {...}).
-- -----------------------------------------------------------------------------
create or replace function public.log_interaction(p_contact_id uuid, p_type text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
  name text;
begin
  if not public.is_active_user() then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  if p_type not in ('email_sent', 'call_logged', 'meeting_held') then
    raise exception 'Invalid interaction type' using errcode = '22023';
  end if;

  update public.contacts set last_contacted_at = now()
  where id = p_contact_id
  returning first_name, last_name, is_demo into c;

  if not found then
    raise exception 'Contact not found' using errcode = 'P0002';
  end if;

  name := public.contact_display_name(c.first_name, c.last_name);
  perform public.write_activity(
    p_type,
    case p_type
      when 'email_sent'  then format('Logged an email to %s', name)
      when 'call_logged' then format('Logged a call with %s', name)
      else                    format('Logged a meeting with %s', name)
    end,
    p_contact_id, c.is_demo);
end;
$$;
revoke execute on function public.log_interaction(uuid, text) from public, anon;
grant  execute on function public.log_interaction(uuid, text) to authenticated;
