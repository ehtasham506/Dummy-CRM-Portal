/**
 * Role-based permissions: mirrors the database rules in
 * supabase/migrations/0004_rls_and_grants.sql.
 *
 * The UI uses this to hide controls; server actions use it to refuse requests.
 * Neither replaces the database: RLS is the final authority.
 *
 * Pure module (no framework imports) so it can be unit-tested directly.
 */

export const APP_ROLES = ["admin", "staff"] as const;
export type AppRole = (typeof APP_ROLES)[number];

const ADMIN_ONLY: readonly AppRole[] = ["admin"];

export const PERMISSIONS = {
  "contacts.delete": ADMIN_ONLY, // single and bulk
  "tasks.delete": ADMIN_ONLY,
  "notes.deleteAny": ADMIN_ONLY, // staff may delete only their own notes
  "data.reset": ADMIN_ONLY, // reset / remove demo data
  "data.clear": ADMIN_ONLY,
  "data.import": ADMIN_ONLY,
  "staff.manage": ADMIN_ONLY, // invite, (de)activate, change roles
} as const satisfies Record<string, readonly AppRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function isAppRole(value: unknown): value is AppRole {
  return typeof value === "string" && (APP_ROLES as readonly string[]).includes(value);
}

/** Unknown / missing roles are denied everything (fail closed). */
export function can(role: AppRole | null | undefined, permission: Permission): boolean {
  if (!isAppRole(role)) return false;
  const allowed: readonly AppRole[] = PERMISSIONS[permission];
  return allowed.includes(role);
}

export const ROLE_LABELS: Record<AppRole, string> = { admin: "Admin", staff: "Staff" };
