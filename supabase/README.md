# Supabase setup: CRM Portal (→ DentalFlow)

All database changes are plain SQL files, run by hand in the **Supabase SQL Editor**.
Run them **in order**. Every migration is safe to re-run.

```
supabase/
├── migrations/                       ← run once per environment, in order
│   ├── 0001_profiles_and_roles.sql         profiles, roles, is_admin(), guard trigger
│   ├── 0002_crm_tables.sql                 contacts, contact_notes, tasks, activities
│   ├── 0003_activity_logging.sql           DB-written activity timeline, log_interaction()
│   ├── 0004_rls_and_grants.sql             Row Level Security + column privileges
│   ├── 0005_demo_data_and_admin_tools.sql  demo dataset + admin-only RPCs
│   └── 0006_app_data_layer.sql             unique contact email + admin-only backup import
├── setup/
│   ├── 01_create_first_admin.sql     promote the first admin (edit the email)
│   ├── 02_load_demo_data.sql         load FICTIONAL demo data (is_demo = true)
│   ├── remove_demo_data.sql          delete demo data (keeps demo tools for re-testing)
│   ├── review_demo_links.sql         READ-ONLY: real records linked to demo contacts (block cleanup)
│   └── handover_finalize.sql         go-live: delete demo data AND drop all demo tools
└── tests/
    └── rls_security_tests.sql        103 permission checks; changes nothing
```

---

## Step 1: Create the Supabase project

1. Go to <https://supabase.com/dashboard>, then **New project**.
2. Pick a region close to the clinic and set a strong database password. Store it in a
   password manager; the app never needs it.

## Step 2: Lock down sign-ups (before anything else)

**Authentication → Sign In / Providers**

- **Email** provider: enabled.
- **Allow new users to sign up**: **OFF**. Accounts are created only by an admin.
- **Confirm email**: ON.

**Authentication → Policies / Password security** (names vary slightly by dashboard version)

- Minimum password length: **12** or more.
- Enable **leaked password protection** if your plan offers it.

## Step 3: Run the migrations

Open **SQL Editor → New query**. For each file below, in this order: open the file in
this repo, copy **all** of it, paste it into the editor, then click **Run**. Wait for
"Success. No rows returned" before moving to the next one.

1. `migrations/0001_profiles_and_roles.sql`
2. `migrations/0002_crm_tables.sql`
3. `migrations/0003_activity_logging.sql`
4. `migrations/0004_rls_and_grants.sql`
5. `migrations/0005_demo_data_and_admin_tools.sql`
6. `migrations/0006_app_data_layer.sql`

> If 0006 fails with *could not create unique index*, two contacts share an email
> address. Fix or merge them in the Table Editor, then run 0006 again.

> If the editor shows a "destructive operation" or "RLS" warning prompt, that is expected
> for `drop policy if exists` / `revoke` statements. Confirm and run.

**Check:** go to **Table Editor**. You should see `profiles`, `contacts`, `contact_notes`,
`tasks` and `activities`, each with a **RLS enabled** badge.

## Step 4: Create the first Admin

1. **Authentication → Users → Add user → Create new user**.
   - Enter the admin's email and a strong password, and tick **Auto Confirm User**.
   - The password is hashed by Supabase. It is never stored in this project.
2. Open `setup/01_create_first_admin.sql`, replace `admin@your-clinic.example` with that
   email, then paste it into the SQL Editor and run it.
3. **Check:** the result grid shows exactly one row with `role = admin` and
   `is_active = true`.

> **Accounts start inactive.** Any account created outside the app's invite flow (in the
> dashboard, or by public sign-up if it were ever switched on) gets an **inactive** Staff
> profile that can see nothing. The setup script activates the first Admin. After that,
> staff invited from the app are activated by the server, and an Admin can activate any
> other account.

## Step 5: Load demo data (testing only)

Run `setup/02_load_demo_data.sql`.
**Check:** the result shows `24 / 24 / 13 / 12` (contacts / notes / tasks / activities).

All demo rows have `is_demo = true`. Names use `*-demo.com` domains and `555` phone numbers.
There is **no patient or medical data**.

## Step 6: Run the security tests

Paste `tests/rls_security_tests.sql` into the SQL Editor and run it.

- It creates temporary test users, impersonates them, tries allowed and forbidden actions,
  then **rolls everything back**.
- **Every row must show `passed = true`**, and the final `SUMMARY` row should read
  `103 passed, 0 failed, 103 total`.
