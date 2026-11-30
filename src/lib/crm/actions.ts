"use server";

/**
 * CRM server actions: the ONLY way the browser reads or changes CRM data.
 *
 * Every action follows the same steps:
 *   1. authorize()   signed in + ACTIVE profile (+ role permission if needed),
 *                    checked on the server; hidden buttons are not trusted.
 *   2. zod parse     arguments arrive from the network and are untrusted.
 *   3. Supabase as the signed-in user, so Row Level Security enforces the same
 *                    rules again in the database. The service-role key is never
 *                    used here.
 *   4. Map errors    to safe messages; raw database errors are only logged.
 *
 * Ownership/audit columns (created_by, author_id, actor_id, is_demo,
 * completed_at) are never sent from here; the database fills them in.
 */

import { authorize, type CurrentUser } from "@/lib/auth/session";
import type { Permission } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import type { Activity, Contact, Note, Task } from "@/lib/types";
import { dbErrorMessage, fail, GENERIC_ERROR, PERMISSION_ERROR, type ActionResult, type ImportCounts } from "./errors";
import {
  CONTACT_COLUMNS,
  contactFromRow,
  contactToColumns,
  NOTE_COLUMNS,
  noteFromRow,
  TASK_COLUMNS,
  taskFromRow,
  taskToColumns,
  type ContactRow,
  type NoteRow,
  type TaskRow,
} from "./mappers";
import { CLEAR_ALL_PHRASE } from "./constants";
import { fetchCRMSnapshot, fetchRecentActivities, type CRMSnapshot, type DB } from "./queries";
import {
  backupSchema,
  contactInputSchema,
  createContactSchema,
  firstIssue,
  idListSchema,
  idSchema,
  interactionSchema,
  noteSchema,
  stageSchema,
  taskInputSchema,
} from "./schemas";

type Run<T> = (db: DB, user: CurrentUser) => Promise<ActionResult<T>>;

/** Steps 1, 3 and 4 shared by every action. */
async function guarded<T>(permission: Permission | undefined, run: Run<T>): Promise<ActionResult<T>> {
  const auth = await authorize(permission);
  if (!auth.ok) return fail(auth.error);
  try {
    const db = await createClient();
    return await run(db, auth.user);
  } catch (error) {
    console.error("[crm] action failed:", error);
    return fail(dbErrorMessage(error as { code?: string; message?: string }) || GENERIC_ERROR);
  }
}

type WithActivities<T> = T & { activities: Activity[] };

/** Attach the refreshed activity feed (rows written by database triggers). */
async function withActivities<T extends object>(db: DB, data: T): Promise<ActionResult<WithActivities<T>>> {
  return { ok: true, data: { ...data, activities: await fetchRecentActivities(db) } };
}

// ===========================================================================
// Read
// ===========================================================================
export async function loadCRMData(): Promise<ActionResult<CRMSnapshot>> {
  return guarded(undefined, async (db) => ({ ok: true, data: await fetchCRMSnapshot(db) }));
}

// ===========================================================================
// Contacts
// ===========================================================================
export async function createContact(input: unknown): Promise<ActionResult<WithActivities<{ contact: Contact }>>> {
  return guarded(undefined, async (db) => {
    const parsed = createContactSchema.safeParse(input);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const { initialNote, ...fields } = parsed.data;

    const { data: row, error } = await db.from("contacts").insert(contactToColumns(fields)).select(CONTACT_COLUMNS).single();
    if (error) return fail(dbErrorMessage(error));

    const notes: Note[] = [];
    let warning: string | undefined;
    if (initialNote) {
      const { data: note, error: noteError } = await db
        .from("contact_notes")
        .insert({ contact_id: row.id, content: initialNote })
        .select(NOTE_COLUMNS)
        .single();
      if (noteError) warning = "The contact was created, but the initial note could not be saved.";
      else notes.push(noteFromRow(note as NoteRow));
    }

    const result = await withActivities(db, { contact: contactFromRow(row as ContactRow, notes) });
    return warning && result.ok ? { ...result, warning } : result;
  });
}

export async function updateContact(
  id: unknown,
  input: unknown,
): Promise<ActionResult<WithActivities<{ contact: Contact }>>> {
  return guarded(undefined, async (db) => {
    const contactId = idSchema.safeParse(id);
    const parsed = contactInputSchema.safeParse(input);
    if (!contactId.success) return fail("Invalid contact");
    if (!parsed.success) return fail(firstIssue(parsed.error));

    const { data: row, error } = await db
      .from("contacts")
      .update(contactToColumns(parsed.data))
      .eq("id", contactId.data)
      .select(CONTACT_COLUMNS)
      .maybeSingle();
    if (error) return fail(dbErrorMessage(error));
    if (!row) return fail("That contact no longer exists, or you don't have access to it.");
    return withActivities(db, { contact: contactFromRow(row as ContactRow) });
  });
}

