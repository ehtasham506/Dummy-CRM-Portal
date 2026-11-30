/**
 * Server-side validation for every CRM write. Server actions receive
 * arbitrary data from the network, so everything is re-validated here even
 * though the forms validate too. Unknown keys are stripped (z.object), so a
 * client can never smuggle in server-controlled columns such as is_demo or
 * created_by. The database CHECK constraints are the final backstop.
 */
import { z } from "zod";
import { LEAD_SOURCES, LIFECYCLE_STAGES, TASK_PRIORITIES, TASK_TYPES } from "@/lib/types";
import { isAdminAuditActivity } from "./constants";

export const ACTIVITY_TYPES = [
  "contact_created",
  "contact_updated",
  "contact_deleted",
  "stage_changed",
  "note_added",
  "task_created",
  "task_completed",
  "task_reopened",
  "task_deleted",
  "email_sent",
  "call_logged",
  "meeting_held",
  "demo_data_reset",
  "demo_data_removed",
  "data_cleared",
  "data_imported",
] as const;

export { ADMIN_AUDIT_ACTIVITY_TYPES, CLEAR_ALL_PHRASE, isAdminAuditActivity } from "./constants";

export const idSchema = z.string().uuid("Invalid id");
export const idListSchema = z.array(idSchema).min(1, "Nothing selected").max(500, "Too many records at once");
export const stageSchema = z.enum(LIFECYCLE_STAGES);
export const interactionSchema = z.enum(["email_sent", "call_logged", "meeting_held"]);

const PHONE = /^[\d\s()+.-]{7,20}$/;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

const isRealDate = (v: string) => {
  if (!DATE_KEY.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const isTimestamp = (v: string) => v.length <= 40 && !Number.isNaN(Date.parse(v));

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------
export const contactInputSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100, "First name is too long"),
  lastName: z.string().trim().min(1, "Last name is required").max(100, "Last name is too long"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Email is required")
    .max(320, "Email is too long")
    .email("Enter a valid email address"),
  phone: z
    .string()
    .trim()
    .max(40)
    .refine((v) => v === "" || PHONE.test(v), "Enter a valid phone number"),
  company: z.string().trim().max(150, "Company is too long"),
  jobTitle: z.string().trim().max(150, "Job title is too long"),
  stage: stageSchema,
  source: z.enum(LEAD_SOURCES),
  ownerId: idSchema.nullable(),
  dealValue: z.number().finite("Must be a number").min(0, "Must be 0 or more").max(1_000_000_000, "Too large"),
});

export const createContactSchema = contactInputSchema.extend({
  initialNote: z.string().trim().max(5000, "Note is too long").optional(),
});

export const noteSchema = z.object({
  contactId: idSchema,
  content: z.string().trim().min(1, "Note cannot be empty").max(5000, "Note is too long"),
});

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------
export const taskInputSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200, "Title is too long"),
  description: z.string().trim().max(5000, "Description is too long"),
  type: z.enum(TASK_TYPES),
  priority: z.enum(TASK_PRIORITIES),
  dueDate: z.string().refine(isRealDate, "Enter a valid due date"),
  contactId: idSchema.nullable(),
});

// ---------------------------------------------------------------------------
// Backup import (same format as "Export backup" and the old localStorage data)
// ---------------------------------------------------------------------------
const optionalTimestamp = z.string().refine(isTimestamp, "Invalid date").optional();
const nullableTimestamp = z.string().refine(isTimestamp, "Invalid date").nullable().optional();
const legacyId = z.string().min(1).max(100);

const backupContactSchema = z.object({
  id: legacyId.optional(),
  firstName: z.string().trim().min(1, "A contact is missing a first name").max(100),
  lastName: z.string().trim().max(100).default(""),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(320)
    .refine((v) => v === "" || z.string().email().safeParse(v).success, "A contact has an invalid email")
    .default(""),
  phone: z.string().trim().max(40).default(""),
  company: z.string().trim().max(150).default(""),
  jobTitle: z.string().trim().max(150).default(""),
  stage: stageSchema.default("Subscriber"),
  source: z.enum(LEAD_SOURCES).default("Website"),
  owner: z.string().trim().max(120).optional(),
  ownerId: z.string().max(100).nullable().optional(),
  dealValue: z.number().finite().min(0).max(1_000_000_000).default(0),
  createdAt: optionalTimestamp,
  updatedAt: optionalTimestamp,
  lastContactedAt: nullableTimestamp,
  notes: z
    .array(z.object({ content: z.string().trim().min(1).max(5000), createdAt: optionalTimestamp }))
    .max(1000)
    .default([]),
});

const backupTaskSchema = z.object({
  title: z.string().trim().min(1, "A task is missing a title").max(200),
  description: z.string().max(5000).default(""),
  type: z.enum(TASK_TYPES).default("To-do"),
  priority: z.enum(TASK_PRIORITIES).default("Medium"),
  dueDate: z.string().refine(isRealDate, "A task has an invalid due date"),
  completed: z.boolean().default(false),
  completedAt: nullableTimestamp,
  contactId: legacyId.nullable().optional(),
  createdAt: optionalTimestamp,
});

const backupActivitySchema = z.object({
  type: z.enum(ACTIVITY_TYPES).refine((t) => !isAdminAuditActivity(t), "Backups cannot contain admin audit entries"),
  description: z.string().max(500),
  contactId: legacyId.nullable().optional(),
  timestamp: optionalTimestamp,
});

export const backupSchema = z.object({
  contacts: z.array(backupContactSchema).max(5000, "Too many contacts (max 5,000 per import)").default([]),
  tasks: z.array(backupTaskSchema).max(20000, "Too many tasks (max 20,000 per import)").default([]),
  activities: z.array(backupActivitySchema).max(20000, "Too many activities (max 20,000 per import)").default([]),
});

export type BackupPayload = z.infer<typeof backupSchema>;

/** First human-readable problem in a zod error. */
export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid input";
  return issue.message;
}

/** { field: message } for form display. */
export function issuesByField(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