- Re-run it after **any** change to policies, grants or functions.
- It also checks that any table or function added later starts **locked** (no access
  for signed-out visitors or users until explicitly granted).
- After handover the demo tools are gone; those checks then report
  "function removed at handover", which counts as a pass.

## Step 7: Connect the app (environment variables)

1. **Project Settings → API** (or **API Keys**).
2. In the repo root, copy `.env.example` to **`.env.local`** (this file is git-ignored).
3. Fill in:

| Variable | Where | Secret? |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL | no |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | publishable key (or legacy `anon` key as `NEXT_PUBLIC_SUPABASE_ANON_KEY`) | no (protected by RLS) |
| `NEXT_PUBLIC_SITE_URL` | `http://localhost:3000` locally | no |
| `SUPABASE_SERVICE_ROLE_KEY` | `service_role` / secret key | **YES: server only** |

**Never** paste the service role key into chat, commits, screenshots, or any variable that
starts with `NEXT_PUBLIC_`. If it ever leaks, rotate it under **Project Settings → API**.

## Step 8: Email invitations (needed before inviting staff)

Staff are added by **email invitation**: the admin enters an email, Supabase sends an
invite link, and the staff member chooses their own password. The app never sees or
stores plain-text passwords.

### 8a. Custom SMTP (required for real use)

Supabase's built-in email service is for testing only. It **only delivers to members of
your Supabase organisation** and is limited to a handful of emails per hour. To invite real
clinic staff you need your own SMTP provider:

1. Create an account with a transactional email provider, such as Resend, Postmark,
   Amazon SES, Brevo or SendGrid.
2. Verify the clinic's sending domain with them (SPF/DKIM DNS records).
3. In Supabase: **Authentication → Emails → SMTP Settings → Enable custom SMTP**, and enter
   the host, port, username, password, sender email (e.g. `no-reply@your-clinic.example`)
   and sender name.
   *The SMTP password is entered in the Supabase dashboard only. It does not go into this
   repo or `.env.local`.*
4. **Authentication → Rate Limits**: raise the email limit to something reasonable
   (e.g. 30/hour).

### 8b. Redirect URLs

**Authentication → URL Configuration**

- **Site URL**: the production app URL (use `http://localhost:3000` while developing).
- **Redirect URLs**: add `http://localhost:3000/**` and later `https://<production-domain>/**`.

### 8c. Email templates

**Authentication → Emails → Templates.** These links send the user to the app's
`/auth/confirm` route, which verifies the token **on the server** and then asks them to
set a password.

- **Invite user**: set the link to:
  ```
  {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite&next=/auth/set-password
  ```
- **Reset password**: set the link to:
  ```
  {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/auth/set-password
  ```

## Before handing over to the clinic

1. Run `setup/handover_finalize.sql`. If it stops with *Demo data was not removed: real records are
   linked to demo contacts*, run `setup/review_demo_links.sql`, deal with each listed record, then retry.
    It deletes all demo data **and** drops every demo
   function, so fictional data can never be reloaded into the live CRM. Both counts in
   the result must be `0`.
2. Re-run `tests/rls_security_tests.sql`; the SUMMARY must still show 0 failed.
3. Delete any test accounts under **Authentication → Users**.
4. Rotate the service role key if it was ever shared outside the deployment environment.

## Permission model (summary)

| Action | Anonymous | Deactivated | Staff | Admin |
|---|:-:|:-:|:-:|:-:|
| View contacts, tasks, notes, activity | ✗ | ✗ | ✓ | ✓ |
| Create / edit contacts and tasks | ✗ | ✗ | ✓ | ✓ |
| Add notes, log calls/emails/meetings | ✗ | ✗ | ✓ | ✓ |
| Delete own note | ✗ | ✗ | ✓ | ✓ |
| Delete contacts / tasks (single or bulk) | ✗ | ✗ | ✗ | ✓ |
| Change roles, (de)activate accounts, invite staff | ✗ | ✗ | ✗ | ✓ |
| Reset / remove demo data (removed entirely at handover) | ✗ | ✗ | ✗ | ✓ |
| Clear ALL data (requires typing `DELETE ALL CRM DATA`) | ✗ | ✗ | ✗ | ✓ |

Each Admin maintenance action writes an audit entry recording who ran it and when.
New accounts are inactive until invited by the server or activated by an Admin.

These rules are enforced **in the database** (RLS, column grants, triggers). The app's
server code checks them again, and the UI only hides buttons for convenience.
