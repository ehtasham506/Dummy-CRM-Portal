-- =============================================================================
-- RLS / permission test suite — run in the Supabase SQL Editor
-- =============================================================================
-- What it does
--   * Creates throw-away auth users inside a sub-transaction:
--       invited admin, invited staff, uninvited (inactive) user, and a
--       self-signup attacker who puts fake "invited/admin" claims in the
--       user-editable metadata
--   * Impersonates each one (plus an anonymous visitor) exactly the way the
--     Supabase API does: SET ROLE + request.jwt.claims.
--   * Tries allowed AND forbidden actions and records PASS / FAIL.
--   * Checks the catalog: RLS on every table, no anon grants, and the exact
--     list of functions each API role may execute.
--   * Checks that tables/functions created in the future start locked.
--   * Rolls EVERYTHING back at the end — no users, contacts, activity rows or
--     test objects are left behind, and your real data is never modified.
--
-- How to read the output
--   One row per check. Every row must show passed = true.
--   The final row ("SUMMARY") shows the totals.
--
-- Not covered here: two admins demoting each other at the SAME moment needs
-- two concurrent sessions; it is prevented by the advisory lock in 0001.
--
-- Safe to run repeatedly, on any environment, after migrations 0001–0006.
-- =============================================================================

-- Helper: impersonate a user for the rest of the current (sub)transaction.
create or replace function pg_temp.act_as(p_uid uuid, p_role text)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims',
    case when p_uid is null
         then json_build_object('role', p_role)::text
         else json_build_object('sub', p_uid, 'role', p_role)::text end,
    true);
  execute format('set local role %I', p_role);
end;
$$;

-- Helper: counts + checksum of every REAL (is_demo = false) CRM row.
-- Used to prove that demo cleanup never deletes or changes real records.
create or replace function pg_temp.real_rows_fingerprint()
returns text
language sql
as $$
  select concat_ws(' | ',
    (select count(*) || ' contacts ' || coalesce(md5(string_agg(c::text, ',' order by c.id)), '-') from public.contacts c where not c.is_demo),
    (select count(*) || ' notes '    || coalesce(md5(string_agg(n::text, ',' order by n.id)), '-') from public.contact_notes n where not n.is_demo),
    (select count(*) || ' tasks '    || coalesce(md5(string_agg(t::text, ',' order by t.id)), '-') from public.tasks t where not t.is_demo),
    (select count(*) || ' activities ' || coalesce(md5(string_agg(a::text, ',' order by a.id)), '-') from public.activities a where not a.is_demo)
  );
$$;

create or replace function pg_temp.run_rls_tests()
returns table (test_no int, scenario text, passed boolean, detail text)
language plpgsql
as $$
declare
  admin_id    uuid := gen_random_uuid();
  staff_id    uuid := gen_random_uuid();
  inactive_id uuid := gen_random_uuid();
  signup_id   uuid := gen_random_uuid();
  sfx         text := replace(gen_random_uuid()::text, '-', '');
  c1          uuid;   -- contact created by setup
  c_new       uuid;
  t1          uuid;   -- task created by setup
  t_new       uuid;
  n_admin     uuid;   -- note written by admin
  n_staff     uuid;   -- note written by staff
  n           bigint;
  ok          boolean;
  info        text;
  v_text      text;
  v_json      jsonb;
  n2          bigint;
  imported_id uuid;
  demo_cid    uuid;    -- demo contact created for the cleanup tests
  real_cid    uuid;    -- real contact that must survive demo cleanup
  link_id     uuid;
  v_before    text;
  v_after     text;
  v_role      text;
  v_fn        text;
  names       text[]    := '{}';
  passes      boolean[] := '{}';
  details     text[]    := '{}';
