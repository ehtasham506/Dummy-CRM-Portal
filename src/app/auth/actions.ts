"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/auth/redirect";
import { LOGIN_PATH } from "@/lib/auth/routes";
import {
  fieldErrors,
  forgotPasswordSchema,
  loginSchema,
  newPasswordSchema,
  type FieldErrors,
} from "@/lib/auth/validation";
import { getSiteUrl, isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

/**
 * Authentication server actions. Everything here runs on the server:
 * inputs are validated with zod, Supabase Auth checks credentials, and
 * error messages are deliberately generic so they do not reveal whether an
 * email address has an account.
 *
 * Next.js server actions reject cross-origin POSTs (Origin/Host check), which
 * protects these forms against CSRF.
 */

export interface FormState {
  error?: string;
  success?: string;
  fields?: FieldErrors;
  values?: { email?: string };
}

const NOT_CONFIGURED = "Sign-in is not available: the app is not connected to Supabase yet.";

// ---------------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------------
export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  if (!isSupabaseConfigured()) return { error: NOT_CONFIGURED };

  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  const email = typeof formData.get("email") === "string" ? String(formData.get("email")).trim() : "";
  if (!parsed.success) return { fields: fieldErrors(parsed.error), values: { email } };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error || !data.user) {
    if (error?.status === 429 || error?.code === "over_request_rate_limit") {
      return { error: "Too many sign-in attempts. Please wait a few minutes and try again.", values: { email } };
    }
    if (error?.code === "email_not_confirmed") {
      return { error: "Please confirm your email address using the link we sent you.", values: { email } };
    }
    // Same message for unknown email and wrong password (no account enumeration).
    return { error: "Invalid email or password.", values: { email } };
  }

  // Signed in. The account must also be ACTIVE (checked against the database).
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("is_active")
    .eq("id", data.user.id)
    .maybeSingle();

  if (profileError) {
    await supabase.auth.signOut({ scope: "local" });
    console.error("[auth] profile lookup failed during sign-in:", profileError.code, profileError.message);
    return { error: "We couldn't verify your account right now. Please try again later.", values: { email } };
  }
  if (!profile?.is_active) {
    await supabase.auth.signOut({ scope: "local" });
    return {
      error: "Your account is not active yet. Please ask a clinic administrator to activate it.",
      values: { email },
    };
  }

  revalidatePath("/", "layout");
  redirect(safeNextPath(formData.get("next")));
}

// ---------------------------------------------------------------------------
// Sign out (this device only, suitable for shared clinic computers)
// ---------------------------------------------------------------------------
export async function signOut(): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = await createClient();
    await supabase.auth.signOut({ scope: "local" });
  }
  revalidatePath("/", "layout");
  redirect(`${LOGIN_PATH}?signed_out=1`);
}

// ---------------------------------------------------------------------------
// Forgot password: always answers the same way (no account enumeration)
// ---------------------------------------------------------------------------
export async function requestPasswordReset(_prev: FormState, formData: FormData): Promise<FormState> {
  if (!isSupabaseConfigured()) return { error: NOT_CONFIGURED };

  const parsed = forgotPasswordSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${getSiteUrl()}/auth/set-password`,
  });

  if (error?.status === 429 || error?.code === "over_email_send_rate_limit") {
    return { error: "Too many requests. Please wait a few minutes and try again." };
  }
  if (error) console.error("[auth] password reset request failed:", error.code, error.message);

  return {
    success: "If an account exists for that email, we've sent a link to reset the password. Check your inbox.",
  };
}

// ---------------------------------------------------------------------------
// Set a new password (after an invitation or reset link)
// ---------------------------------------------------------------------------
export async function updatePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  if (!isSupabaseConfigured()) return { error: NOT_CONFIGURED };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Your link has expired. Please request a new one." };

  const parsed = newPasswordSchema.safeParse({
    password: formData.get("password"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "same_password") return { fields: { password: "Choose a password you haven't used before." } };
    if (error.code === "weak_password") return { fields: { password: "That password is too weak. Try a longer one." } };
    if (error.code === "reauthentication_needed") {
      return { error: "For security, please request a new password reset link and try again." };
    }
    console.error("[auth] password update failed:", error.code, error.message);
    return { error: "We couldn't update your password. Please try again." };
  }

  revalidatePath("/", "layout");
  redirect("/");
}
