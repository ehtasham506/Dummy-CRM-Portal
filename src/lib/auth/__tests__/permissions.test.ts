import { describe, expect, it } from "vitest";
import { can, isAppRole, PERMISSIONS, type Permission } from "../permissions";

const ALL = Object.keys(PERMISSIONS) as Permission[];

describe("role permissions (mirror of the database rules)", () => {
  it("admin can do every admin-only action", () => {
    for (const p of ALL) expect(can("admin", p), p).toBe(true);
  });

  it("staff cannot delete contacts/tasks, manage staff, or reset/clear/import data", () => {
    for (const p of ALL) expect(can("staff", p), p).toBe(false);
  });

  it("unknown, missing or spoofed roles are denied (fail closed)", () => {
    for (const role of [null, undefined, "", "Admin", "superuser", "admin "] as const) {
      for (const p of ALL) expect(can(role as never, p)).toBe(false);
    }
  });

  it("recognises only the two app roles", () => {
    expect(isAppRole("admin")).toBe(true);
    expect(isAppRole("staff")).toBe(true);
    expect(isAppRole("owner")).toBe(false);
    expect(isAppRole(undefined)).toBe(false);
  });
});
