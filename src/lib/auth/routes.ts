/**
 * Route classification used by the middleware.
 *
 *  - "guest-only": login screens; signed-in users are sent to the dashboard.
 *  - "public":     reachable without a session (email-link verification).
 *  - "private":    everything else; requires a session.
 *
 * Being signed in is not enough to use the CRM: the (crm) server layout
 * additionally requires an ACTIVE profile, and admin pages require role=admin.
 *
 * Pure module so it can be unit-tested directly.
 */

export type RouteAccess = "guest-only" | "public" | "private";

const GUEST_ONLY = ["/login", "/auth/forgot-password"];
const PUBLIC = ["/auth/confirm"];

function matches(pathname: string, route: string): boolean {
  return pathname === route || pathname.startsWith(`${route}/`);
}

export function classifyRoute(pathname: string): RouteAccess {
  if (GUEST_ONLY.some((r) => matches(pathname, r))) return "guest-only";
  if (PUBLIC.some((r) => matches(pathname, r))) return "public";
  return "private";
}

export const LOGIN_PATH = "/login";
export const HOME_PATH = "/";
export const INACTIVE_PATH = "/auth/inactive";
export const SET_PASSWORD_PATH = "/auth/set-password";
