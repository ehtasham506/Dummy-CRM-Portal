import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signOut } from "@/app/auth/actions";
import { Alert, AuthLayout } from "@/components/auth/AuthLayout";
import { buttonClass } from "@/components/ui";
import { getSessionState } from "@/lib/auth/session";
import { HOME_PATH, LOGIN_PATH } from "@/lib/auth/routes";

export const metadata: Metadata = { title: "Account not active · Dummy CRM Portal" };

/**
 * Shown to signed-in users who may not use the CRM: their profile is
 * inactive (not yet activated, or deactivated by an admin), or it could not
 * be loaded. No CRM data is rendered here.
 */
export default async function InactivePage() {
  const state = await getSessionState();
  if (state.status === "active") redirect(HOME_PATH);
  if (state.status === "signed-out" || state.status === "unconfigured") redirect(LOGIN_PATH);

  const unavailable = state.status === "unavailable";

  return (
    <AuthLayout
      title={unavailable ? "We couldn't verify your account" : "Your account is not active"}
      description={state.status === "inactive" && state.email ? `Signed in as ${state.email}.` : undefined}
    >
      <Alert tone={unavailable ? "error" : "info"}>
        {unavailable
          ? "The CRM database could not be reached or is not set up yet. Please try again later or contact your administrator."
          : "A clinic administrator needs to activate your account before you can use the CRM. Please contact them."}
      </Alert>
      <form action={signOut}>
        <button type="submit" className={buttonClass("secondary", "md", "w-full")}>
          Sign out
        </button>
      </form>
    </AuthLayout>
  );
}
