import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { updateSession } from "../middleware";

/**
 * The middleware is the first gate. These tests use an unreachable local
 * address, never a real Supabase project.
 */
const req = (path: string) => new NextRequest(new URL(path, "http://localhost:3000"));

function configure() {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:9");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test_only");
}

afterEach(() => vi.unstubAllEnvs());

describe("middleware when Supabase is NOT configured (fail closed)", () => {
  it("redirects private pages to /login?error=config", async () => {
    const res = await updateSession(req("/contacts"));
    expect(res.status).toBe(307);
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname).toBe("/login");
    expect(to.searchParams.get("error")).toBe("config");
  });

  it("still serves the login page", async () => {
    const res = await updateSession(req("/login"));
    expect(res.headers.get("location")).toBeNull();
  });
});

describe("middleware for a signed-out visitor", () => {
  it.each(["/", "/contacts", "/contacts/abc", "/pipeline", "/tasks", "/settings", "/auth/set-password", "/auth/inactive"])(
    "redirects %s to /login with a safe next parameter",
    async (path) => {
      configure();
      const res = await updateSession(req(`${path}?x=1`));
      expect(res.status).toBe(307);
      const to = new URL(res.headers.get("location")!);
      expect(to.origin).toBe("http://localhost:3000");
      expect(to.pathname).toBe("/login");
      expect(to.searchParams.get("next")).toBe(`${path}?x=1`);
    },
  );

  it("treats forged / garbage auth cookies as signed out", async () => {
    configure();
    const request = req("/contacts");
    request.cookies.set("sb-127-auth-token", "base64-eyJmb3JnZWQiOnRydWV9");
    const res = await updateSession(request);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });

  it.each(["/login", "/auth/forgot-password", "/auth/confirm"])("lets them reach %s", async (path) => {
    configure();
    const res = await updateSession(req(path));
    expect(res.headers.get("location")).toBeNull();
  });
});
