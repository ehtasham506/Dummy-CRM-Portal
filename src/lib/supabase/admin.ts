import "server-only";

import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { getPublicSupabaseEnv } from "./env";

/**
 * PRIVILEGED Supabase client using the service role key. It BYPASSES RLS.
 *
 * Rules:
 *  - Import only from server code. The `server-only` import above makes the
 *    build fail if this file is ever pulled into a Client Component.
 *  - Use only for operations that cannot be done as the user (sending staff
 *    invitations, signing out a deactivated user).
 *  - ALWAYS verify the caller is an active admin (requireAdmin()) before use.
 */
export function createAdminClient() {
  const { url } = getPublicSupabaseEnv();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set (server-only secret; see .env.example).");
  }
  return createClient<Database>(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}
