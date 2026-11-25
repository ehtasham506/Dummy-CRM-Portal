import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { Activity, Contact, StaffMember, Task } from "@/lib/types";
import {
  ACTIVITY_COLUMNS,
  activityFromRow,
  CONTACT_COLUMNS,
  contactFromRow,
  groupNotes,
  NOTE_COLUMNS,
  STAFF_COLUMNS,
  staffFromRow,
  TASK_COLUMNS,
  taskFromRow,
  type ActivityRow,
  type ContactRow,
  type NoteRow,
  type StaffRow,
  type TaskRow,
} from "./mappers";

/**
 * Read-side queries. They always run with the SIGNED-IN USER's Supabase
 * client, so Row Level Security decides what comes back (an inactive user
 * gets nothing). Never call these with the service-role client.
 */

export type DB = SupabaseClient<Database>;

export interface CRMSnapshot {
  contacts: Contact[];
  tasks: Task[];
  activities: Activity[];
  staff: StaffMember[];
}

/** The activity feed shows the most recent entries (same limit as before). */
export const ACTIVITY_LIMIT = 200;

/** Supabase caps a single response (1,000 rows by default), so read in pages. */
const PAGE = 1000;
const MAX_PAGES = 100;

async function readAll<Row>(
  page: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: { code?: string; message: string } | null }>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const from = i * PAGE;
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
  throw new Error("Too many rows to load");
}

export async function fetchRecentActivities(db: DB): Promise<Activity[]> {
  const { data, error } = await db
    .from("activities")
    .select(ACTIVITY_COLUMNS)
    .order("created_at", { ascending: false })
    .order("id")
    .limit(ACTIVITY_LIMIT);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return (data as ActivityRow[]).map(activityFromRow);
}

export async function fetchStaff(db: DB): Promise<StaffMember[]> {
  const { data, error } = await db.from("profiles").select(STAFF_COLUMNS).order("full_name");
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return (data as StaffRow[]).map(staffFromRow);
}

export async function fetchContact(db: DB, id: string): Promise<Contact | null> {
  const [{ data: row, error }, { data: notes, error: notesError }] = await Promise.all([
    db.from("contacts").select(CONTACT_COLUMNS).eq("id", id).maybeSingle(),
    db.from("contact_notes").select(NOTE_COLUMNS).eq("contact_id", id),
  ]);
  if (error || notesError) {
    const e = error ?? notesError!;
    throw Object.assign(new Error(e.message), { code: e.code });
  }
  if (!row) return null;
  return contactFromRow(row as ContactRow, groupNotes((notes ?? []) as NoteRow[]).get(id) ?? []);
}

export async function fetchCRMSnapshot(db: DB): Promise<CRMSnapshot> {
  const [contactRows, noteRows, taskRows, activities, staff] = await Promise.all([
    readAll<ContactRow>((from, to) =>
      db.from("contacts").select(CONTACT_COLUMNS).order("created_at", { ascending: false }).order("id").range(from, to),
    ),
    readAll<NoteRow>((from, to) =>
      db.from("contact_notes").select(NOTE_COLUMNS).order("created_at", { ascending: false }).order("id").range(from, to),
    ),
    readAll<TaskRow>((from, to) =>
      db.from("tasks").select(TASK_COLUMNS).order("created_at", { ascending: false }).order("id").range(from, to),
    ),
    fetchRecentActivities(db),
    fetchStaff(db),
  ]);

  const notesByContact = groupNotes(noteRows);
  return {
    contacts: contactRows.map((row) => contactFromRow(row, notesByContact.get(row.id) ?? [])),
    tasks: taskRows.map(taskFromRow),
    activities,
    staff,
  };
}
