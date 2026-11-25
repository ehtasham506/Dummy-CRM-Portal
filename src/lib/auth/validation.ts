/**
 * Input validation for authentication forms. Runs on the SERVER inside the
 * server actions (client-side checks are only for convenience).
 */
import { z } from "zod";
import { PASSWORD_MAX, PASSWORD_MIN } from "./password-policy";

const email = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .min(1, "Email is required")
  .max(320, "Email is too long")
  .email("Enter a valid email address");

export const loginSchema = z.object({
  email,
  // Login does not enforce the password policy (that's for new passwords);
  // it only bounds the input.
  password: z.string({ error: "Password is required" }).min(1, "Password is required").max(1024, "Password is too long"),
});

export const forgotPasswordSchema = z.object({ email });

export { PASSWORD_MAX, PASSWORD_MIN };

export const newPasswordSchema = z
  .object({
    password: z
      .string({ error: "Password is required" })
      .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
      .refine((p) => new TextEncoder().encode(p).length <= PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters`)
      .refine((p) => /[a-z]/i.test(p) && /[0-9]/.test(p), "Include at least one letter and one number"),
    confirm: z.string({ error: "Please confirm your password" }),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "Passwords do not match" });

export type FieldErrors = Partial<Record<string, string>>;

/** Flatten zod issues to { field: firstMessage }. */
export function fieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
