/**
 * Result type for CRM server actions, and translation of database errors into
 * safe, user-facing messages. Raw database messages are never shown to users
 * (they can reveal schema details); they are logged on the server instead.
 */

export type ActionResult<T = undefined> =
  | { ok: true; data: T; warning?: string }
  | { ok: false; error: string };

/** Result of an admin backup import. */
export interface ImportCounts {
  contacts: number;
  skipped: number;
  notes: number;
  tasks: number;
  activities: number;
}

export interface DbError {
  code?: string | null;
  message?: string | null;
  details?: string | null;
}

export const GENERIC_ERROR = "Something went wrong. Please try again.";
export const PERMISSION_ERROR = "You don't have permission to do that.";

/** Messages raised deliberately by our own SQL functions (safe to show). */
const SAFE_SQL_MESSAGES = new Set([
  "Confirmation phrase does not match",
  "Invalid backup format",
  "Backup is too large to import in one go",
  "Invalid contact entry",
  "Invalid task entry",
  "Invalid activity entry",
  "Contact not found",
  "Invalid interaction type",
  // import_crm_backup() (migration 0006)
  "The backup contains duplicate contact ids",
  "A task or activity refers to a contact that is not in the backup",
  "Backups cannot contain admin audit entries",
]);

const DEMO_LINKS_BLOCKED =
  /^Demo data was not removed: real records are linked to demo contacts \(\d+ notes, \d+ tasks, \d+ activities\)$/;

export function dbErrorMessage(error: DbError | null | undefined): string {
  if (!error) return GENERIC_ERROR;
  const code = error.code ?? "";
  const message = error.message ?? "";

  if (code === "42501" || code === "PGRST301") return PERMISSION_ERROR;
  if (code === "23505") {
    return /email/i.test(`${message} ${error.details ?? ""}`)
      ? "A contact with this email already exists."
      : "That record already exists.";
  }
  if (code === "23503") return "A linked record no longer exists. Refresh the page and try again.";
  if (code === "23514" || code === "23502") return "Some values are not allowed. Check the form and try again.";
  if (code === "22P02" || code === "22007" || code === "22008" || code === "22003") {
    return "Some values have an invalid format.";
  }
  if (code === "PGRST116") return "That record no longer exists, or you don't have access to it.";
  if (code === "PGRST202") return "This action is not available (the demo tools were removed at handover).";
  if (SAFE_SQL_MESSAGES.has(message)) return `${message}.`;
  // Raised by _delete_demo_data() (migration 0005) when real records are linked to demo
  // contacts. Matched exactly so no other database text can pass through.
  if (DEMO_LINKS_BLOCKED.test(message)) {
    return `${message}. Nothing was deleted. Review those records first (an administrator can list them with supabase/setup/review_demo_links.sql).`;
  }
  return GENERIC_ERROR;
}

export function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}
