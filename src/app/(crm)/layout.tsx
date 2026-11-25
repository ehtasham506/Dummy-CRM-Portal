import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { AuthProvider } from "@/lib/auth/AuthProvider";
import { requireActiveUser } from "@/lib/auth/session";
import { dbErrorMessage } from "@/lib/crm/errors";
import { fetchCRMSnapshot, type CRMSnapshot } from "@/lib/crm/queries";
import { CRMProvider } from "@/lib/store";
import { createClient } from "@/lib/supabase/server";

/**
 * Every CRM page lives under this layout. It runs on the server for each
 * request and renders NOTHING unless the caller is signed in (validated with
 * the Supabase Auth server) and has an ACTIVE profile in the database.
 * Otherwise requireActiveUser() redirects to /login or /auth/inactive.
 *
 * The initial CRM data is loaded here, as the signed-in user, so Row Level
 * Security decides what is returned.
 */
export default async function CRMLayout({ children }: { children: ReactNode }) {
  const user = await requireActiveUser();

  let initialData: CRMSnapshot | null = null;
  let initialError: string | null = null;
  try {
    initialData = await fetchCRMSnapshot(await createClient());
  } catch (error) {
    console.error("[crm] initial load failed:", error);
    initialError = dbErrorMessage(error as { code?: string; message?: string });
  }

  return (
    <AuthProvider user={{ id: user.id, email: user.email, fullName: user.fullName, role: user.role }}>
      <CRMProvider initialData={initialData} initialError={initialError}>
        <AppShell>{children}</AppShell>
      </CRMProvider>
    </AuthProvider>
  );
}
