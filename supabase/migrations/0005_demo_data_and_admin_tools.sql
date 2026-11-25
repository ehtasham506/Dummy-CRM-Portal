-- =============================================================================
-- 0005 — Fictional demo data + admin-only maintenance RPCs
-- =============================================================================
-- DEMO DATA ONLY. Every name, company, email domain (*-demo.com) and 555 phone
-- number below is invented. No patient or medical information.
-- Every seeded row has is_demo = true so it can be removed before handover
-- with supabase/setup/remove_demo_data.sql (SQL Editor) or the admin-only
-- "Remove demo data" button in Settings (which calls remove_demo_data()).
--
-- Demo cleanup NEVER deletes or changes real (is_demo = false) records. If
-- real notes, tasks or activities are linked to a demo contact, cleanup stops
-- with an error that reports how many; review them with
-- supabase/setup/review_demo_links.sql and move or delete them deliberately.
--
-- Functions starting with "_" are internal: no API role (anon, authenticated,
-- service_role) can execute them. They run only from the SQL Editor (database
-- owner) or inside the admin-checked RPCs below. The app calls the RPCs as the
-- signed-in admin, so service_role has no execute rights on anything here.
--
-- The three admin RPCs each write an audit activity (who did it, when) that is
-- NOT flagged as demo data, so it survives demo removal.
--
-- At clinic handover, supabase/setup/handover_finalize.sql deletes the demo
-- data AND drops every demo function so demo data can never be reloaded.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Demo datasets (ported 1:1 from src/lib/seed.ts)
-- owner_slot 0..3 = the old demo reps (Alex, Jordan, Priya, Sam). Each slot is
-- mapped onto whichever real active profiles exist when seeding runs.
-- -----------------------------------------------------------------------------
create or replace function public._demo_contacts()
returns table (
  idx int, first_name text, last_name text, company text, domain text, job_title text,
  stage text, source text, owner_slot int, deal_value numeric, created_days_ago int,
  last_contact_days_ago int, note text
)
language sql
immutable
set search_path = ''
as $$
  values
    ( 0, 'Olivia',    'Bennett',   'Northwind Analytics',     'northwind-demo.com',      'VP of Operations',          'Client',          'Referral',      0, 48000::numeric, 210,    3, 'Renewed annual plan in Q3. Interested in the analytics add-on.'),
    ( 1, 'Marcus',    'Chen',      'Bluepeak Logistics',      'bluepeak-demo.com',       'Head of IT',                'In Conversation', 'LinkedIn',      1, 32000,  45,    2, 'Evaluating against two competitors. Decision expected end of month.'),
    ( 2, 'Sofia',     'Ramirez',   'Lumen Health Partners',   'lumenhealth-demo.com',    'Practice Manager',          'Hot',             'Webinar',       2, 18500,  12,    1, 'Attended the onboarding webinar and requested pricing.'),
    ( 3, 'Ethan',     'Walsh',     'Copperline Studios',      'copperline-demo.com',     'Creative Director',         'Engaged',         'Website',       3,  7500,  20,    9, 'Downloaded the case study pack twice.'),
    ( 4, 'Hannah',    'Okafor',    'Greenfield Supply Co.',   'greenfield-demo.com',     'Procurement Lead',          'Subscriber',      'Newsletter',    0,     0,   6, null, 'Signed up via the monthly newsletter.'),
    ( 5, 'Liam',      'Novak',     'Summit Ridge Realty',     'summitridge-demo.com',    'Broker',                    'Client',          'Trade Show',    1, 22000, 340,   14, 'Long-term client. Prefers phone calls over email.'),
    ( 6, 'Ava',       'Fitzgerald','Brightwave Media',        'brightwave-demo.com',     'Marketing Manager',         'Hot',             'Referral',      2, 15000,   9,    2, 'Referred by Olivia Bennett. Wants a demo next week.'),
    ( 7, 'Noah',      'Patel',     'Ironclad Manufacturing',  'ironclad-demo.com',       'Plant Director',            'Dormant',         'Cold Outreach', 3,     0, 400,  160, 'Went quiet after budget freeze. Re-check in Q1.'),
    ( 8, 'Mia',       'Kowalski',  'Tidewater Finance',       'tidewater-demo.com',      'CFO',                       'In Conversation', 'LinkedIn',      0, 56000,  60,    4, 'Legal review of the contract in progress.'),
    ( 9, 'Lucas',     'Moreau',    'Orchard Lane Foods',      'orchardlane-demo.com',    'Owner',                     'Engaged',         'Website',       1,  4200,  15,    7, 'Opened last three campaign emails.'),
    (10, 'Isabella',  'Grant',     'Crescent Dental Group',   'crescentdental-demo.com', 'Office Manager',            'Client',          'Webinar',       2, 12800, 180,   21, 'Uses the scheduling module heavily.'),
    (11, 'James',     'Holloway',  'Redstone Consulting',     'redstone-demo.com',       'Managing Partner',          'Do Not Contact',  'Cold Outreach', 3,     0, 260,  200, 'Requested removal from all communications.'),
    (12, 'Charlotte', 'Nguyen',    'Vertex Robotics',         'vertexrobotics-demo.com', 'Product Lead',              'Subscriber',      'Website',       0,     0,   3, null, 'Subscribed from the product blog.'),
    (13, 'Benjamin',  'Adeyemi',   'Harborview Hotels',       'harborview-demo.com',     'General Manager',           'Hot',             'Trade Show',    1, 27500,  18,    3, 'Met at the hospitality expo. Strong fit.'),
    (14, 'Amelia',    'Svensson',  'Pinecrest Academy',       'pinecrest-demo.edu',      'Administrator',             'Engaged',         'Webinar',       2,  6000,  25,   11, 'Asked about education discounts.'),
    (15, 'Henry',     'Castillo',  'Silverline Transport',    'silverline-demo.com',     'Fleet Manager',             'Client',          'Referral',      3, 39000, 290,    8, 'Expanding to two new depots next year.'),
    (16, 'Grace',     'Whitaker',  'Meadowbrook Clinics',     'meadowbrook-demo.com',    'Director of Operations',    'In Conversation', 'Website',       0, 21000,  33,    5, 'Needs HIPAA documentation before signing.'),
    (17, 'Daniel',    'Kim',       'Quantum Leaf Software',   'quantumleaf-demo.com',    'CTO',                       'Dormant',         'LinkedIn',      1,     0, 380,  120, 'Paused evaluation; team restructure.'),
    (18, 'Chloe',     'Dubois',    'Atlas Interiors',         'atlasinteriors-demo.com', 'Founder',                   'Subscriber',      'Newsletter',    2,     0,   2, null, 'New newsletter subscriber.'),
    (19, 'Samuel',    'Reyes',     'Keystone Builders',       'keystone-demo.com',       'Project Manager',           'Engaged',         'Trade Show',    3,  9000,  28,   13, 'Collected brochure at the construction fair.'),
    (20, 'Zoe',       'Hartmann',  'Coral Bay Resorts',       'coralbay-demo.com',       'Head of Guest Experience',  'Hot',             'Website',       0, 19500,   7,    1, 'Booked a discovery call through the website.'),
    (21, 'Owen',      'Fraser',    'Granite State Insurance', 'granitestate-demo.com',   'Claims Director',           'Client',          'Cold Outreach', 1, 61000, 450,   30, 'Largest account in the region.'),
    (22, 'Layla',     'Haddad',    'Sunflower Organics',      'sunflower-demo.com',      'E-commerce Lead',           'In Conversation', 'Referral',      2, 14000,  40,    6, 'Sent revised proposal with 3-year option.'),
    (23, 'Jack',      'O''Connell','Falcon Security',         'falconsecurity-demo.com', 'Operations Manager',        'Subscriber',      'Website',       3,     0,  10, null, 'Signed up for product updates.')
