"use client";

import { createContext, useContext, type ReactNode } from "react";
import { can, type AppRole, type Permission } from "./permissions";

/**
 * The signed-in user, as verified on the server by the (crm) layout.
 *
 * Client-side role checks are for DISPLAY ONLY (hiding buttons). They are not
 * a security boundary: server actions re-check with authorize() and the
 * database enforces the same rules with RLS.
 */
export interface ClientUser {
  id: string;
  email: string;
  fullName: string;
  role: AppRole;
}

const AuthContext = createContext<ClientUser | null>(null);

export function AuthProvider({ user, children }: { user: ClientUser; children: ReactNode }) {
  return <AuthContext.Provider value={user}>{children}</AuthContext.Provider>;
}

export function useAuth(): ClientUser {
  const user = useContext(AuthContext);
  if (!user) throw new Error("useAuth must be used inside the (crm) layout");
  return user;
}

/** True if the current user's role allows `permission` (display only). */
export function useCan(permission: Permission): boolean {
  return can(useAuth().role, permission);
}
