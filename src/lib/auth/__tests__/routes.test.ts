import { describe, expect, it } from "vitest";
import { classifyRoute } from "../routes";

describe("classifyRoute", () => {
  it.each(["/login", "/auth/forgot-password"])("%s is guest-only", (p) => {
    expect(classifyRoute(p)).toBe("guest-only");
  });

  it("/auth/confirm is public (email links work before a session exists)", () => {
    expect(classifyRoute("/auth/confirm")).toBe("public");
  });

  it.each([
    "/",
    "/contacts",
    "/contacts/123",
    "/pipeline",
    "/tasks",
    "/settings",
    "/admin/staff",
    "/auth/set-password",
    "/auth/inactive",
    "/loginx",
    "/login-other",
    "/auth/confirmed-elsewhere",
    "/some/unknown/page",
  ])("%s is private", (p) => {
    expect(classifyRoute(p)).toBe("private");
  });
});