/** Staff and admins may change stages (single or bulk). */
export async function setContactsStage(
  ids: unknown,
  stage: unknown,
): Promise<ActionResult<WithActivities<{ contacts: Contact[] }>>> {
  return guarded(undefined, async (db) => {
    const parsedIds = idListSchema.safeParse(ids);
    const parsedStage = stageSchema.safeParse(stage);
    if (!parsedIds.success) return fail(firstIssue(parsedIds.error));
    if (!parsedStage.success) return fail("Invalid stage");

    const { data, error } = await db
      .from("contacts")
      .update({ stage: parsedStage.data })
      .in("id", parsedIds.data)
      .select(CONTACT_COLUMNS);
    if (error) return fail(dbErrorMessage(error));
    if (!data || data.length === 0) return fail("Those contacts no longer exist, or you don't have access to them.");
    return withActivities(db, { contacts: (data as ContactRow[]).map((r) => contactFromRow(r)) });
  });
}

/** ADMIN ONLY: single and bulk delete. */
export async function deleteContacts(ids: unknown): Promise<ActionResult<WithActivities<{ deletedIds: string[] }>>> {
  return guarded("contacts.delete", async (db) => {
    const parsed = idListSchema.safeParse(ids);
    if (!parsed.success) return fail(firstIssue(parsed.error));

    const { data, error } = await db.from("contacts").delete().in("id", parsed.data).select("id");
    if (error) return fail(dbErrorMessage(error));
    const deletedIds = (data ?? []).map((r) => r.id);
    // RLS silently skips rows the caller may not delete; never report success for those.
    if (deletedIds.length === 0) return fail(PERMISSION_ERROR);

    const result = await withActivities(db, { deletedIds });
    return deletedIds.length < parsed.data.length && result.ok
      ? { ...result, warning: `${parsed.data.length - deletedIds.length} contact(s) could not be deleted.` }
      : result;
  });
}

// ===========================================================================
// Notes
// ===========================================================================
export async function addNote(contactId: unknown, content: unknown): Promise<ActionResult<WithActivities<{ note: Note }>>> {
  return guarded(undefined, async (db) => {
    const parsed = noteSchema.safeParse({ contactId, content });
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const { data, error } = await db
      .from("contact_notes")
      .insert({ contact_id: parsed.data.contactId, content: parsed.data.content })
      .select(NOTE_COLUMNS)
      .single();
    if (error) return fail(dbErrorMessage(error));
    return withActivities(db, { note: noteFromRow(data as NoteRow) });
  });
}

/** Staff may delete their OWN notes; admins may delete any (enforced by RLS). */
export async function deleteNote(noteId: unknown): Promise<ActionResult<{ noteId: string }>> {
  return guarded(undefined, async (db) => {
    const parsed = idSchema.safeParse(noteId);
    if (!parsed.success) return fail("Invalid note");
    const { data, error } = await db.from("contact_notes").delete().eq("id", parsed.data).select("id");
    if (error) return fail(dbErrorMessage(error));
    if (!data || data.length === 0) return fail("You can only delete notes you wrote.");
    return { ok: true, data: { noteId: parsed.data } };
  });
}

// ===========================================================================
// Interactions
// ===========================================================================
export async function logInteraction(
  contactId: unknown,
  type: unknown,
): Promise<ActionResult<WithActivities<{ lastContactedAt: string | null }>>> {
  return guarded(undefined, async (db) => {
    const id = idSchema.safeParse(contactId);
    const kind = interactionSchema.safeParse(type);
    if (!id.success || !kind.success) return fail("Invalid interaction");

    const { error } = await db.rpc("log_interaction", { p_contact_id: id.data, p_type: kind.data });
    if (error) return fail(dbErrorMessage(error));
    const { data: row, error: readError } = await db
      .from("contacts")
      .select("last_contacted_at")
      .eq("id", id.data)
      .maybeSingle();
    if (readError) return fail(dbErrorMessage(readError));
    return withActivities(db, { lastContactedAt: row?.last_contacted_at ?? null });
  });
}

