/**
 * Public Supabase configuration (safe for the browser; RLS protects the data).
 *
 * NEXT_PUBLIC_* variables must be referenced literally so Next.js can inline
 * them into the client bundle; do not access them dynamically.
 */
export function getPublicSupabaseEnv(): { url: string; anonKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  // Supabase's newer 'publishable' key (sb_publishable_...) is preferred; the
  // legacy 'anon' key is accepted as a fallback. Both are public, RLS-protected keys.
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      "Supabase is not configured. Copy .env.example to .env.local and set " +
        "NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  }
  if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)/.test(url)) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL must be an https:// URL.");
  }
  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  );
}

export function getSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");
}