$$;

create or replace function public._demo_tasks()
returns table (
  title text, type text, priority text, due_offset_days int, contact_idx int,
  completed boolean, description text
)
language sql
immutable
set search_path = ''
as $$
  values
    ('Send pricing proposal',        'Email',     'High',    0,    2, false, 'Include the multi-location discount.'),
    ('Discovery call with Zoe',      'Call',      'High',    1,   20, false, 'Walk through guest experience use cases.'),
    ('Contract review follow-up',    'Follow-up', 'High',   -1,    8, false, 'Check on legal comments from Tidewater.'),
    ('Product demo for Brightwave',  'Meeting',   'Medium',  3,    6, false, 'Prepare marketing workflow demo.'),
    ('Share HIPAA documentation',    'Email',     'High',   -2,   16, false, 'Send compliance pack and security overview.'),
    ('Quarterly business review',    'Meeting',   'Medium',  7,    0, false, 'Review usage stats and upsell analytics add-on.'),
    ('Check in after expo',          'Follow-up', 'Medium',  2,   13, false, 'Follow up on hotel group requirements.'),
    ('Send education discount info', 'Email',     'Low',     4,   14, false, ''),
    ('Re-engagement email',          'Email',     'Low',    14,    7, false, 'Try again after budget cycle.'),
    ('Update CRM pipeline report',   'To-do',     'Low',     5, null, false, 'Prepare weekly summary for the team.'),
    ('Renewal call',                 'Call',      'Medium', -5,    5, true,  'Confirmed renewal for another year.'),
    ('Send welcome pack',            'Email',     'Low',    -3,   15, true,  'Onboarding materials sent.'),
    ('Proposal revision',            'Follow-up', 'High',   -1,   22, true,  '3-year option added.')
