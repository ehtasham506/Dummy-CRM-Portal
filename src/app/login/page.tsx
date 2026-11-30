import type { Metadata } from "next";
import { Alert, AuthLayout } from "@/components/auth/AuthLayout";
import { safeNextPath } from "@/lib/auth/redirect";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in · Dummy CRM Portal" };

const MESSAGES: Record<string, { tone: "error" | "info" | "success"; text: string }> = {
  link_invalid: { tone: "error", text: "That link is invalid or has expired. Please request a new one." },
  config: { tone: "error", text: "The app is not connected to Supabase yet. An administrator needs to finish setup." },
  signed_out: { tone: "success", text: "You have been signed out." },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

  const next = safeNextPath(first(params.next));
  const errorKey = first(params.error);
  const notice =
    (errorKey && MESSAGES[errorKey]) || (first(params.signed_out) ? MESSAGES.signed_out : undefined);
  const configured = isSupabaseConfigured();

  return (
    <AuthLayout
      title="Sign in"
      description="Staff access only. Accounts are created by a clinic administrator."
      footer="Need an account? Ask a clinic administrator to invite you."
    >
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {configured ? (
        <LoginForm next={next} />
      ) : (
        !notice && <Alert tone="error">{MESSAGES.config.text}</Alert>
      )}
    </AuthLayout>
  );
}