// ===========================================================================
// Tasks
// ===========================================================================
export async function createTask(input: unknown): Promise<ActionResult<WithActivities<{ task: Task }>>> {
  return guarded(undefined, async (db) => {
    const parsed = taskInputSchema.safeParse(input);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const { data, error } = await db.from("tasks").insert(taskToColumns(parsed.data)).select(TASK_COLUMNS).single();
    if (error) return fail(dbErrorMessage(error));
    return withActivities(db, { task: taskFromRow(data as TaskRow) });
  });
}

export async function updateTask(id: unknown, input: unknown): Promise<ActionResult<{ task: Task }>> {
  return guarded(undefined, async (db) => {
    const taskId = idSchema.safeParse(id);
    const parsed = taskInputSchema.safeParse(input);
    if (!taskId.success) return fail("Invalid task");
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const { data, error } = await db
      .from("tasks")
      .update(taskToColumns(parsed.data))
      .eq("id", taskId.data)
      .select(TASK_COLUMNS)
      .maybeSingle();
    if (error) return fail(dbErrorMessage(error));
    if (!data) return fail("That task no longer exists, or you don't have access to it.");
    return { ok: true, data: { task: taskFromRow(data as TaskRow) } };
  });
}

export async function setTaskCompleted(
  id: unknown,
  completed: unknown,
): Promise<ActionResult<WithActivities<{ task: Task }>>> {
  return guarded(undefined, async (db) => {
    const taskId = idSchema.safeParse(id);
    if (!taskId.success || typeof completed !== "boolean") return fail("Invalid task");
    const { data, error } = await db
      .from("tasks")
      .update({ completed })
      .eq("id", taskId.data)
      .select(TASK_COLUMNS)
      .maybeSingle();
    if (error) return fail(dbErrorMessage(error));
    if (!data) return fail("That task no longer exists, or you don't have access to it.");
    return withActivities(db, { task: taskFromRow(data as TaskRow) });
  });
}

/** ADMIN ONLY. */
export async function deleteTask(id: unknown): Promise<ActionResult<WithActivities<{ taskId: string }>>> {
  return guarded("tasks.delete", async (db) => {
    const parsed = idSchema.safeParse(id);
    if (!parsed.success) return fail("Invalid task");
    const { data, error } = await db.from("tasks").delete().eq("id", parsed.data).select("id");
    if (error) return fail(dbErrorMessage(error));
    if (!data || data.length === 0) return fail(PERMISSION_ERROR);
    return withActivities(db, { taskId: parsed.data });
  });
}

// ===========================================================================
// Admin data tools (each is ALSO checked inside the database function)
// ===========================================================================
export async function resetDemoData(): Promise<ActionResult<CRMSnapshot>> {
  return guarded("data.reset", async (db) => {
    const { error } = await db.rpc("reset_demo_data");
    if (error) return fail(dbErrorMessage(error));
    return { ok: true, data: await fetchCRMSnapshot(db) };
  });
}

export async function removeDemoData(): Promise<ActionResult<CRMSnapshot>> {
  return guarded("data.reset", async (db) => {
    const { error } = await db.rpc("remove_demo_data");
    if (error) return fail(dbErrorMessage(error));
    return { ok: true, data: await fetchCRMSnapshot(db) };
  });
}

/** Requires the admin to have typed the confirmation phrase. */
export async function clearAllData(confirmation: unknown): Promise<ActionResult<CRMSnapshot>> {
  return guarded("data.clear", async (db) => {
    if (confirmation !== CLEAR_ALL_PHRASE) return fail(`Type ${CLEAR_ALL_PHRASE} to confirm.`);
    const { error } = await db.rpc("clear_all_crm_data", { p_confirm: confirmation });
    if (error) return fail(dbErrorMessage(error));
    return { ok: true, data: await fetchCRMSnapshot(db) };
  });
}

/** ADMIN ONLY: all-or-nothing import of a backup / old browser data. */
export async function importBackup(
  payload: unknown,
): Promise<ActionResult<{ counts: ImportCounts; snapshot: CRMSnapshot }>> {
  return guarded("data.import", async (db) => {
    const parsed = backupSchema.safeParse(payload);
    if (!parsed.success) return fail(`This file can't be imported: ${firstIssue(parsed.error)}`);
    if (parsed.data.contacts.length + parsed.data.tasks.length === 0) {
      return fail("This backup doesn't contain any contacts or tasks.");
    }

    const { data, error } = await db.rpc("import_crm_backup", { p_payload: parsed.data as unknown as Json });
    if (error) return fail(dbErrorMessage(error));
    const counts = data as unknown as ImportCounts;
    return { ok: true, data: { counts, snapshot: await fetchCRMSnapshot(db) } };
  });
}
