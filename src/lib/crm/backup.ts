/**
 * Backup file format + the one-time migration of data left in the browser by
 * the old localStorage version of the app.
 *
 * localStorage is NOT used to store CRM data any more. This module only READS
 * the old key (so an admin can import it into Supabase) and deletes it.
 */
import type { Activity, Contact, StaffMember, Task } from "@/lib/types";
import { isAdminAuditActivity } from "./constants";

/** Key used by the pre-Supabase version of the app. */
export const LEGACY_STORAGE_KEY = "dummy-crm-portal:v1";

export interface BackupFile {
  format: "dummy-crm-backup";
  version: 2;
  exportedAt: string;
  contacts: (Omit<Contact, "isDemo"> & { owner: string })[];
  tasks: Task[];
  activities: Activity[];
}

/**
 * Export current data. Owners are written by name so imports can match them
 * to staff. Admin audit entries are left out: they describe this database,
 * and imports reject them so the audit log cannot be forged.
 */
export function buildBackup(
  data: { contacts: Contact[]; tasks: Task[]; activities: Activity[] },
  staff: StaffMember[],
): BackupFile {
  const names = new Map(staff.map((s) => [s.id, s.fullName]));
  return {
    format: "dummy-crm-backup",
    version: 2,
    exportedAt: new Date().toISOString(),
    contacts: data.contacts.map(({ isDemo: _demo, ...c }) => ({ ...c, owner: (c.ownerId && names.get(c.ownerId)) || "" })),
    tasks: data.tasks,
    activities: data.activities.filter((a) => !isAdminAuditActivity(a.type)),
  };
}

export interface LegacyData {
  payload: unknown;
  contacts: number;
  tasks: number;
}

/** Old browser data, if present and readable. Never throws. */
export function readLegacyData(): LegacyData | null {
  try {
    const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return null;
    const payload = JSON.parse(raw) as { contacts?: unknown; tasks?: unknown };
    if (!payload || !Array.isArray(payload.contacts) || !Array.isArray(payload.tasks)) return null;
    if (payload.contacts.length === 0 && payload.tasks.length === 0) return null;
    return { payload, contacts: payload.contacts.length, tasks: payload.tasks.length };
  } catch {
    return null;
  }
}

export function clearLegacyData(): void {
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    /* storage unavailable: nothing to clear */
  }
}

export function downloadJSON(filename: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