$$;

create or replace function public._demo_activities()
returns table (type text, description text, contact_idx int, days_ago int, hours_ago int)
language sql
immutable
set search_path = ''
as $$
  values
    ('stage_changed',   'Zoe Hartmann moved from Engaged to Hot',          20, 0, 2),
    ('call_logged',     'Logged a call with Sofia Ramirez (12 min)',        2, 0, 5),
    ('email_sent',      'Sent follow-up email to Marcus Chen',              1, 1, 1),
    ('contact_created', 'Chloe Dubois was added as a Subscriber',          18, 2, 0),
    ('meeting_held',    'Product walkthrough with Ava Fitzgerald',          6, 2, 4),
    ('task_completed',  'Completed task: Proposal revision',               22, 1, 3),
    ('contact_created', 'Charlotte Nguyen was added as a Subscriber',      12, 3, 0),
    ('note_added',      'Note added to Benjamin Adeyemi',                  13, 3, 6),
    ('stage_changed',   'Mia Kowalski moved from Hot to In Conversation',   8, 4, 0),
    ('task_completed',  'Completed task: Send welcome pack',               15, 3, 2),
    ('email_sent',      'Sent renewal reminder to Liam Novak',              5, 5, 0),
    ('task_completed',  'Completed task: Renewal call',                     5, 5, 3)
$$;

-- -----------------------------------------------------------------------------
-- Internal: delete only demo rows.
--
-- Deleting a contact cascades to its notes and unlinks its tasks/activities
-- (foreign keys in 0002). To guarantee that real records are never deleted or
-- changed, this function first checks for REAL (is_demo = false) notes, tasks
-- or activities linked to demo contacts and, if any exist, raises an error
-- (SQLSTATE P0001) reporting the counts. Nothing is deleted in that case.
--
-- The demo contacts are locked FOR UPDATE before the check, so nobody can link
-- a new record to them between the check and the delete (inserting a row that
-- references a contact needs a lock that conflicts with FOR UPDATE; such an
-- insert waits, then fails because the contact is gone).
-- -----------------------------------------------------------------------------
create or replace function public._delete_demo_data()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  real_notes      bigint;
  real_tasks      bigint;
  real_activities bigint;
