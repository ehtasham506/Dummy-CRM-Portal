import type { ReactNode } from "react";

/** Centered card layout for login / password / account-status screens. */
export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center justify-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-sm font-bold text-white shadow-sm">
            DC
          </span>
          <span className="leading-tight">
            <span className="block text-base font-semibold text-slate-900">Dummy CRM</span>
            <span className="block text-xs text-slate-500">Clinic portal</span>
          </span>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
          {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
          <div className="mt-6">{children}</div>
        </div>
        {footer && <div className="mt-6 text-center text-sm text-slate-500">{footer}</div>}
      </div>
    </div>
  );
}

export function Alert({ tone, children }: { tone: "error" | "success" | "info"; children: ReactNode }) {
  const styles = {
    error: "bg-rose-50 text-rose-700 ring-rose-600/20",
    success: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
    info: "bg-indigo-50 text-indigo-700 ring-indigo-600/20",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`mb-4 rounded-lg px-3 py-2.5 text-sm ring-1 ring-inset ${styles}`}>
      {children}
    </div>
  );
}
