-- =============================================================================
-- SETUP 02 — Load FICTIONAL demo data (testing only)
-- =============================================================================
-- Run AFTER 01_create_first_admin.sql so demo contacts can be assigned to a
-- real staff/admin profile as owner.
--
-- All rows are flagged is_demo = true. Re-running replaces the demo rows and
-- never touches real records. Remove before clinic handover with
-- remove_demo_data.sql.
-- =============================================================================

select public._seed_demo_data();

-- Verify
select
  (select count(*) from public.contacts      where is_demo) as demo_contacts,      -- expect 24
  (select count(*) from public.contact_notes where is_demo) as demo_notes,         -- expect 24
  (select count(*) from public.tasks         where is_demo) as demo_tasks,         -- expect 13
  (select count(*) from public.activities    where is_demo) as demo_activities;    -- expect 12