begin
  perform 1 from public.contacts where is_demo for update;

  select count(*) into real_notes
  from public.contact_notes n join public.contacts c on c.id = n.contact_id
  where c.is_demo and not n.is_demo;

  select count(*) into real_tasks
  from public.tasks t join public.contacts c on c.id = t.contact_id
  where c.is_demo and not t.is_demo;

  select count(*) into real_activities
  from public.activities a join public.contacts c on c.id = a.contact_id
  where c.is_demo and not a.is_demo;

  if real_notes + real_tasks + real_activities > 0 then
    raise exception using
      errcode = 'P0001',
      message = format(
        'Demo data was not removed: real records are linked to demo contacts (%s notes, %s tasks, %s activities)',
        real_notes, real_tasks, real_activities),
      hint = 'List them with supabase/setup/review_demo_links.sql, then move or delete them deliberately and try again.';
  end if;

  perform set_config('app.skip_activity_log', 'on', true);
  delete from public.activities    where is_demo;
  delete from public.tasks         where is_demo;
  delete from public.contact_notes where is_demo;
  delete from public.contacts      where is_demo;
  perform set_config('app.skip_activity_log', 'off', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- Internal: (re)load the demo dataset. Replaces existing demo rows only;
-- real (non-demo) records are never touched.
-- -----------------------------------------------------------------------------
create or replace function public._seed_demo_data()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ts      timestamptz := now();
  cids    uuid[]      := array(select gen_random_uuid() from generate_series(1, 24));
  owners  uuid[]      := array(
                           select id from public.profiles
                           where is_active
                           order by (role = 'admin') desc, created_at
                         );
  n_owner int         := coalesce(array_length(owners, 1), 0);
begin
  perform public._delete_demo_data();
  perform set_config('app.skip_activity_log', 'on', true);

  insert into public.contacts (
    id, first_name, last_name, email, phone, company, job_title, stage, source,
    owner_id, deal_value, created_at, updated_at, last_contacted_at, created_by, is_demo
  )
  select
    cids[d.idx + 1],
    d.first_name,
    d.last_name,
    regexp_replace(lower(d.first_name || '.' || d.last_name), '[^a-z.]', '', 'g') || '@' || d.domain,
    format('(555) %s-%s', lpad((200 + d.idx * 17)::text, 3, '0'), right((1000 + d.idx * 263)::text, 4)),
    d.company,
    d.job_title,
    d.stage,
    d.source,
    case when n_owner = 0 then null else owners[(d.owner_slot % n_owner) + 1] end,
    d.deal_value,
    ts - make_interval(days => d.created_days_ago),
    ts - make_interval(days => coalesce(d.last_contact_days_ago, d.created_days_ago)),
    case when d.last_contact_days_ago is null then null
         else ts - make_interval(days => d.last_contact_days_ago, hours => 1) end,
    null,
    true
  from public._demo_contacts() d;

  insert into public.contact_notes (contact_id, content, author_id, created_at, is_demo)
  select cids[d.idx + 1], d.note, null,
         ts - make_interval(days => greatest(d.created_days_ago - 1, 0), hours => 2), true
  from public._demo_contacts() d;

  insert into public.tasks (
    title, description, type, priority, due_date, completed, completed_at,
    contact_id, created_by, created_at, is_demo
  )
  select
    t.title, t.description, t.type, t.priority,
    (ts + make_interval(days => t.due_offset_days))::date,
    t.completed,
    case when t.completed then ts - make_interval(days => abs(t.due_offset_days)) else null end,
    case when t.contact_idx is null then null else cids[t.contact_idx + 1] end,
    null,
    ts - make_interval(days => abs(t.due_offset_days) + 3),
    true
  from public._demo_tasks() t;

  insert into public.activities (type, description, contact_id, actor_id, created_at, is_demo)
  select a.type, a.description, cids[a.contact_idx + 1], null,
         ts - make_interval(days => a.days_ago, hours => a.hours_ago), true
  from public._demo_activities() a;

  perform set_config('app.skip_activity_log', 'off', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- Admin-only RPCs used by the Settings page
-- Each re-checks is_admin() inside the database; the UI check is cosmetic.
-- -----------------------------------------------------------------------------
create or replace function public.reset_demo_data()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can reset demo data' using errcode = '42501';
  end if;
  perform public._seed_demo_data();
  perform public.write_activity('demo_data_reset', 'Demo data was reset by an admin', null, false);
end;
$$;

create or replace function public.remove_demo_data()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can remove demo data' using errcode = '42501';
  end if;
  perform public._delete_demo_data();
  perform public.write_activity('demo_data_removed', 'Demo data was removed by an admin', null, false);
end;
$$;

-- Deletes ALL CRM data (real and demo). Requires the exact confirmation
-- phrase so it cannot be triggered by accident, and leaves an audit entry.
drop function if exists public.clear_all_crm_data();   -- old signature (no confirmation)

create or replace function public.clear_all_crm_data(p_confirm text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  n_contacts bigint;
  n_tasks    bigint;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can clear CRM data' using errcode = '42501';
  end if;
  if p_confirm is distinct from 'DELETE ALL CRM DATA' then
    raise exception 'Confirmation phrase does not match' using errcode = '22023';
  end if;

  perform set_config('app.skip_activity_log', 'on', true);
  delete from public.activities    where true;
  delete from public.tasks         where true;
  get diagnostics n_tasks = row_count;
  delete from public.contact_notes where true;
  delete from public.contacts      where true;
  get diagnostics n_contacts = row_count;
  perform set_config('app.skip_activity_log', 'off', true);

  perform public.write_activity(
    'data_cleared',
    format('All CRM data was cleared by an admin (%s contacts, %s tasks)', n_contacts, n_tasks),
    null, false);
end;
$$;

-- Privileges (least privilege):
--  * Internal "_" functions: owner only. Revoked from every API role,
--    including service_role (Supabase grants it EXECUTE by default; the app
--    never needs it, and it would bypass the admin check in the RPCs).
--  * RPCs: callable only by signed-in users ("authenticated"), and each one
--    refuses anyone who is not an active admin. service_role cannot call them
--    (it has no admin profile, so they would refuse it anyway).
revoke execute on function public._demo_contacts()    from public, anon, authenticated, service_role;
revoke execute on function public._demo_tasks()       from public, anon, authenticated, service_role;
revoke execute on function public._demo_activities()  from public, anon, authenticated, service_role;
revoke execute on function public._delete_demo_data() from public, anon, authenticated, service_role;
revoke execute on function public._seed_demo_data()   from public, anon, authenticated, service_role;
revoke execute on function public.reset_demo_data()          from public, anon, service_role;
revoke execute on function public.remove_demo_data()         from public, anon, service_role;
revoke execute on function public.clear_all_crm_data(text)   from public, anon, service_role;
grant  execute on function public.reset_demo_data()    to authenticated;
grant  execute on function public.remove_demo_data()   to authenticated;
grant  execute on function public.clear_all_crm_data(text) to authenticated;