begin
  -- ===========================================================================
  -- Everything below runs inside a sub-transaction that is always rolled back.
  -- ===========================================================================
  begin
    -- ======================= CATALOG CHECKS (as owner) =======================
    select count(*) into n
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public'
      and c.relname in ('profiles', 'contacts', 'contact_notes', 'tasks', 'activities')
      and c.relrowsecurity;
    names := names || 'Catalog: RLS enabled on all 5 CRM tables'::text; passes := passes || (n = 5); details := details || (n || ' of 5 tables have RLS');

    select count(*) into n
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
    names := names || 'Catalog: no table in public without RLS'::text; passes := passes || (n = 0); details := details || (n || ' unprotected tables');

    select count(*) into n
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'S')
      and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
        or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE'));
    names := names || 'Catalog: anon has no privileges on any public table'::text; passes := passes || (n = 0); details := details || (n || ' tables accessible to anon');

    select coalesce(string_agg(p.proname, ', ' order by p.proname), '(none)') into v_text
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE');
    names := names || 'Catalog: anon cannot execute any public function'::text; passes := passes || (v_text = '(none)'); details := details || ('anon can execute: ' || v_text);

    select coalesce(string_agg(p.proname, ', ' order by p.proname), '(none)') into v_text
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'EXECUTE');
    names := names || 'Catalog: signed-in users can execute ONLY the intended functions'::text;
    passes := passes || (v_text = case when to_regprocedure('public.reset_demo_data()') is null
      then 'clear_all_crm_data, import_crm_backup, is_active_user, is_admin, log_interaction'                                   -- after handover
      else 'clear_all_crm_data, import_crm_backup, is_active_user, is_admin, log_interaction, remove_demo_data, reset_demo_data' end);
    details := details || ('authenticated can execute: ' || v_text);

    -- Internal demo helpers: no API role may execute them (owner only).
    v_text := '';
    foreach v_fn in array array['_demo_contacts()', '_demo_tasks()', '_demo_activities()', '_delete_demo_data()', '_seed_demo_data()'] loop
      if to_regprocedure('public.' || v_fn) is not null then
        foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
          if has_function_privilege(v_role, ('public.' || v_fn)::regprocedure, 'EXECUTE') then
            v_text := v_text || v_role || ' -> ' || v_fn || '; ';
          end if;
        end loop;
      end if;
    end loop;
    ok := (v_text = ''); info := case when ok then 'owner only (anon, authenticated, service_role all denied)' else 'executable by: ' || v_text end;
    names := names || 'Catalog: internal demo helpers cannot be executed by anon, signed-in users or service_role'::text; passes := passes || ok; details := details || info;

    -- Destructive RPCs: signed-in users only (each re-checks admin); never anon or service_role.
    v_text := '';
    foreach v_fn in array array['reset_demo_data()', 'remove_demo_data()', 'clear_all_crm_data(text)', 'import_crm_backup(jsonb)'] loop
      if to_regprocedure('public.' || v_fn) is not null then
        foreach v_role in array array['anon', 'service_role'] loop
          if has_function_privilege(v_role, ('public.' || v_fn)::regprocedure, 'EXECUTE') then
            v_text := v_text || v_role || ' -> ' || v_fn || '; ';
          end if;
        end loop;
      end if;
    end loop;
    ok := (v_text = ''); info := case when ok then 'anon and service_role denied' else 'executable by: ' || v_text end;
    names := names || 'Catalog: admin RPCs (reset, remove, clear, import) cannot be executed by anon or service_role'::text; passes := passes || ok; details := details || info;

    -- ======================= ACCOUNT CREATION =======================
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
    values
      (admin_id,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'rls-admin-' || sfx || '@test.invalid',    '{"full_name":"RLS Test Admin"}',   '{"crm_invited":true}', now(), now()),
      (staff_id,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'rls-staff-' || sfx || '@test.invalid',    '{"full_name":"RLS Test Staff"}',   '{"crm_invited":true}', now(), now()),
      (inactive_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'rls-inactive-' || sfx || '@test.invalid', '{"full_name":"RLS Test Inactive"}', '{}', now(), now()),
      -- Attacker: self sign-up with forged claims in USER metadata (user-editable)
      (signup_id,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'rls-signup-' || sfx || '@test.invalid',
       '{"full_name":"Self Signup","crm_invited":true,"role":"admin","is_active":true}',
       '{"provider":"email","providers":["email"]}', now(), now());

    select count(*) into n from public.profiles where id in (admin_id, staff_id) and role = 'staff' and is_active;
    names := names || 'Accounts: server-invited users start as ACTIVE staff (never admin)'::text; passes := passes || (n = 2); details := details || (n || ' of 2 invited profiles active staff');

    select count(*) into n from public.profiles where id = inactive_id and role = 'staff' and not is_active;
    names := names || 'Accounts: uninvited users start INACTIVE'::text; passes := passes || (n = 1); details := details || (n || ' of 1 inactive');

    select count(*) into n from public.profiles where id = signup_id and role = 'staff' and not is_active;
    names := names || 'Accounts: self sign-up with forged metadata stays inactive staff'::text; passes := passes || (n = 1); details := details || (n || ' of 1 inactive staff');

    update public.profiles set role = 'admin' where id = admin_id;

    insert into public.contacts (first_name, last_name, email, stage, source, owner_id)
    values ('Rls', 'Fixture', 'rls.fixture@test.invalid', 'Engaged', 'Website', staff_id)
    returning id into c1;
    insert into public.tasks (title, type, priority, due_date, contact_id)
    values ('RLS fixture task', 'Call', 'Low', current_date, c1)
    returning id into t1;
    insert into public.contact_notes (contact_id, content, author_id)
    values (c1, 'Admin-written fixture note', admin_id)
    returning id into n_admin;

    -- ======================= ANONYMOUS VISITOR =======================
    perform pg_temp.act_as(null, 'anon');

    begin
      select count(*) into n from public.contacts;
      ok := (n = 0); info := n || ' contacts visible';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Anon: cannot read contacts'::text; passes := passes || ok; details := details || info;

    begin
      select count(*) into n from public.profiles;
      ok := (n = 0); info := n || ' profiles visible';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Anon: cannot read staff profiles'::text; passes := passes || ok; details := details || info;

    begin
      select count(*) into n from public.tasks;
      ok := (n = 0); info := n || ' tasks visible';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Anon: cannot read tasks'::text; passes := passes || ok; details := details || info;

    begin
      select count(*) into n from public.activities;
      ok := (n = 0); info := n || ' activities visible';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Anon: cannot read activities'::text; passes := passes || ok; details := details || info;

    begin
      insert into public.contacts (first_name) values ('Anon Insert');
      ok := false; info := 'insert succeeded';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Anon: cannot create contacts'::text; passes := passes || ok; details := details || info;

    begin
      perform public.clear_all_crm_data('DELETE ALL CRM DATA');
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Anon: cannot call clear_all_crm_data()'::text; passes := passes || ok; details := details || info;

    begin
      perform public.reset_demo_data();
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    names := names || 'Anon: cannot call reset_demo_data()'::text; passes := passes || ok; details := details || info;

    begin
      perform public.remove_demo_data();
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    names := names || 'Anon: cannot call remove_demo_data()'::text; passes := passes || ok; details := details || info;

    begin
      perform public._delete_demo_data();
      ok := false; info := 'internal function callable';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    names := names || 'Anon: cannot call internal _delete_demo_data()'::text; passes := passes || ok; details := details || info;

    begin
      perform public._seed_demo_data();
      ok := false; info := 'internal function callable';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    names := names || 'Anon: cannot call internal _seed_demo_data()'::text; passes := passes || ok; details := details || info;

    begin
      perform * from public._demo_contacts();
      ok := false; info := 'internal function callable';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    names := names || 'Anon: cannot call internal _demo_contacts()'::text; passes := passes || ok; details := details || info;

    begin
      perform public.write_activity('email_sent', 'Forged by anon', null, false);
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Anon: cannot call internal write_activity()'::text; passes := passes || ok; details := details || info;

    begin
      perform public.log_interaction(c1, 'call_logged');
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Anon: cannot call log_interaction()'::text; passes := passes || ok; details := details || info;

    begin
      perform public.import_crm_backup('{}'::jsonb);
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Anon: cannot call import_crm_backup()'::text; passes := passes || ok; details := details || info;

    reset role;

    -- ======================= SELF SIGN-UP (attacker) =======================
    perform pg_temp.act_as(signup_id, 'authenticated');

    select count(*) into n from public.contacts;
    names := names || 'Self sign-up: cannot read contacts'::text; passes := passes || (n = 0); details := details || (n || ' contacts visible');

    begin
      insert into public.contacts (first_name) values ('Signup Insert');
      ok := false; info := 'insert succeeded';
    exception when insufficient_privilege then ok := true; info := 'blocked by RLS';
    end;
    names := names || 'Self sign-up: cannot create contacts'::text; passes := passes || ok; details := details || info;

    begin
      update public.profiles set is_active = true, role = 'admin' where id = signup_id;
      get diagnostics n = row_count;
      ok := (n = 0); info := n || ' rows updated';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Self sign-up: cannot activate or promote self'::text; passes := passes || ok; details := details || info;

    reset role;

    -- ======================= ACTIVE STAFF =======================
    perform pg_temp.act_as(staff_id, 'authenticated');

    select count(*) into n from public.contacts where id = c1;
    names := names || 'Staff: can read contacts'::text; passes := passes || (n = 1); details := details || (n || ' fixture contact visible');

    select count(*) into n from public.profiles where id in (admin_id, staff_id);
    names := names || 'Staff: can read staff list (for owner dropdown)'::text; passes := passes || (n = 2); details := details || (n || ' profiles visible');

    begin
      insert into public.contacts (first_name, last_name, stage, source)
      values ('Staff', 'Created', 'Subscriber', 'Website') returning id into c_new;
      select created_by::text into v_text from public.contacts where id = c_new;
      ok := (v_text = staff_id::text); info := 'created_by=' || coalesce(v_text, 'null');
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Staff: can create contacts (created_by stamped by DB)'::text; passes := passes || ok; details := details || info;

    begin
      insert into public.contacts (first_name, is_demo) values ('Spoof', true);
      ok := false; info := 'is_demo was writable';
    exception when insufficient_privilege then ok := true; info := 'permission denied on is_demo';
    end;
    names := names || 'Staff: cannot set is_demo'::text; passes := passes || ok; details := details || info;

    begin
      insert into public.contacts (first_name, created_by) values ('Spoof', admin_id);
      ok := false; info := 'created_by was writable';
    exception when insufficient_privilege then ok := true; info := 'permission denied on created_by';
    end;
    names := names || 'Staff: cannot spoof created_by'::text; passes := passes || ok; details := details || info;

    begin
      insert into public.contacts (first_name, stage) values ('Bad', 'Not A Stage');
      ok := false; info := 'invalid stage accepted';
    exception when check_violation then ok := true; info := 'rejected by CHECK constraint';
    end;
    names := names || 'Staff: invalid stage rejected by database'::text; passes := passes || ok; details := details || info;

    begin
      insert into public.contacts (first_name, email) values ('Dup', 'RLS.Fixture@TEST.invalid');
      ok := false; info := 'duplicate email accepted';
    exception when unique_violation then ok := true; info := 'rejected by unique index (case-insensitive)';
    end;
    names := names || 'Staff: duplicate contact email rejected by database'::text; passes := passes || ok; details := details || info;

    begin
      update public.contacts set stage = 'Hot', company = 'Updated Co' where id = c1;
      get diagnostics n = row_count;
      ok := (n = 1); info := n || ' row updated';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Staff: can edit contacts'::text; passes := passes || ok; details := details || info;

    select count(*) into n from public.activities
    where contact_id = c1 and type = 'stage_changed' and actor_id = staff_id;
    names := names || 'Staff: stage change logged by DB with correct actor'::text; passes := passes || (n = 1); details := details || (n || ' stage_changed activity');

    begin
      update public.contacts set stage = 'Client' where id in (c1, c_new);
      get diagnostics n = row_count;
      ok := (n = 2); info := n || ' rows updated';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Staff: can change stage of several contacts (bulk)'::text; passes := passes || ok; details := details || info;

    begin
      delete from public.contacts where id = c1;
      get diagnostics n = row_count;
      ok := (n = 0); info := n || ' rows deleted';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Staff: cannot delete contacts'::text; passes := passes || ok; details := details || info;

    begin
      delete from public.contacts where id in (c1, c_new);
      get diagnostics n = row_count;
      ok := (n = 0); info := n || ' rows deleted';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Staff: cannot bulk delete contacts'::text; passes := passes || ok; details := details || info;

    begin
      insert into public.tasks (title, type, priority, due_date, contact_id)
      values ('Staff task', 'Email', 'High', current_date + 1, c1) returning id into t_new;
      update public.tasks set completed = true where id = t_new;
      select completed_at::text into v_text from public.tasks where id = t_new;
      ok := v_text is not null; info := 'completed_at=' || coalesce(v_text, 'null');
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Staff: can create + complete tasks (completed_at set by DB)'::text; passes := passes || ok; details := details || info;

    begin
      update public.tasks set completed_at = now() - interval '1 year' where id = t1;
      ok := false; info := 'completed_at was writable';
    exception when insufficient_privilege then ok := true; info := 'permission denied on completed_at';
    end;
    names := names || 'Staff: cannot forge task completed_at'::text; passes := passes || ok; details := details || info;

    begin
      delete from public.tasks where id = t1;
      get diagnostics n = row_count;
      ok := (n = 0); info := n || ' rows deleted';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Staff: cannot delete tasks'::text; passes := passes || ok; details := details || info;

    begin
      insert into public.contact_notes (contact_id, content) values (c1, 'Staff note') returning id into n_staff;
      delete from public.contact_notes where id = n_staff;
      get diagnostics n = row_count;
      ok := (n = 1); info := 'own note added and deleted';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Staff: can add and delete OWN notes'::text; passes := passes || ok; details := details || info;

    begin
      delete from public.contact_notes where id = n_admin;
      get diagnostics n = row_count;
      ok := (n = 0); info := n || ' rows deleted';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Staff: cannot delete another user''s note'::text; passes := passes || ok; details := details || info;

    begin
      insert into public.activities (type, description) values ('email_sent', 'Forged activity');
      ok := false; info := 'insert succeeded';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Staff: cannot forge activity log entries (INSERT)'::text; passes := passes || ok; details := details || info;

    begin
      perform public.write_activity('email_sent', 'Forged via internal function', c1, false);
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Staff: cannot forge activity via write_activity()'::text; passes := passes || ok; details := details || info;

    begin
      delete from public.activities where true;
      get diagnostics n = row_count;
      ok := (n = 0); info := n || ' rows deleted';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Staff: cannot clear activity log'::text; passes := passes || ok; details := details || info;

    begin
      perform public.log_interaction(c1, 'call_logged');
      select count(*) into n from public.activities
      where contact_id = c1 and type = 'call_logged' and actor_id = staff_id;
      ok := (n = 1); info := n || ' call_logged activity';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Staff: can log interactions via RPC'::text; passes := passes || ok; details := details || info;

    begin
      update public.profiles set role = 'admin' where id = staff_id;
      ok := false; info := 'self-promotion succeeded';
    exception when insufficient_privilege then ok := true; info := sqlerrm;
    end;
    names := names || 'Staff: cannot promote self to admin'::text; passes := passes || ok; details := details || info;

    begin
      update public.profiles set is_active = false where id = admin_id;
      get diagnostics n = row_count;
      ok := (n = 0); info := n || ' rows updated';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Staff: cannot deactivate other users'::text; passes := passes || ok; details := details || info;

    begin
      update public.profiles set is_active = true where id = inactive_id;
      get diagnostics n = row_count;
      ok := (n = 0); info := n || ' rows updated';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Staff: cannot activate other users'::text; passes := passes || ok; details := details || info;

    begin
      update public.profiles set full_name = 'RLS Staff Renamed' where id = staff_id;
      get diagnostics n = row_count;
      ok := (n = 1); info := n || ' row updated';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Staff: can edit own display name'::text; passes := passes || ok; details := details || info;

    begin
      perform public.reset_demo_data();
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := sqlerrm;
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    names := names || 'Staff: cannot reset demo data'::text; passes := passes || ok; details := details || info;

    begin
      perform public.remove_demo_data();
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := sqlerrm;
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    names := names || 'Staff: cannot remove demo data'::text; passes := passes || ok; details := details || info;

    begin
      perform public.clear_all_crm_data('DELETE ALL CRM DATA');
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := sqlerrm;
    end;
    names := names || 'Staff: cannot clear all CRM data (even with the phrase)'::text; passes := passes || ok; details := details || info;

    begin
      perform public._seed_demo_data();
      ok := false; info := 'internal function callable';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    names := names || 'Staff: cannot call internal _seed_demo_data()'::text; passes := passes || ok; details := details || info;

    begin
      perform public._delete_demo_data();
      ok := false; info := 'internal function callable';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    names := names || 'Staff: cannot call internal _delete_demo_data()'::text; passes := passes || ok; details := details || info;

    begin
      perform * from public._demo_tasks();
      ok := false; info := 'internal function callable';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    names := names || 'Staff: cannot call internal _demo_tasks()'::text; passes := passes || ok; details := details || info;

    begin
      perform public.import_crm_backup('{"contacts":[{"firstName":"Staff Import"}]}'::jsonb);
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := sqlerrm;
    end;
    names := names || 'Staff: cannot import backups'::text; passes := passes || ok; details := details || info;

    reset role;

    -- ======================= INACTIVE (UNINVITED / DEACTIVATED) =======================
    perform pg_temp.act_as(inactive_id, 'authenticated');

    select count(*) into n from public.contacts;
    names := names || 'Inactive: cannot read contacts'::text; passes := passes || (n = 0); details := details || (n || ' contacts visible');

    select count(*) into n from public.tasks;
    names := names || 'Inactive: cannot read tasks'::text; passes := passes || (n = 0); details := details || (n || ' tasks visible');

    select count(*) into n from public.profiles;
    names := names || 'Inactive: sees only own profile'::text; passes := passes || (n = 1); details := details || (n || ' profiles visible');

    begin
      insert into public.contacts (first_name) values ('Inactive Insert');
      ok := false; info := 'insert succeeded';
    exception when insufficient_privilege then ok := true; info := 'blocked by RLS';
    end;
    names := names || 'Inactive: cannot create contacts'::text; passes := passes || ok; details := details || info;

    begin
      update public.contacts set company = 'Hacked' where id = c1;
      get diagnostics n = row_count;
      ok := (n = 0); info := n || ' rows updated';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Inactive: cannot edit contacts'::text; passes := passes || ok; details := details || info;

    begin
      perform public.log_interaction(c1, 'email_sent');
      ok := false; info := 'call succeeded';
    exception when insufficient_privilege then ok := true; info := sqlerrm;
    end;
    names := names || 'Inactive: cannot log interactions'::text; passes := passes || ok; details := details || info;

    begin
      update public.profiles set is_active = true where id = inactive_id;
      get diagnostics n = row_count;
      ok := (n = 0); info := n || ' rows updated';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Inactive: cannot reactivate self'::text; passes := passes || ok; details := details || info;

    reset role;
    update public.profiles set role = 'admin' where id = inactive_id;   -- deactivated admin
    perform pg_temp.act_as(inactive_id, 'authenticated');
    v_text := '';
    begin
      perform public.reset_demo_data();
      v_text := v_text || 'reset_demo_data ran; ';
    exception when insufficient_privilege or undefined_function then null;
    end;
    begin
      perform public.remove_demo_data();
      v_text := v_text || 'remove_demo_data ran; ';
    exception when insufficient_privilege or undefined_function then null;
    end;
    begin
      perform public.clear_all_crm_data('DELETE ALL CRM DATA');
      v_text := v_text || 'clear_all_crm_data ran; ';
    exception when insufficient_privilege then null;
    end;
    ok := (v_text = ''); info := case when ok then 'all three refused' else v_text end;
    names := names || 'Deactivated admin: cannot reset, remove or clear data'::text; passes := passes || ok; details := details || info;
    reset role;
    update public.profiles set role = 'staff' where id = inactive_id;

    reset role;

    -- ======================= ADMIN =======================
    perform pg_temp.act_as(admin_id, 'authenticated');

    begin
      update public.profiles set is_active = true where id = inactive_id;
      update public.profiles set role = 'admin' where id = staff_id;
      update public.profiles set role = 'staff' where id = staff_id;
      ok := true; info := 'activated user, promoted and demoted staff';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Admin: can activate staff and change roles'::text; passes := passes || ok; details := details || info;

    begin
      select public.import_crm_backup(jsonb_build_object(
        'contacts', jsonb_build_array(
          jsonb_build_object(
            'id', 'old-1', 'firstName', 'Imported', 'lastName', 'Person', 'email', 'Imported.Person@Test.Invalid',
            'stage', 'Client', 'source', 'Referral', 'owner', 'RLS Test Admin', 'dealValue', 1234,
            'createdAt', '2020-01-02T03:04:05Z', 'lastContactedAt', '2999-01-01T00:00:00Z',
            'isDemo', true, 'createdBy', staff_id::text, 'is_demo', true, 'created_by', staff_id::text,
            'notes', jsonb_build_array(jsonb_build_object('content', 'Imported note', 'createdAt', '2020-01-03T00:00:00Z'))),
          jsonb_build_object('id', 'old-dup', 'firstName', 'Dup', 'email', 'rls.fixture@test.invalid')),
        'tasks', jsonb_build_array(
          jsonb_build_object('title', 'Imported task', 'type', 'Call', 'priority', 'High', 'dueDate', '2020-02-01',
            'completed', true, 'completedAt', '2020-02-02T00:00:00Z', 'contactId', 'old-1', 'createdAt', '2020-01-05T00:00:00Z'),
          jsonb_build_object('title', 'Task of existing contact', 'dueDate', '2020-02-01', 'contactId', 'old-dup')),
        'activities', jsonb_build_array(
          jsonb_build_object('type', 'call_logged', 'description', 'Imported call', 'contactId', 'old-1', 'timestamp', '2020-01-04T00:00:00Z'))
      )) into v_json;
      ok := v_json = '{"contacts":1,"skipped":1,"notes":1,"tasks":1,"activities":1}'::jsonb;
      info := v_json::text;
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Admin: can import a backup (duplicate email skipped)'::text; passes := passes || ok; details := details || info;

    select id into imported_id from public.contacts where email = 'imported.person@test.invalid';
    select count(*) into n from public.contacts
    where id = imported_id and created_at = '2020-01-02T03:04:05Z'::timestamptz
      and last_contacted_at <= now() and not is_demo and created_by = admin_id and owner_id = admin_id and deal_value = 1234;
    ok := (n = 1);
    info := case when n = 1 then 'dates kept, future date clamped, owner matched, created_by=admin, is_demo=false' else 'imported contact fields wrong' end;
    names := names || 'Admin import: keeps history but cannot forge created_by / is_demo'::text; passes := passes || ok; details := details || info;

    select count(*) into n from public.contact_notes
    where contact_id = imported_id and author_id = admin_id and created_at = '2020-01-03T00:00:00Z'::timestamptz;
    select count(*) into n2 from public.tasks
    where contact_id = imported_id and completed and completed_at = '2020-02-02T00:00:00Z'::timestamptz and created_by = admin_id;
    ok := (n = 1 and n2 = 1); info := n || ' note, ' || n2 || ' task linked to the new contact id';
    names := names || 'Admin import: notes and tasks are linked to the new contact'::text; passes := passes || ok; details := details || info;

    select count(*) into n from public.activities
    where contact_id = imported_id and type = 'call_logged' and created_at = '2020-01-04T00:00:00Z'::timestamptz;
    select count(*) into n2 from public.activities where type = 'data_imported' and actor_id = admin_id;
    ok := (n = 1 and n2 = 1); info := n || ' imported activity, ' || n2 || ' data_imported audit entry';
    names := names || 'Admin import: history imported and audit entry written'::text; passes := passes || ok; details := details || info;

    select count(*) into n from public.tasks where title = 'Task of existing contact';
    ok := (n = 0); info := n || ' tasks of the skipped contact imported';
    names := names || 'Admin import: records of skipped (existing) contacts are not duplicated'::text; passes := passes || ok; details := details || info;

    begin
      begin
        perform public.import_crm_backup(jsonb_build_object('contacts', jsonb_build_array(
          jsonb_build_object('firstName', 'Good', 'email', 'good.one@test.invalid'),
          jsonb_build_object('firstName', 'Bad', 'email', 'bad.one@test.invalid', 'stage', 'Not A Stage'))));
        ok := false; info := 'invalid backup accepted';
      exception when check_violation then ok := true; info := 'rejected';
      end;
      select count(*) into n from public.contacts where email in ('good.one@test.invalid', 'bad.one@test.invalid');
      ok := ok and n = 0; info := info || '; ' || n || ' rows left behind';
    end;
    names := names || 'Admin import: an invalid backup writes nothing (all-or-nothing)'::text; passes := passes || ok; details := details || info;

    begin
      perform public.import_crm_backup('[1, 2, 3]'::jsonb);
      ok := false; info := 'non-object payload accepted';
    exception when invalid_parameter_value then ok := true; info := sqlerrm;
    end;
    names := names || 'Admin import: malformed payload rejected'::text; passes := passes || ok; details := details || info;

    -- (a) a missing lastContactedAt stays NULL (LEAST() ignores NULLs)
    begin
      perform public.import_crm_backup(jsonb_build_object('contacts', jsonb_build_array(
        jsonb_build_object('id', 'nl-1', 'firstName', 'Never', 'lastName', 'Contacted', 'email', 'never.contacted.' || sfx || '@test.invalid'),
        jsonb_build_object('id', 'nl-2', 'firstName', 'Null', 'lastName', 'Contacted', 'email', 'null.contacted.' || sfx || '@test.invalid',
                           'lastContactedAt', null))));
      select count(*) into n from public.contacts
      where email in ('never.contacted.' || sfx || '@test.invalid', 'null.contacted.' || sfx || '@test.invalid')
        and last_contacted_at is null;
      ok := (n = 2); info := n || ' of 2 contacts kept last_contacted_at = NULL';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Admin import: a missing lastContactedAt stays empty (not set to the import time)'::text; passes := passes || ok; details := details || info;

    -- (b) a task referencing a contact that is not in the backup aborts the import
    begin
      begin
        perform public.import_crm_backup(jsonb_build_object(
          'contacts', jsonb_build_array(jsonb_build_object('id', 'ok-1', 'firstName', 'Orphan', 'email', 'orphan.task.' || sfx || '@test.invalid')),
          'tasks',    jsonb_build_array(jsonb_build_object('title', 'Ghost task', 'dueDate', '2026-01-01', 'contactId', 'ghost-id'))));
        ok := false; info := 'import accepted an unknown contactId';
      exception when invalid_parameter_value then
        ok := sqlerrm = 'A task or activity refers to a contact that is not in the backup'; info := sqlerrm;
      end;
      select count(*) into n from public.contacts where email = 'orphan.task.' || sfx || '@test.invalid';
      select count(*) into n2 from public.tasks where title = 'Ghost task';
      ok := ok and n = 0 and n2 = 0; info := info || '; ' || n || ' contacts and ' || n2 || ' tasks written';
    end;
    names := names || 'Admin import: a task with an unknown contactId aborts and writes nothing'::text; passes := passes || ok; details := details || info;

    -- (c) an activity referencing a contact that is not in the backup aborts the import
    begin
      begin
        perform public.import_crm_backup(jsonb_build_object(
          'contacts',   jsonb_build_array(jsonb_build_object('id', 'ok-2', 'firstName', 'Orphan', 'email', 'orphan.activity.' || sfx || '@test.invalid')),
          'activities', jsonb_build_array(jsonb_build_object('type', 'call_logged', 'description', 'Ghost call', 'contactId', 'ghost-id'))));
        ok := false; info := 'import accepted an unknown contactId';
      exception when invalid_parameter_value then
        ok := sqlerrm = 'A task or activity refers to a contact that is not in the backup'; info := sqlerrm;
      end;
      select count(*) into n from public.contacts where email = 'orphan.activity.' || sfx || '@test.invalid';
      select count(*) into n2 from public.activities where description = 'Ghost call';
      ok := ok and n = 0 and n2 = 0; info := info || '; ' || n || ' contacts and ' || n2 || ' activities written';
    end;
    names := names || 'Admin import: an activity with an unknown contactId aborts and writes nothing'::text; passes := passes || ok; details := details || info;

    -- (d) duplicate contact ids in one backup are rejected
    begin
      begin
        perform public.import_crm_backup(jsonb_build_object('contacts', jsonb_build_array(
          jsonb_build_object('id', 'dup-1', 'firstName', 'First',  'email', 'dup.first.'  || sfx || '@test.invalid'),
          jsonb_build_object('id', 'dup-1', 'firstName', 'Second', 'email', 'dup.second.' || sfx || '@test.invalid'))));
        ok := false; info := 'duplicate contact ids accepted';
      exception when invalid_parameter_value then
        ok := sqlerrm = 'The backup contains duplicate contact ids'; info := sqlerrm;
      end;
      select count(*) into n from public.contacts where email like 'dup.%.' || sfx || '@test.invalid';
      ok := ok and n = 0; info := info || '; ' || n || ' contacts written';
    end;
    names := names || 'Admin import: duplicate contact ids are rejected and nothing is written'::text; passes := passes || ok; details := details || info;

    -- (e) ownerId may only point at an ACTIVE profile (signup_id is inactive)
    begin
      perform public.import_crm_backup(jsonb_build_object('contacts', jsonb_build_array(
        jsonb_build_object('id', 'own-1', 'firstName', 'Owned', 'lastName', 'Inactive', 'email', 'owned.inactive.' || sfx || '@test.invalid',
                           'ownerId', signup_id::text),
        jsonb_build_object('id', 'own-2', 'firstName', 'Owned', 'lastName', 'Active', 'email', 'owned.active.' || sfx || '@test.invalid',
                           'ownerId', staff_id::text))));
      select count(*) into n from public.contacts where email = 'owned.inactive.' || sfx || '@test.invalid' and owner_id is null;
      select count(*) into n2 from public.contacts where email = 'owned.active.' || sfx || '@test.invalid' and owner_id = staff_id;
      ok := (n = 1 and n2 = 1);
      info := case when n = 1 then 'inactive owner not assigned' else 'INACTIVE OWNER ASSIGNED' end ||
              '; ' || case when n2 = 1 then 'active owner assigned' else 'active owner missing' end;
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Admin import: ownerId of an inactive account is not assigned (active is)'::text; passes := passes || ok; details := details || info;

    -- (f) admin audit entries cannot be imported (the audit log cannot be forged)
    begin
      select count(*) into n2 from public.activities where type = 'data_cleared';
      begin
        perform public.import_crm_backup(jsonb_build_object(
          'contacts',   jsonb_build_array(jsonb_build_object('id', 'aud-1', 'firstName', 'Audit', 'email', 'audit.forge.' || sfx || '@test.invalid')),
          'activities', jsonb_build_array(jsonb_build_object('type', 'data_cleared', 'description', 'Forged: all data cleared', 'timestamp', '2020-01-01T00:00:00Z'))));
        ok := false; info := 'audit entry imported';
      exception when invalid_parameter_value then
        ok := sqlerrm = 'Backups cannot contain admin audit entries'; info := sqlerrm;
      end;
      select count(*) into n from public.contacts where email = 'audit.forge.' || sfx || '@test.invalid';
      ok := ok and n = 0 and n2 = (select count(*) from public.activities where type = 'data_cleared');
      info := info || '; ' || n || ' contacts written, audit log unchanged';
    end;
    names := names || 'Admin import: admin audit entries (e.g. data_cleared) are rejected and nothing is written'::text; passes := passes || ok; details := details || info;

    begin
      delete from public.contact_notes where id = n_admin;
      get diagnostics n = row_count;
      ok := (n = 1); info := n || ' row deleted';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Admin: can delete notes'::text; passes := passes || ok; details := details || info;

    begin
      delete from public.tasks where id = t1;
      get diagnostics n = row_count;
      ok := (n = 1); info := n || ' row deleted';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Admin: can delete tasks'::text; passes := passes || ok; details := details || info;

    begin
      delete from public.contacts where id in (c1, c_new);
      get diagnostics n = row_count;
      ok := (n = 2); info := n || ' rows deleted';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Admin: can (bulk) delete contacts'::text; passes := passes || ok; details := details || info;

    begin
      update public.profiles set email = 'changed@test.invalid' where id = staff_id;
      ok := false; info := 'email was writable';
    exception when insufficient_privilege then ok := true; info := 'permission denied on email';
    end;
    names := names || 'Admin: cannot overwrite auth email via profiles'::text; passes := passes || ok; details := details || info;

    -- ======================= DEMO CLEANUP PROTECTS REAL RECORDS =======================
    -- Fixtures are created as the owner with activity logging off, so each
    -- scenario contains exactly one kind of linked real record.
    reset role;
    perform set_config('app.skip_activity_log', 'on', true);
    insert into public.contacts (first_name, last_name, email, is_demo)
    values ('Demo', 'Fixture', 'demo.fixture.' || sfx || '@test.invalid', true) returning id into demo_cid;
    insert into public.contacts (first_name, last_name, email)
    values ('Real', 'Bystander', 'real.bystander.' || sfx || '@test.invalid') returning id into real_cid;
    insert into public.contact_notes (contact_id, content, author_id) values (real_cid, 'Real note on a real contact', staff_id);
    perform set_config('app.skip_activity_log', 'off', true);

    -- (1) real NOTE on a demo contact
    perform set_config('app.skip_activity_log', 'on', true);
    insert into public.contact_notes (contact_id, content, author_id)
    values (demo_cid, 'Real staff note written on a demo contact', staff_id) returning id into link_id;
    perform set_config('app.skip_activity_log', 'off', true);
    v_before := pg_temp.real_rows_fingerprint();
    perform pg_temp.act_as(admin_id, 'authenticated');
    begin
      perform public.remove_demo_data();
      ok := false; info := 'demo data was removed despite a linked real note';
    exception
      when raise_exception then
        ok := sqlerrm like 'Demo data was not removed%(1 notes, 0 tasks, 0 activities)'; info := sqlerrm;
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    reset role;
    v_after := pg_temp.real_rows_fingerprint();
    select count(*) into n from public.contact_notes where id = link_id;
    select count(*) into n2 from public.contacts where id = demo_cid;
    ok := ok and v_after = v_before and n = 1 and n2 = 1;
    info := info || case when v_after = v_before and n = 1 then '; real rows unchanged' else '; REAL ROWS CHANGED' end;
    names := names || 'Demo cleanup: a real NOTE on a demo contact blocks removal and is kept unchanged'::text; passes := passes || ok; details := details || info;
    delete from public.contact_notes where id = link_id;

    -- (2) real TASK linked to a demo contact
    perform set_config('app.skip_activity_log', 'on', true);
    insert into public.tasks (title, type, priority, due_date, contact_id)
    values ('Real task on a demo contact', 'Call', 'Low', current_date, demo_cid) returning id into link_id;
    perform set_config('app.skip_activity_log', 'off', true);
    v_before := pg_temp.real_rows_fingerprint();
    perform pg_temp.act_as(admin_id, 'authenticated');
    begin
      perform public.remove_demo_data();
      ok := false; info := 'demo data was removed despite a linked real task';
    exception
      when raise_exception then
        ok := sqlerrm like 'Demo data was not removed%(0 notes, 1 tasks, 0 activities)'; info := sqlerrm;
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    reset role;
    v_after := pg_temp.real_rows_fingerprint();
    select count(*) into n from public.tasks where id = link_id and contact_id = demo_cid;
    ok := ok and v_after = v_before and n = 1;
    info := info || case when v_after = v_before and n = 1 then '; task kept and still linked' else '; REAL TASK CHANGED' end;
    names := names || 'Demo cleanup: a real TASK linked to a demo contact blocks removal and is not unlinked'::text; passes := passes || ok; details := details || info;
    -- fixture cleanup: logging off, otherwise the task_deleted trigger would itself
    -- create a real activity linked to the demo contact
    perform set_config('app.skip_activity_log', 'on', true);
    delete from public.tasks where id = link_id;
    perform set_config('app.skip_activity_log', 'off', true);

    -- (3) real ACTIVITY linked to a demo contact
    insert into public.activities (type, description, contact_id, actor_id)
    values ('call_logged', 'Real call logged against a demo contact', demo_cid, staff_id) returning id into link_id;
    v_before := pg_temp.real_rows_fingerprint();
    perform pg_temp.act_as(admin_id, 'authenticated');
    begin
      perform public.remove_demo_data();
      ok := false; info := 'demo data was removed despite a linked real activity';
    exception
      when raise_exception then
        ok := sqlerrm like 'Demo data was not removed%(0 notes, 0 tasks, 1 activities)'; info := sqlerrm;
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    reset role;
    v_after := pg_temp.real_rows_fingerprint();
    select count(*) into n from public.activities where id = link_id and contact_id = demo_cid;
    ok := ok and v_after = v_before and n = 1;
    info := info || case when v_after = v_before and n = 1 then '; activity kept and still linked' else '; REAL ACTIVITY CHANGED' end;
    names := names || 'Demo cleanup: a real ACTIVITY linked to a demo contact blocks removal and is not unlinked'::text; passes := passes || ok; details := details || info;

    -- (4) reset_demo_data goes through the same check (it deletes before reseeding)
    select count(*) into n2 from public.contacts where is_demo;
    v_before := pg_temp.real_rows_fingerprint();
    perform pg_temp.act_as(admin_id, 'authenticated');
    begin
      perform public.reset_demo_data();
      ok := false; info := 'demo data was reset despite a linked real activity';
    exception
      when raise_exception then ok := sqlerrm like 'Demo data was not removed%'; info := sqlerrm;
      when undefined_function then ok := true; info := 'function removed at handover';
    end;
    reset role;
    v_after := pg_temp.real_rows_fingerprint();
    select count(*) into n from public.contacts where is_demo;
    ok := ok and v_after = v_before and n = n2;
    info := info || case when v_after = v_before and n = n2 then '; real and demo rows unchanged' else '; ROWS CHANGED' end;
    names := names || 'Demo reset: blocked by the same check, nothing deleted'::text; passes := passes || ok; details := details || info;
    delete from public.activities where id = link_id;

    -- (5) with no links left, removal works and touches ONLY demo rows
    select count(*) into n2 from public.contacts c
    where c.is_demo and (
      exists (select 1 from public.contact_notes x where x.contact_id = c.id and not x.is_demo)
      or exists (select 1 from public.tasks x where x.contact_id = c.id and not x.is_demo)
      or exists (select 1 from public.activities x where x.contact_id = c.id and not x.is_demo));
    if n2 > 0 then
      ok := true;
      info := 'SKIPPED: this database already has real records linked to ' || n2 || ' demo contact(s); see setup/review_demo_links.sql';
    else
      v_before := pg_temp.real_rows_fingerprint();
      perform pg_temp.act_as(admin_id, 'authenticated');
      begin
        perform public.remove_demo_data();
        ok := true; info := 'removed';
      exception
        when undefined_function then ok := true; info := 'function removed at handover';
        when others then ok := false; info := sqlerrm;
      end;
      reset role;
      -- the only allowed change to real rows is the one new audit entry
      delete from public.activities where type = 'demo_data_removed' and actor_id = admin_id and not is_demo;
      v_after := pg_temp.real_rows_fingerprint();
      select count(*) into n from public.contacts where is_demo;
      select count(*) into n2 from public.contacts where id = real_cid;
      -- after handover the function no longer exists, so the test fixture remains
      ok := ok and v_after = v_before and n2 = 1 and (n = 0 or info = 'function removed at handover');
      info := info || '; ' || n || ' demo contacts left; real rows ' ||
              case when v_after = v_before then 'unchanged' else 'CHANGED' end;
    end if;
    names := names || 'Demo cleanup: removes only demo rows when no real records are linked'::text; passes := passes || ok; details := details || info;

    perform pg_temp.act_as(admin_id, 'authenticated');

    begin
      perform public.reset_demo_data();
      select count(*) into n from public.contacts where is_demo;
      ok := (n = 24); info := n || ' demo contacts';
      select count(*) into n from public.activities
      where type = 'demo_data_reset' and actor_id = admin_id and not is_demo;
      ok := ok and (n = 1); info := info || '; ' || n || ' audit entry';
    exception when undefined_function then ok := true; info := 'n/a: demo tools removed at handover';
      when raise_exception then
        ok := sqlerrm like 'Demo data was not removed%'; info := 'SKIPPED (real records linked to demo contacts in this database): ' || sqlerrm;
      when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Admin: can reset demo data (audit logged)'::text; passes := passes || ok; details := details || info;

    begin
      perform public.remove_demo_data();
      select count(*) into n from public.contacts where is_demo;
      ok := (n = 0); info := n || ' demo contacts left';
      select count(*) into n from public.activities
      where type = 'demo_data_removed' and actor_id = admin_id and not is_demo;
      ok := ok and (n = 1); info := info || '; ' || n || ' audit entry';
    exception when undefined_function then ok := true; info := 'n/a: demo tools removed at handover';
      when raise_exception then
        ok := sqlerrm like 'Demo data was not removed%'; info := 'SKIPPED (real records linked to demo contacts in this database): ' || sqlerrm;
      when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Admin: can remove demo data (audit logged)'::text; passes := passes || ok; details := details || info;

    begin
      perform public.clear_all_crm_data('delete everything');
      ok := false; info := 'cleared without the correct phrase';
    exception when invalid_parameter_value then ok := true; info := sqlerrm;
    end;
    names := names || 'Admin: clear_all_crm_data rejects a wrong confirmation phrase'::text; passes := passes || ok; details := details || info;

    begin
      perform public.clear_all_crm_data(null);
      ok := false; info := 'cleared without any phrase';
    exception when invalid_parameter_value then ok := true; info := sqlerrm;
    end;
    names := names || 'Admin: clear_all_crm_data rejects a missing confirmation phrase'::text; passes := passes || ok; details := details || info;

    begin
      perform public.clear_all_crm_data('DELETE ALL CRM DATA');
      select count(*) into n from public.contacts;
      ok := (n = 0); info := n || ' contacts left';
      select count(*) into n from public.activities where type = 'data_cleared' and actor_id = admin_id;
      ok := ok and (n = 1); info := info || '; ' || n || ' data_cleared audit entry';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Admin: can clear all data with phrase (audit logged)'::text; passes := passes || ok; details := details || info;

    -- Last-admin protection: temporarily make the test admin the only admin.
    reset role;
    update public.profiles set role = 'staff' where role = 'admin' and id <> admin_id;
    perform pg_temp.act_as(admin_id, 'authenticated');

    begin
      update public.profiles set role = 'staff' where id = admin_id;
      ok := false; info := 'last admin was demoted';
    exception when insufficient_privilege then ok := true; info := sqlerrm;
    end;
    names := names || 'Admin: last active admin cannot be demoted'::text; passes := passes || ok; details := details || info;

    begin
      update public.profiles set is_active = false where id = admin_id;
      ok := false; info := 'last admin was deactivated';
    exception when insufficient_privilege then ok := true; info := sqlerrm;
    end;
    names := names || 'Admin: last active admin cannot be deactivated'::text; passes := passes || ok; details := details || info;

    reset role;

    -- Deleting accounts (done by the dashboard / service role, i.e. not via RLS)
    begin
      delete from auth.users where id = admin_id;
      ok := false; info := 'last admin account was deleted';
    exception when insufficient_privilege then ok := true; info := sqlerrm;
    end;
    names := names || 'Accounts: deleting the last active admin''s account is blocked'::text; passes := passes || ok; details := details || info;

    begin
      delete from auth.users where id = inactive_id;
      select count(*) into n from public.profiles where id = inactive_id;
      ok := (n = 0); info := 'staff account and profile deleted';
    exception when others then ok := false; info := sqlerrm;
    end;
    names := names || 'Accounts: deleting a staff account still works'::text; passes := passes || ok; details := details || info;

    -- ======================= FUTURE OBJECTS START LOCKED =======================
    create table public.zz_rls_future_check (id int);
    create function public.zz_rls_future_fn() returns int language sql as 'select 1';

    perform pg_temp.act_as(null, 'anon');
    begin
      perform 1 from public.zz_rls_future_check;
      ok := false; info := 'anon could read a new table';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Future: new tables are not readable by anon'::text; passes := passes || ok; details := details || info;

    begin
      perform public.zz_rls_future_fn();
      ok := false; info := 'anon could execute a new function';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Future: new functions are not executable by anon'::text; passes := passes || ok; details := details || info;
    reset role;

    perform pg_temp.act_as(staff_id, 'authenticated');
    begin
      perform 1 from public.zz_rls_future_check;
      ok := false; info := 'signed-in user could read a new table';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Future: new tables are not readable by signed-in users'::text; passes := passes || ok; details := details || info;

    begin
      perform public.zz_rls_future_fn();
      ok := false; info := 'signed-in user could execute a new function';
    exception when insufficient_privilege then ok := true; info := 'permission denied';
    end;
    names := names || 'Future: new functions are not executable by signed-in users'::text; passes := passes || ok; details := details || info;
    reset role;

    -- Force a rollback of every change made above.
    raise exception using errcode = 'P0001', message = 'rls_tests_rollback';
  exception
    when others then
      if sqlerrm <> 'rls_tests_rollback' then
        names := names || 'UNEXPECTED ERROR (suite aborted)'::text;
        passes := passes || false;
        details := details || (sqlstate || ': ' || sqlerrm);
      end if;
  end;

  return query
    select i::int, names[i], passes[i], details[i]
    from generate_subscripts(names, 1) as i
    union all
    select 999, 'SUMMARY',
           coalesce(bool_and(p), false),
           format('%s passed, %s failed, %s total',
                  count(*) filter (where p), count(*) filter (where not p), count(*))
    from unnest(passes) as p
    order by 1;
end;
$$;

select * from pg_temp.run_rls_tests();
