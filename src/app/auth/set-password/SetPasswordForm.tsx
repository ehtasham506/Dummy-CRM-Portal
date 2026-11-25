"use client";

import { useActionState } from "react";
import { updatePassword, type FormState } from "@/app/auth/actions";
import { Alert } from "@/components/auth/AuthLayout";
import { SubmitButton, TextField } from "@/components/auth/FormControls";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/auth/password-policy";

export function SetPasswordForm() {
  const [state, action] = useActionState<FormState, FormData>(updatePassword, {});

  return (
    <form action={action} noValidate className="space-y-4">
      {state.error && <Alert tone="error">{state.error}</Alert>}
      <TextField
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        autoFocus
        minLength={PASSWORD_MIN}
        maxLength={PASSWORD_MAX}
        error={state.fields?.password}
        hint={`At least ${PASSWORD_MIN} characters, including a letter and a number.`}
      />
      <TextField
        label="Confirm new password"
        name="confirm"
        type="password"
        autoComplete="new-password"
        required
        maxLength={PASSWORD_MAX}
        error={state.fields?.confirm}
      />
      <SubmitButton pendingLabel="Saving…">Save password</SubmitButton>
    </form>
  );
}
