"use client";

import { Database, Download, HardDriveDownload, Loader2, RotateCcw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Button, Card, ConfirmDialog, inputClass, LoadingScreen, Modal, PageHeader, StageBadge } from "@/components/ui";
import { useCan } from "@/lib/auth/AuthProvider";
import { buildBackup, clearLegacyData, downloadJSON, readLegacyData, type LegacyData } from "@/lib/crm/backup";
import type { ImportCounts } from "@/lib/crm/errors";
import { CLEAR_ALL_PHRASE } from "@/lib/crm/constants";
import { useCRM } from "@/lib/store";
import { LIFECYCLE_STAGES } from "@/lib/types";
import { todayKey } from "@/lib/utils";

const STAGE_DESCRIPTIONS: Record<(typeof LIFECYCLE_STAGES)[number], string> = {
  Subscriber: "Opted in to content (e.g. newsletter) but hasn't shown buying intent yet.",
  Engaged: "Interacting with content: opening emails, downloading resources, attending webinars.",
  Hot: "Showing strong buying signals such as pricing requests or demo bookings.",
  "In Conversation": "Actively talking with sales — proposals, negotiations or evaluations in progress.",
  Client: "Paying customer with an active relationship.",
  Dormant: "Previously active but has gone quiet. Candidate for re-engagement.",
  "Do Not Contact": "Has asked not to be contacted. Outreach must stop.",
};

/** Max backup file size accepted in the browser (the server re-checks contents). */
const MAX_FILE_BYTES = 4 * 1024 * 1024;

type Pending = "import" | "legacy" | "reset" | "remove" | "clear" | null;

function importSummary(c: ImportCounts): string {
  const skipped = c.skipped ? `, ${c.skipped} already existed and were skipped` : "";
  return `Imported ${c.contacts} contacts, ${c.tasks} tasks and ${c.notes} notes${skipped}.`;
}

