# Dummy CRM Portal

A demo CRM for learning and demonstrating CRM functionality (being converted into **DentalFlow**, a single-clinic CRM). Built with Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4 and Supabase.

All data is fictional. No patient or medical information.

> **Data:** all CRM records (contacts, notes, tasks, activity) live in **Supabase Postgres**
> and are shared by the clinic's active staff. Nothing is stored in the browser.
> Data from the old localStorage version can be imported once by an admin from **Settings**.

## Setup

1. Set up the Supabase project and database: follow [`supabase/README.md`](supabase/README.md)
   (migrations, first admin, demo data, security tests).
2. Copy `.env.example` to `.env.local` and fill in the values (never commit it).
3. Run:

```bash
npm install
npm run dev        # http://localhost:3000  → redirects to /login
npm run typecheck
npm test           # unit tests (never contact Supabase)
npm run build && npm start   # production
```

## Authentication and roles

- **Sign in** at `/login` with an account created by a clinic admin (public sign-up is disabled).
- **Accounts must be active.** New accounts start inactive and see `/auth/inactive` until an admin activates them.
- **Roles:** *Admin* can do everything. *Staff* can view and edit contacts and tasks, add notes and delete their own notes, but cannot delete contacts or tasks, manage staff, or reset/clear/import data.
- **Enforcement layers:**
  1. `src/middleware.ts` refreshes the session and sends signed-out visitors to `/login`.
  2. `src/app/(crm)/layout.tsx` verifies the user with Supabase Auth and requires an active profile before rendering any CRM page.
  3. Every read and write goes through a server action in `src/lib/crm/actions.ts`, which calls `authorize()` (`src/lib/auth/session.ts`), validates the input with zod and queries Supabase **as the signed-in user**.
  4. The database enforces the same rules with RLS (`supabase/migrations`).

  Hidden buttons in the UI are a convenience only, never the security boundary.
- **Password reset / invitations** use `/auth/forgot-password`, `/auth/confirm` and `/auth/set-password` (requires SMTP; see `supabase/README.md` step 8).

## Features

- **Dashboard**: total contacts, new leads, active clients, open tasks, stage breakdown, upcoming follow-ups, recent activities
- **Contacts**: search, filter (stage / owner / source / new leads), sort, pagination, bulk stage change and delete (admin), CSV export
- **Contact details**: info, clickable lifecycle stage, notes, tasks, activity timeline, and buttons to log emails, calls and meetings
- **Pipeline**: kanban grouped by lifecycle stage. Move a contact by dragging its card or with the dropdown on the card
- **Tasks**: open / overdue / today / upcoming / completed views, plus create, edit, complete and delete (admin)
- **Settings**: export a JSON backup; admins can also import a backup (or data left in a browser by the old version), reset or remove the fictional demo data, and clear all data (requires typing a confirmation phrase)

Lifecycle stages: Subscriber → Engaged → Hot → In Conversation → Client, plus Dormant and Do Not Contact.

## Structure

```
src/middleware.ts        session refresh + signed-out redirect (first gate)
src/app/(crm)/           protected CRM pages + layout that requires an active user
src/app/login/           sign-in page
src/app/auth/            server actions, email-link confirm, set/forgot password, inactive account
src/components/          AppShell (sidebar/header/toasts), forms, shared UI, auth UI
src/lib/auth/            session/authorization (server), permissions, redirects, validation
src/lib/supabase/        Supabase clients (browser, server, middleware, admin = server-only)
src/lib/crm/             server actions, queries, validation, row mappers, backup format
src/lib/store.tsx        client CRM state; every change goes through src/lib/crm/actions.ts
supabase/                SQL migrations, setup scripts, RLS security tests
```
