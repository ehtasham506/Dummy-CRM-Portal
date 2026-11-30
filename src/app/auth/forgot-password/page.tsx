"use client";

import Link from "next/link";
import { useActionState } from "react";
import { requestPasswordReset, type FormState } from "@/app/auth/actions";
import { Alert, AuthLayout } from "@/components/auth/AuthLayout";
import { SubmitButton, TextField } from "@/components/auth/FormControls";

export default function ForgotPasswordPage() {
  const [state, action] = useActionState<FormState, FormData>(requestPasswordReset, {});

  return (
    <AuthLayout
      title="Reset your password"
      description="Enter your work email and we'll send you a link to choose a new password."
      footer={
        <Link href="/login" className="font-medium text-indigo-600 hover:text-indigo-500">
          Back to sign in
        </Link>
      }
    >
      {state.error && <Alert tone="error">{state.error}</Alert>}
      {state.success ? (
        <Alert tone="success">{state.success}</Alert>
      ) : (
        <form action={action} noValidate className="space-y-4">
          <TextField
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            required
            autoFocus
            maxLength={320}
            error={state.fields?.email}
          />
          <SubmitButton pendingLabel="Sending…">Send reset link</SubmitButton>
        </form>
      )}
    </AuthLayout>
  );
}