export default function SettingsPage() {
  const { ready, contacts, tasks, activities, staff, resetDemoData, removeDemoData, clearAllData, importData, notify } =
    useCRM();
  // Display only: the matching server actions and database functions are admin-only too.
  const canReset = useCan("data.reset");
  const canClear = useCan("data.clear");
  const canImport = useCan("data.import");
  const [confirm, setConfirm] = useState<"reset" | "remove" | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [legacy, setLegacy] = useState<LegacyData | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Data saved in this browser by the old (pre-Supabase) version of the app.
  useEffect(() => setLegacy(readLegacyData()), []);

  if (!ready) return <LoadingScreen />;

  const demoCount = contacts.filter((c) => c.isDemo).length;
  const busy = pending !== null;

  const run = async <T,>(kind: Exclude<Pending, null>, fn: () => Promise<T>): Promise<T> => {
    setPending(kind);
    try {
      return await fn();
    } finally {
      setPending(null);
    }
  };

  const exportJSON = () => {
    downloadJSON(`crm-backup-${todayKey()}.json`, buildBackup({ contacts, tasks, activities }, staff));
    notify("Backup downloaded");
  };

  const importFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!canImport) return notify("Only an admin can import data", "error");
    if (file.size > MAX_FILE_BYTES) return notify("That file is too large to import (max 4 MB).", "error");
    let payload: unknown;
    try {
      payload = JSON.parse(await file.text());
    } catch {
      return notify("That file is not a valid CRM backup", "error");
    }
    const counts = await run("import", () => importData(payload));
    if (counts) notify(importSummary(counts));
  };

  const importLegacy = async () => {
    if (!legacy) return;
    const counts = await run("legacy", () => importData(legacy.payload));
    if (counts) {
      clearLegacyData();
      setLegacy(null);
      notify(`${importSummary(counts)} The copy in this browser was removed.`);
    }
  };

  const downloadLegacy = () => {
    if (!legacy) return;
    downloadJSON(`crm-browser-data-${todayKey()}.json`, legacy.payload);
    notify("Browser data downloaded. Send it to an admin to import.", "info");
  };

  const discardLegacy = () => {
    clearLegacyData();
    setLegacy(null);
    notify("Old browser data removed", "info");
  };

  return (
    <>
      <PageHeader title="Settings" description="Manage CRM data stored in the clinic's Supabase database." />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {legacy && (
          <Card className="border-amber-200 bg-amber-50/60 p-5 lg:col-span-2">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                <HardDriveDownload className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-slate-900">Data found in this browser</h2>
                <p className="mt-0.5 text-sm text-slate-600">
                  This browser still holds {legacy.contacts} contacts and {legacy.tasks} tasks from the previous
                  version of the portal, which saved data locally. It is not part of the CRM until it is imported.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {canImport ? (
                    <Button onClick={importLegacy} disabled={busy}>
                      {pending === "legacy" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                      Import into the CRM
                    </Button>
                  ) : (
                    <Button variant="secondary" onClick={downloadLegacy}>
                      <Download className="h-4 w-4" /> Download it for an admin
                    </Button>
                  )}
                  <Button variant="ghost" onClick={discardLegacy} disabled={busy}>
                    Remove from this browser
                  </Button>
                </div>
                {!canImport && (
                  <p className="mt-2 text-xs text-slate-500">Only an admin can import data into the CRM.</p>
                )}
              </div>
            </div>
          </Card>
        )}

        <Card className="p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <Database className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">CRM data</h2>
              <p className="text-xs text-slate-500">
                Stored in Supabase{demoCount > 0 ? ` · ${demoCount} fictional demo contacts` : ""}
              </p>
            </div>
          </div>
          <dl className="mt-5 grid grid-cols-3 gap-3 text-center">
            {[
              ["Contacts", contacts.length],
              ["Tasks", tasks.length],
              ["Activities", activities.length],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-slate-50 p-3">
                <dt className="text-xs text-slate-500">{k}</dt>
                <dd className="mt-1 text-xl font-semibold text-slate-900">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={exportJSON} disabled={busy}>
              <Download className="h-4 w-4" /> Export backup
            </Button>
            {canImport && (
              <>
                <Button variant="secondary" onClick={() => fileRef.current?.click()} disabled={busy}>
                  {pending === "import" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  Import backup
                </Button>
                <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={importFile} />
              </>
            )}
            {canReset && (
              <Button variant="secondary" onClick={() => setConfirm("reset")} disabled={busy}>
                {pending === "reset" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                Reset demo data
              </Button>
            )}
            {canReset && demoCount > 0 && (
              <Button variant="secondary" onClick={() => setConfirm("remove")} disabled={busy}>
                {pending === "remove" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                Remove demo data
              </Button>
            )}
            {canClear && (
              <Button
                variant="danger"
                onClick={() => {
                  setPhrase("");
                  setClearOpen(true);
                }}
                disabled={busy}
              >
                {pending === "clear" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                Clear all data
              </Button>
            )}
          </div>
          {!(canImport && canReset && canClear) && (
            <p className="mt-3 text-xs text-slate-500">
              Importing, resetting and clearing data are available to admins only.
            </p>
          )}
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">About this portal</h2>
              <p className="text-xs text-slate-500">Single-clinic CRM</p>
            </div>
          </div>
          <ul className="mt-4 list-disc space-y-1.5 pl-5 text-sm text-slate-600">
            <li>Data is stored in the clinic&apos;s Supabase database and shared by all active staff.</li>
            <li>Every change is checked on the server and by database security rules.</li>
            <li>Demo records are fictional and are removed before the clinic goes live.</li>
            <li>Do not enter real patient or medical information.</li>
          </ul>
        </Card>

        <Card className="p-5 lg:col-span-2">
          <h2 className="text-sm font-semibold text-slate-900">Lifecycle stages</h2>
          <p className="text-xs text-slate-500">How contacts progress through the CRM</p>
          <ul className="mt-4 divide-y divide-slate-100">
            {LIFECYCLE_STAGES.map((s, i) => (
              <li key={s} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4">
                <span className="w-6 text-xs font-semibold text-slate-400">{i + 1}</span>
                <span className="sm:w-40">
                  <StageBadge stage={s} />
                </span>
                <span className="flex-1 text-sm text-slate-600">{STAGE_DESCRIPTIONS[s]}</span>
                <span className="text-xs text-slate-400">
                  {contacts.filter((c) => c.stage === s).length} contacts
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <ConfirmDialog
        open={confirm === "reset"}
        onClose={() => setConfirm(null)}
        title="Reset demo data?"
        message="This reloads the fictional sample contacts, tasks and activities. Your real records are not changed."
        confirmLabel="Reset demo data"
        onConfirm={() => {
          if (!canReset) return notify("Only an admin can reset data", "error");
          void run("reset", resetDemoData).then((ok) => ok && notify("Demo data restored"));
        }}
      />
      <ConfirmDialog
        open={confirm === "remove"}
        onClose={() => setConfirm(null)}
        title="Remove demo data?"
        message="This deletes all fictional sample records. Real records are never deleted or changed: if staff added notes or tasks to demo contacts, nothing is removed and you'll be told what to review first."
        confirmLabel="Remove demo data"
        onConfirm={() => {
          if (!canReset) return notify("Only an admin can remove demo data", "error");
          void run("remove", removeDemoData).then((ok) => ok && notify("Demo data removed", "info"));
        }}
      />
      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="Clear ALL CRM data?"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setClearOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={phrase !== CLEAR_ALL_PHRASE || busy}
              onClick={async () => {
                if (!canClear) return notify("Only an admin can clear data", "error");
                const ok = await run("clear", () => clearAllData(phrase));
                if (ok) {
                  setClearOpen(false);
                  notify("All CRM data cleared", "info");
                }
              }}
            >
              Clear everything
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          This permanently deletes <strong>every</strong> contact, note, task and activity, real and demo, for all
          staff. It cannot be undone. Export a backup first.
        </p>
        <label htmlFor="clear-phrase" className="mt-4 block text-sm font-medium text-slate-700">
          Type <span className="font-mono font-semibold">{CLEAR_ALL_PHRASE}</span> to confirm
        </label>
        <input
          id="clear-phrase"
          className={`${inputClass} mt-1.5 font-mono`}
          value={phrase}
          onChange={(e) => setPhrase(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
      </Modal>
    </>
  );
}
