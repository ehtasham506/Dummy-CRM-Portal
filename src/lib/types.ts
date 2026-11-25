export const LIFECYCLE_STAGES = [
  "Subscriber",
  "Engaged",
  "Hot",
  "In Conversation",
  "Client",
  "Dormant",
  "Do Not Contact",
] as const;

export type LifecycleStage = (typeof LIFECYCLE_STAGES)[number];

export const LEAD_SOURCES = [
  "Website",
  "Referral",
  "LinkedIn",
  "Webinar",
  "Trade Show",
  "Cold Outreach",
  "Newsletter",
] as const;

export type LeadSource = (typeof LEAD_SOURCES)[number];

export interface Note {
  id: string;
  content: string;
  createdAt: string;
  /** Staff member who wrote the note (null for imported/demo notes or removed accounts). */
  authorId: string | null;
}

export interface Contact {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  company: string;
  jobTitle: string;
  stage: LifecycleStage;
  source: LeadSource;
  /** Staff member responsible for the contact (profiles.id), or null if unassigned. */
  ownerId: string | null;
  dealValue: number;
  notes: Note[];
  createdAt: string;
  updatedAt: string;
  lastContactedAt: string | null;
  /** Fictional seed data (removed before clinic handover). */
  isDemo: boolean;
}

export const TASK_TYPES = ["Call", "Email", "Meeting", "Follow-up", "To-do"] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export const TASK_PRIORITIES = ["Low", "Medium", "High"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export interface Task {
  id: string;
  title: string;
  description: string;
  type: TaskType;
  priority: TaskPriority;
  dueDate: string; // YYYY-MM-DD
  completed: boolean;
  contactId: string | null;
  createdAt: string;
  completedAt: string | null;
}

export type ActivityType =
  | "contact_created"
  | "contact_updated"
  | "contact_deleted"
  | "stage_changed"
  | "note_added"
  | "task_created"
  | "task_completed"
  | "task_reopened"
  | "task_deleted"
  | "email_sent"
  | "call_logged"
  | "meeting_held"
  // admin audit entries (written by the database)
  | "demo_data_reset"
  | "demo_data_removed"
  | "data_cleared"
  | "data_imported";

export interface Activity {
  id: string;
  type: ActivityType;
  description: string;
  contactId: string | null;
  timestamp: string;
}

export type ContactInput = Omit<
  Contact,
  "id" | "notes" | "createdAt" | "updatedAt" | "lastContactedAt" | "isDemo"
> & { initialNote?: string };

export type TaskInput = Omit<Task, "id" | "createdAt" | "completedAt" | "completed">;

/** A clinic account, as shown in owner pickers and filters. */
export interface StaffMember {
  id: string;
  fullName: string;
  email: string;
  role: "admin" | "staff";
  isActive: boolean;
}
