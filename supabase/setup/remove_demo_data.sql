-- =============================================================================
-- Remove ALL demo data (run before handing the CRM over to the clinic)
-- =============================================================================
-- Deletes only rows flagged is_demo = true. Real records are never deleted or
-- changed: if real notes, tasks or activities are linked to a demo contact,
-- this stops with an error giving the counts, and NOTHING is deleted.
-- See which records are linked with review_demo_links.sql.
-- =============================================================================

select public._delete_demo_data();

-- Verify: every count should be 0.
select
  (select count(*) from public.contacts      where is_demo) as demo_contacts,
  (select count(*) from public.contact_notes where is_demo) as demo_notes,
  (select count(*) from public.tasks         where is_demo) as demo_tasks,
  (select count(*) from public.activities    where is_demo) as demo_activities;
