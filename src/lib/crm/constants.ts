/** Phrase an admin must type to clear all CRM data (also checked in SQL, migration 0005). */
export const CLEAR_ALL_PHRASE = "DELETE ALL CRM DATA";

/**
 * Audit entries written only by the database's admin functions. They are
 * never exported or imported, so the audit log cannot be forged
 * (also enforced in import_crm_backup(), migration 0006).
 * Client-safe (no zod), because the backup export runs in the browser.
 */
export const ADMIN_AUDIT_ACTIVITY_TYPES = [
  "demo_data_reset",
  "demo_data_removed",
  "data_cleared",
  "data_imported",
] as const;

export function isAdminAuditActivity(type: string): boolean {
  return (ADMIN_AUDIT_ACTIVITY_TYPES as readonly string[]).includes(type);
}
