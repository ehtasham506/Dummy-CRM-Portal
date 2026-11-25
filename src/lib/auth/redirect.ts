/**
 * Open-redirect protection for `?next=` parameters.
 *
 * Only same-origin, absolute paths are allowed ("/contacts?q=x").
 * Anything else ("//evil.com", "https://evil.com", "/\evil.com",
 * "javascript:...") falls back to a safe default.
 *
 * Pure module so it can be unit-tested directly.
 */

const BASE = "http://internal.invalid";

/** Paths that must never be a post-login destination (would loop). */
const BLOCKED_PREFIXES = ["/login", "/auth/"];

export function safeNextPath(raw: unknown, fallback = "/"): string {
  if (typeof raw !== "string") return fallback;
  const value = raw.trim();
  if (value.length === 0 || value.length > 2048) return fallback;
  if (!value.startsWith("/")) return fallback; // must be a path, not a URL
  if (value.startsWith("//")) return fallback; // protocol-relative URL
  if (value.includes("\\")) return fallback; // "/\evil.com" is treated as "//evil.com" by browsers
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback; // control chars (e.g. "/\t/evil.com")

  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== BASE) return fallback;

  const path = `${url.pathname}${url.search}${url.hash}`;
  if (BLOCKED_PREFIXES.some((p) => url.pathname === p.replace(/\/$/, "") || url.pathname.startsWith(p))) {
    return fallback;
  }
  return path;
}
