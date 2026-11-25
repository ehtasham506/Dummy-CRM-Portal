import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { classifyRoute, HOME_PATH, LOGIN_PATH } from "@/lib/auth/routes";
import type { Database } from "./database.types";
import { getPublicSupabaseEnv, isSupabaseConfigured } from "./env";

/**
 * Runs on every matched request (see src/middleware.ts):
 *  1. Refreshes the Supabase session and writes updated auth cookies.
 *  2. Sends signed-out visitors on private routes to /login?next=...
 *  3. Sends signed-in users away from the login screens.
 *
 * This is the FIRST gate only. Active-status and role checks happen on the
 * server (src/lib/auth/session.ts) and in the database (RLS).
 * If Supabase is not configured, private routes fail CLOSED to /login.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const access = classifyRoute(pathname);

  if (!isSupabaseConfigured()) {
    if (access === "private") return redirectTo(request, LOGIN_PATH, { error: "config" });
    return NextResponse.next({ request });
  }

  const { url, anonKey } = getPublicSupabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // IMPORTANT: no code between createServerClient and getClaims().
  // getClaims() verifies the JWT (signature + expiry) and refreshes the session.
  let signedIn = false;
  try {
    const { data } = await supabase.auth.getClaims();
    signedIn = Boolean(data?.claims?.sub);
  } catch {
    signedIn = false; // auth server unreachable: treat as signed out (fail closed)
  }

  if (!signedIn && access === "private") {
    return withCookies(redirectTo(request, LOGIN_PATH, { next: `${pathname}${search}` }), response);
  }
  if (signedIn && access === "guest-only") {
    return withCookies(redirectTo(request, HOME_PATH), response);
  }

  // Authenticated pages must never be stored by shared caches/proxies.
  if (access === "private") response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function redirectTo(request: NextRequest, path: string, params: Record<string, string> = {}) {
  const url = request.nextUrl.clone();
  url.pathname = path;
  url.search = "";
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url);
}

/** Carry refreshed auth cookies over to a redirect response. */
function withCookies(target: NextResponse, source: NextResponse) {
  source.cookies.getAll().forEach((c) => target.cookies.set(c));
  return target;
}
