import { describe, expect, it } from "vitest";
import { fieldErrors, forgotPasswordSchema, loginSchema, newPasswordSchema } from "../validation";

describe("loginSchema", () => {
  it("normalises the email", () => {
    const r = loginSchema.safeParse({ email: "  Admin@Clinic.Example ", password: "x" });
    expect(r.success && r.data.email).toBe("admin@clinic.example");
  });

  it.each([
    [{ email: "", password: "x" }, "email"],
    [{ email: "not-an-email", password: "x" }, "email"],
    [{ email: "a@b.co", password: "" }, "password"],
    [{ email: null, password: "x" }, "email"],
    [{ email: "a@b.co", password: "x".repeat(1025) }, "password"],
  ])("rejects %j", (input, field) => {
    const r = loginSchema.safeParse(input);
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrors(r.error)[field]).toBeTruthy();
  });
});

describe("forgotPasswordSchema", () => {
  it("requires a valid email", () => {
    expect(forgotPasswordSchema.safeParse({ email: "x" }).success).toBe(false);
    expect(forgotPasswordSchema.safeParse({ email: "x@y.example" }).success).toBe(true);
  });
});

describe("newPasswordSchema", () => {
  const ok = "correct-horse-42";
  it("accepts a strong matching password", () => {
    expect(newPasswordSchema.safeParse({ password: ok, confirm: ok }).success).toBe(true);
  });

  it.each([
    [{ password: "short1", confirm: "short1" }, "password"],
    [{ password: "onlyletterslong", confirm: "onlyletterslong" }, "password"],
    [{ password: "123456789012", confirm: "123456789012" }, "password"],
    [{ password: "a1" + "x".repeat(80), confirm: "a1" + "x".repeat(80) }, "password"],
    [{ password: ok, confirm: ok + "!" }, "confirm"],
  ])("rejects %j", (input, field) => {
    const r = newPasswordSchema.safeParse(input);
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrors(r.error)[field]).toBeTruthy();
  });
});
