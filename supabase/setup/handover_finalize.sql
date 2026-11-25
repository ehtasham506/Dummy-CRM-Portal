-- =============================================================================
-- HANDOVER: run ONCE before the CRM goes live for the clinic
-- =============================================================================
-- 1. Deletes every demo row (is_demo = true).
-- 2. Drops all demo-data functions, so fictional data can never be reloaded
--    into the live CRM (reset_demo_data / remove_demo_data stop existing).
--
-- Runs as a single transaction: if any check fails, nothing is changed.
-- If real notes, tasks or activities are linked to a demo contact, step 1
-- stops with an error giving the counts and nothing is changed. Resolve them
-- first (see review_demo_links.sql), then run this script again.
--
-- clear_all_crm_data(text) is intentionally kept (admin-only, requires the
-- confirmation phrase). Drop it too if the clinic does not want it:
--     drop function if exists public.clear_all_crm_data(text);
-- =============================================================================

begin;

select public._delete_demo_data();

do $$
declare
  leftover bigint;
begin
  select (select count(*) from public.contacts      where is_demo)
       + (select count(*) from public.contact_notes where is_demo)
       + (select count(*) from public.tasks         where is_demo)
       + (select count(*) from public.activities    where is_demo)
  into leftover;
  if leftover <> 0 then
    raise exception 'Demo rows still present (%); handover aborted', leftover;
  end if;
end;
$$;

drop function if exists public.reset_demo_data();
drop function if exists public.remove_demo_data();
drop function if exists public._seed_demo_data();
drop function if exists public._delete_demo_data();
drop function if exists public._demo_contacts();
drop function if exists public._demo_tasks();
drop function if exists public._demo_activities();

commit;

-- Verify: both counts should be 0.
select
  (select count(*) from public.contacts where is_demo) as demo_contacts_left,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('reset_demo_data', 'remove_demo_data', '_seed_demo_data',
                        '_delete_demo_data', '_demo_contacts', '_demo_tasks', '_demo_activities')
  ) as demo_functions_left;
