/**
 * Database rows (snake_case) <-> app objects (camelCase, src/lib/types.ts).
 * Pure functions, unit-tested.
 */
import type { Tables } from "@/lib/supabase/database.types";
import {
  LEAD_SOURCES,
  LIFECYCLE_STAGES,
  TASK_PRIORITIES,
  TASK_TYPES,
  type Activity,
  type ActivityType,
  type Contact,
  type ContactInput,
  type LeadSource,
  type LifecycleStage,
  type Note,
  type StaffMember,
  type Task,
  type TaskInput,
  type TaskPriority,
  type TaskType,
} from "@/lib/types";
import { ACTIVITY_TYPES } from "./schemas";

/** Columns selected for each table (never select more than the app needs). */
export const CONTACT_COLUMNS =
  "id, first_name, last_name, email, phone, company, job_title, stage, source, owner_id, deal_value, last_contacted_at, created_at, updated_at, is_demo";
export const NOTE_COLUMNS = "id, contact_id, content, author_id, created_at";
export const TASK_COLUMNS =
  "id, title, description, type, priority, due_date, completed, completed_at, contact_id, created_at";
export const ACTIVITY_COLUMNS = "id, type, description, contact_id, created_at";
export const STAFF_COLUMNS = "id, full_name, email, role, is_active";

export type ContactRow = Pick<
  Tables<"contacts">,
  | "id"
  | "first_name"
  | "last_name"
  | "email"
  | "phone"
  | "company"
  | "job_title"
  | "stage"
  | "source"
  | "owner_id"
  | "deal_value"
  | "last_contacted_at"
  | "created_at"
  | "updated_at"
  | "is_demo"
>;
export type NoteRow = Pick<Tables<"contact_notes">, "id" | "contact_id" | "content" | "author_id" | "created_at">;
export type TaskRow = Pick<
  Tables<"tasks">,
  "id" | "title" | "description" | "type" | "priority" | "due_date" | "completed" | "completed_at" | "contact_id" | "created_at"
>;
export type ActivityRow = Pick<Tables<"activities">, "id" | "type" | "description" | "contact_id" | "created_at">;
export type StaffRow = Pick<Tables<"profiles">, "id" | "full_name" | "email" | "role" | "is_active">;

const pick = <T extends string>(allowed: readonly T[], value: string, fallback: T): T =>
  (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

export function noteFromRow(row: NoteRow): Note {
  return { id: row.id, content: row.content, createdAt: row.created_at, authorId: row.author_id };
}

export function contactFromRow(row: ContactRow, notes: Note[] = []): Contact {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    company: row.company,
    jobTitle: row.job_title,
    stage: pick<LifecycleStage>(LIFECYCLE_STAGES, row.stage, "Subscriber"),
    source: pick<LeadSource>(LEAD_SOURCES, row.source, "Website"),
    ownerId: row.owner_id,
    dealValue: Number(row.deal_value) || 0,
    notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastContactedAt: row.last_contacted_at,
    isDemo: row.is_demo,
  };
}

export function taskFromRow(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    type: pick<TaskType>(TASK_TYPES, row.type, "To-do"),
    priority: pick<TaskPriority>(TASK_PRIORITIES, row.priority, "Medium"),
    dueDate: row.due_date,
    completed: row.completed,
    contactId: row.contact_id,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export function activityFromRow(row: ActivityRow): Activity {
  return {
    id: row.id,
    type: pick<ActivityType>(ACTIVITY_TYPES, row.type, "contact_updated"),
    description: row.description,
    contactId: row.contact_id,
    timestamp: row.created_at,
  };
}

export function staffFromRow(row: StaffRow): StaffMember {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role === "admin" ? "admin" : "staff",
    isActive: row.is_active,
  };
}

/** Group notes by contact, newest first (matches the old UI ordering). */
export function groupNotes(rows: NoteRow[]): Map<string, Note[]> {
  const byContact = new Map<string, Note[]>();
  const sorted = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const row of sorted) {
    const list = byContact.get(row.contact_id) ?? [];
    list.push(noteFromRow(row));
    byContact.set(row.contact_id, list);
  }
  return byContact;
}

/** App input -> columns the database lets users write (see 0004 grants). */
export function contactToColumns(input: Omit<ContactInput, "initialNote">) {
  return {
    first_name: input.firstName,
    last_name: input.lastName,
    email: input.email,
    phone: input.phone,
    company: input.company,
    job_title: input.jobTitle,
    stage: input.stage,
    source: input.source,
    owner_id: input.ownerId,
    deal_value: input.dealValue,
  };
}

export function taskToColumns(input: TaskInput) {
  return {
    title: input.title,
    description: input.description,
    type: input.type,
    priority: input.priority,
    due_date: input.dueDate,
    contact_id: input.contactId,
  };
}
