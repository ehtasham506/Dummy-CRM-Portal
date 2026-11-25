import { describe, expect, it } from "vitest";
import { safeNextPath } from "../redirect";

describe("safeNextPath (open-redirect protection)", () => {
  it.each([
    ["/", "/"],
    ["/contacts", "/contacts"],
    ["/contacts?q=smith&page=2", "/contacts?q=smith&page=2"],
    ["/contacts/abc#notes", "/contacts/abc#notes"],
    ["/tasks/../pipeline", "/pipeline"],
  ])("allows same-origin path %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    "https://evil.example",
    "http://evil.example/contacts",
    "//evil.example",
    "//evil.example/contacts",
    "/\\evil.example", // browsers treat "/\" like "//"
    "\\\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "javascript:alert(1)",
    "data:text/html,hi",
    "contacts",
    "",
    "   ",
    "/login",
    "/login?next=/x",
    "/auth/confirm?token_hash=x",
    "/auth/set-password",
    "/" + "a".repeat(3000),
  ])("rejects %j", (input) => {
    expect(safeNextPath(input)).toBe("/");
  });

  it("rejects non-string values", () => {
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath(undefined)).toBe("/");
    expect(safeNextPath(42)).toBe("/");
    expect(safeNextPath(["/contacts"])).toBe("/");
  });

  it("keeps percent-encoded tricks on this site (never protocol-relative)", () => {
    for (const input of ["/%5Cevil.example", "/%2F%2Fevil.example", "/%09/evil.example"]) {
      const out = safeNextPath(input);
      expect(out.startsWith("/")).toBe(true);
      expect(out.startsWith("//")).toBe(false);
      expect(out.includes("\\")).toBe(false);
    }
  });

  it("uses the supplied fallback", () => {
    expect(safeNextPath("https://evil.example", "/tasks")).toBe("/tasks");
  });
});
