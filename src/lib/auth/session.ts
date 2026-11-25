import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { can, isAppRole, type AppRole, type Permission } from "./permissions";
import { HOME_PATH, INACTIVE_PATH, LOGIN_PATH } from "./routes";

/**
 * Server-side source of truth for "who is calling and what may they do".
 *
 *  - Identity comes from supabase.auth.getUser(), which validates the session
 *    with the Supabase Auth server (cookies alone are never trusted).
 *  - Role / active status come from public.profiles, read AS THE USER, so the
 *    database's RLS rules apply to this lookup too.
 *  - Every failure mode fails CLOSED (no access).
 */

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  role: AppRole;
}

export type SessionState =
  | { status: "unconfigured" }
  | { status: "signed-out" }
  | { status: "unavailable" } // signed in, but the profile could not be loaded (e.g. migrations not run)
  | { status: "inactive"; email: string }
  | { status: "active"; user: CurrentUser };

/** Cached per request, so layouts, pages and actions share one lookup. */
export const getSessionState = cache(async (): Promise<SessionState> => {
  if (!isSupabaseConfigured()) return { status: "unconfigured" };

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) return { status: "signed-out" };

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    console.error("[auth] profile lookup failed:", error.code, error.message);
    return { status: "unavailable" };
  }
  if (!profile || !profile.is_active || !isAppRole(profile.role)) {
    return { status: "inactive", email: user.email ?? "" };
  }

  return {
    status: "active",
    user: {
      id: profile.id,
      email: profile.email || user.email || "",
      fullName: profile.full_name,
      role: profile.role,
    },
  };
});

/** For pages/layouts: returns the active user or redirects. */
export async function requireActiveUser(): Promise<CurrentUser> {
  const state = await getSessionState();
  switch (state.status) {
    case "active":
      return state.user;
    case "unconfigured":
      redirect(`${LOGIN_PATH}?error=config`);
    case "signed-out":
      redirect(LOGIN_PATH);
    case "unavailable":
      redirect(`${INACTIVE_PATH}?reason=unavailable`);
    case "inactive":
      redirect(INACTIVE_PATH);
  }
}

/** For admin-only pages: non-admins are sent to the dashboard. */
export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireActiveUser();
  if (user.role !== "admin") redirect(`${HOME_PATH}?denied=admin`);
  return user;
}

export type AuthorizeResult =
  | { ok: true; user: CurrentUser }
  | { ok: false; error: string; status: 401 | 403 | 503 };

/**
 * For server actions / route handlers: never redirects, returns a result the
 * caller turns into an error message. Call before ANY privileged operation.
 */
export async function authorize(permission?: Permission): Promise<AuthorizeResult> {
  const state = await getSessionState();
  if (state.status === "unconfigured" || state.status === "unavailable") {
    return { ok: false, status: 503, error: "The service is temporarily unavailable. Please try again." };
  }
  if (state.status === "signed-out") {
    return { ok: false, status: 401, error: "Your session has expired. Please sign in again." };
  }
  if (state.status === "inactive") {
    return { ok: false, status: 403, error: "Your account is not active." };
  }
  if (permission && !can(state.user.role, permission)) {
    return { ok: false, status: 403, error: "You don't have permission to do that." };
  }
  return { ok: true, user: state.user };
}
