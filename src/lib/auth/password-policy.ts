/** Password policy shared by the server (validation.ts) and the form hints. */
export const PASSWORD_MIN = 12;
/** Supabase hashes with bcrypt, which ignores bytes beyond 72. */
export const PASSWORD_MAX = 72;
