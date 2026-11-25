-- =============================================================================
-- 0002 — CRM tables: contacts, contact_notes, tasks, activities
-- =============================================================================
-- Mirrors the existing app model in src/lib/types.ts, normalised for Postgres:
--   * Contact.notes[]  -> contact_notes table
--   * Contact.owner    -> contacts.owner_id (references a real staff profile)
--
-- Allowed values use CHECK constraints (not enums) so they can be changed
-- easily when the CRM is converted to DentalFlow.
--
-- is_demo marks fictional seed data so it can be removed before handover
-- (supabase/setup/remove_demo_data.sql). It cannot be set from the app.
--
-- Every table is locked the moment it is created (RLS enabled + all API
-- privileges revoked). Migration 0004 then grants exactly what is needed.
-- If 0004 is never run, the tables stay inaccessible rather than open.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- contacts
-- -----------------------------------------------------------------------------
create table if not exists public.contacts (
  id                 uuid primary key default gen_random_uuid(),
  first_name         text not null,
  last_name          text not null default '',
  email              text not null default '',
  phone              text not null default '',
  company            text not null default '',
  job_title          text not null default '',
  stage              text not null default 'Subscriber',
  source             text not null default 'Website',
  owner_id           uuid references public.profiles (id) on delete set null,
  deal_value         numeric(12, 2) not null default 0,
  last_contacted_at  timestamptz,
  created_by         uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  is_demo            boolean not null default false,

  constraint contacts_first_name_len check (char_length(btrim(first_name)) between 1 and 100),
  constraint contacts_last_name_len  check (char_length(last_name) <= 100),
  constraint contacts_email_format   check (email = '' or (char_length(email) <= 320 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  constraint contacts_phone_len      check (char_length(phone) <= 40),
  constraint contacts_company_len    check (char_length(company) <= 150),
  constraint contacts_job_title_len  check (char_length(job_title) <= 150),
  constraint contacts_deal_value     check (deal_value >= 0 and deal_value <= 1000000000),
  constraint contacts_stage_check    check (stage in (
    'Subscriber', 'Engaged', 'Hot', 'In Conversation', 'Client', 'Dormant', 'Do Not Contact'
  )),
  constraint contacts_source_check   check (source in (
    'Website', 'Referral', 'LinkedIn', 'Webinar', 'Trade Show', 'Cold Outreach', 'Newsletter'
  ))
);

alter table public.contacts enable row level security;
revoke all on public.contacts from anon, authenticated;

create index if not exists contacts_stage_idx      on public.contacts (stage);
create index if not exists contacts_owner_idx      on public.contacts (owner_id);
create index if not exists contacts_created_at_idx on public.contacts (created_at desc);

drop trigger if exists contacts_set_updated_at on public.contacts;
create trigger contacts_set_updated_at
  before update on public.contacts
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- contact_notes
-- -----------------------------------------------------------------------------
create table if not exists public.contact_notes (
  id          uuid primary key default gen_random_uuid(),
  contact_id  uuid not null references public.contacts (id) on delete cascade,
  content     text not null,
  author_id   uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  is_demo     boolean not null default false,
  constraint contact_notes_content_len check (char_length(btrim(content)) between 1 and 5000)
);

alter table public.contact_notes enable row level security;
revoke all on public.contact_notes from anon, authenticated;

create index if not exists contact_notes_contact_idx on public.contact_notes (contact_id, created_at desc);

-- -----------------------------------------------------------------------------
-- tasks
-- -----------------------------------------------------------------------------
create table if not exists public.tasks (
  id            uuid primary key default gen_random_uuid(),
  title         text not null,
  description   text not null default '',
  type          text not null default 'To-do',
  priority      text not null default 'Medium',
  due_date      date not null,
  completed     boolean not null default false,
  completed_at  timestamptz,
  contact_id    uuid references public.contacts (id) on delete set null,
  created_by    uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  is_demo       boolean not null default false,

  constraint tasks_title_len       check (char_length(btrim(title)) between 1 and 200),
  constraint tasks_description_len check (char_length(description) <= 5000),
  constraint tasks_type_check      check (type in ('Call', 'Email', 'Meeting', 'Follow-up', 'To-do')),
  constraint tasks_priority_check  check (priority in ('Low', 'Medium', 'High'))
);

alter table public.tasks enable row level security;
revoke all on public.tasks from anon, authenticated;

create index if not exists tasks_due_idx     on public.tasks (completed, due_date);
create index if not exists tasks_contact_idx on public.tasks (contact_id);

drop trigger if exists tasks_set_updated_at on public.tasks;
create trigger tasks_set_updated_at
  before update on public.tasks
  for each row execute function public.set_updated_at();

-- completed_at is derived on the server, never trusted from the client.
create or replace function public.tasks_sync_completed_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.completed_at := case when new.completed then coalesce(new.completed_at, now()) else null end;
  elsif new.completed is distinct from old.completed then
    new.completed_at := case when new.completed then now() else null end;
  else
    new.completed_at := old.completed_at;
  end if;
  return new;
end;
$$;

revoke execute on function public.tasks_sync_completed_at() from public, anon, authenticated;

drop trigger if exists tasks_sync_completed_at on public.tasks;
create trigger tasks_sync_completed_at
  before insert or update on public.tasks
  for each row execute function public.tasks_sync_completed_at();

-- -----------------------------------------------------------------------------
-- activities (audit-style timeline; written only by database triggers/RPCs)
-- -----------------------------------------------------------------------------
create table if not exists public.activities (
  id           uuid primary key default gen_random_uuid(),
  type         text not null,
  description  text not null,
  contact_id   uuid references public.contacts (id) on delete set null,
  actor_id     uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  is_demo      boolean not null default false,
  constraint activities_description_len check (char_length(description) <= 500)
);

alter table public.activities enable row level security;
revoke all on public.activities from anon, authenticated;

-- Allowed activity types (drop + add so re-running updates the list).
-- The last four are admin audit entries written by the maintenance RPCs (0005, 0006).
alter table public.activities drop constraint if exists activities_type_check;
alter table public.activities add constraint activities_type_check check (type in (
  'contact_created', 'contact_updated', 'contact_deleted', 'stage_changed', 'note_added',
  'task_created', 'task_completed', 'task_reopened', 'task_deleted',
  'email_sent', 'call_logged', 'meeting_held',
  'demo_data_reset', 'demo_data_removed', 'data_cleared', 'data_imported'
));

create index if not exists activities_created_at_idx on public.activities (created_at desc);
create index if not exists activities_contact_idx    on public.activities (contact_id, created_at desc);
