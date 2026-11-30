-- =============================================================================
-- REVIEW: real records linked to demo contacts (READ-ONLY, changes nothing)
-- =============================================================================
-- Demo cleanup (Settings → "Remove demo data", remove_demo_data.sql,
-- handover_finalize.sql) refuses to run while real (is_demo = false) notes,
-- tasks or activities are linked to a demo contact, so that real work is never
-- deleted or altered by accident.
--
-- Run this in the SQL Editor to see exactly which records are blocking it.
-- Then decide, record by record, in the app or the Table Editor:
--   * a real note    → copy it to the correct real contact, then delete it
--   * a real task    → edit the task and link it to a real contact (or none)
--   * a real activity entry → these are history rows created when staff added
--     a note/task to a demo contact; delete them in the Table Editor once the
--     note/task itself has been handled
-- and run demo cleanup again.
-- =============================================================================

select 'note' as record_type, n.id as record_id, n.created_at,
       left(n.content, 80) as summary,
       c.first_name || ' ' || c.last_name as demo_contact, c.id as demo_contact_id
from public.contact_notes n
join public.contacts c on c.id = n.contact_id
where c.is_demo and not n.is_demo

union all

select 'task', t.id, t.created_at, left(t.title, 80),
       c.first_name || ' ' || c.last_name, c.id
from public.tasks t
join public.contacts c on c.id = t.contact_id
where c.is_demo and not t.is_demo

union all

select 'activity', a.id, a.created_at, left(a.description, 80),
       c.first_name || ' ' || c.last_name, c.id
from public.activities a
join public.contacts c on c.id = a.contact_id
where c.is_demo and not a.is_demo

order by record_type, created_at;
