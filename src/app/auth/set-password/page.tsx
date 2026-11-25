import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { LOGIN_PATH } from "@/lib/auth/routes";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { SetPasswordForm } from "./SetPasswordForm";

export const metadata: Metadata = { title: "Set password · Dummy CRM Portal" };

/**
 * Reached from an invitation or password-reset link (after /auth/confirm has
 * verified it and created a session). Requires a valid session; the account
 * does NOT need to be active yet, so invited staff can set a password before
 * an admin activates them.
 */
export default async function SetPasswordPage() {
  if (!isSupabaseConfigured()) redirect(`${LOGIN_PATH}?error=config`);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`${LOGIN_PATH}?error=link_invalid`);

  return (
    <AuthLayout title="Choose a password" description={`Signed in as ${user.email ?? "your account"}.`}>
      <SetPasswordForm />
    </AuthLayout>
  );
}
