import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/auth/redirect";
import { LOGIN_PATH, SET_PASSWORD_PATH } from "@/lib/auth/routes";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

/**
 * Landing point for links in Supabase emails (see supabase/README.md, step 8c):
 *   /auth/confirm?token_hash=...&type=invite|recovery&next=/auth/set-password
 *
 * The one-time token is verified HERE, on the server. Only the link types this
 * app sends are accepted, and `next` is checked against open redirects.
 */
const ALLOWED_TYPES: readonly EmailOtpType[] = ["invite", "recovery", "email"];

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  const fail = (reason: string) => {
    const url = request.nextUrl.clone();
    url.pathname = LOGIN_PATH;
    url.search = `?error=${reason}`;
    return NextResponse.redirect(url);
  };

  if (!isSupabaseConfigured()) return fail("config");
  if (!tokenHash || tokenHash.length > 512 || !type || !ALLOWED_TYPES.includes(type)) return fail("link_invalid");

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) return fail("link_invalid");

  // Invite and recovery links must end on "set password"; nothing else is allowed.
  const destination =
    type === "invite" || type === "recovery" ? SET_PASSWORD_PATH : safeNextPath(searchParams.get("next"));

  const url = request.nextUrl.clone();
  url.pathname = destination.split("?")[0];
  url.search = "";
  return NextResponse.redirect(url);
}
