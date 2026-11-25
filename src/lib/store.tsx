"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as api from "./crm/actions";
import type { ActionResult, ImportCounts } from "./crm/errors";
import type { CRMSnapshot } from "./crm/queries";
import type {
  Activity,
  Contact,
  ContactInput,
  LifecycleStage,
  StaffMember,
  Task,
  TaskInput,
} from "./types";
import { uid } from "./utils";

/**
 * Client-side CRM state.
 *
 * SOURCE OF TRUTH: Supabase Postgres. The (crm) layout loads a snapshot on
 * the server; every change goes through a server action (src/lib/crm/actions.ts)
 * that re-checks the user's permissions, and the database applies RLS.
 * Nothing is stored in localStorage any more.
 *
 * Stage changes and task check-offs update the screen instantly and roll back
 * if the server refuses; other changes wait for the server's answer.
 */

export interface Toast {
  id: string;
  message: string;
  tone: "success" | "error" | "info";
}

interface CRMContextValue {
  contacts: Contact[];
  tasks: Task[];
  activities: Activity[];
  staff: StaffMember[];
  /** True once data has loaded successfully. */
  ready: boolean;
  loadError: string | null;
  refreshing: boolean;
  refresh: () => Promise<void>;
  getContact: (id: string) => Contact | undefined;
  getStaffName: (id: string | null) => string;
  addContact: (input: ContactInput) => Promise<Contact | null>;
  updateContact: (id: string, input: ContactInput) => Promise<boolean>;
  deleteContact: (id: string) => Promise<boolean>;
  deleteContacts: (ids: string[]) => Promise<boolean>;
  setStage: (id: string, stage: LifecycleStage) => Promise<boolean>;
  setStages: (ids: string[], stage: LifecycleStage) => Promise<boolean>;
  addNote: (contactId: string, content: string) => Promise<boolean>;
  deleteNote: (contactId: string, noteId: string) => Promise<boolean>;
  logInteraction: (contactId: string, type: "email_sent" | "call_logged" | "meeting_held") => Promise<boolean>;
  addTask: (input: TaskInput) => Promise<boolean>;
  updateTask: (id: string, input: TaskInput) => Promise<boolean>;
  toggleTask: (id: string) => Promise<boolean>;
  deleteTask: (id: string) => Promise<boolean>;
  resetDemoData: () => Promise<boolean>;
  removeDemoData: () => Promise<boolean>;
  clearAllData: (confirmation: string) => Promise<boolean>;
  importData: (payload: unknown) => Promise<ImportCounts | null>;
  toasts: Toast[];
  notify: (message: string, tone?: Toast["tone"]) => void;
  dismissToast: (id: string) => void;
}

const CRMContext = createContext<CRMContextValue | null>(null);

const EMPTY: CRMSnapshot = { contacts: [], tasks: [], activities: [], staff: [] };
/** Re-sync with the database when the tab regains focus (other staff may have made changes). */
const FOCUS_REFRESH_MS = 60_000;

export function CRMProvider({
  initialData,
  initialError,
  children,
}: {
  initialData: CRMSnapshot | null;
  initialError?: string | null;
  children: ReactNode;
}) {
  const [data, setData] = useState<CRMSnapshot>(initialData ?? EMPTY);
  const [ready, setReady] = useState(initialData !== null);
  const [loadError, setLoadError] = useState<string | null>(initialData ? null : (initialError ?? "Could not load CRM data."));
  const [refreshing, setRefreshing] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const lastSync = useRef(Date.now());
  const dataRef = useRef(data);
  dataRef.current = data;

  // ---------------------------------------------------------------- toasts
  const dismissToast = useCallback((id: string) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const notify = useCallback(
    (message: string, tone: Toast["tone"] = "success") => {
      const id = uid("toast");
      setToasts((t) => [...t, { id, message, tone }]);
      setTimeout(() => dismissToast(id), tone === "error" ? 6000 : 3200);
    },
    [dismissToast],
  );

  /** Show the server's error/warning; return the payload on success. */
  const settle = useCallback(
    <T,>(result: ActionResult<T>): T | null => {
      if (!result.ok) {
        notify(result.error, "error");
        return null;
      }
      if (result.warning) notify(result.warning, "info");
      return result.data;
    },
    [notify],
  );

  /** Network failures (offline, server down) surface as a toast, not a crash. */
  const call = useCallback(
    async <T,>(fn: () => Promise<ActionResult<T>>): Promise<T | null> => {
      try {
        return settle(await fn());
      } catch {
        notify("Couldn't reach the server. Check your connection and try again.", "error");
        return null;
      }
    },
    [notify, settle],
  );

  const applySnapshot = useCallback((snapshot: CRMSnapshot) => {
    setData(snapshot);
    setReady(true);
    setLoadError(null);
    lastSync.current = Date.now();
  }, []);

  const setActivities = (activities: Activity[]) => setData((d) => ({ ...d, activities }));

  // ---------------------------------------------------------------- refresh
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const result = await api.loadCRMData();
      if (result.ok) applySnapshot(result.data);
      else if (!dataRef.current.contacts.length) setLoadError(result.error);
      else notify(result.error, "error");
    } catch {
      if (!ready) setLoadError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setRefreshing(false);
    }
  }, [applySnapshot, notify, ready]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastSync.current > FOCUS_REFRESH_MS) {
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  // ---------------------------------------------------------------- lookups
  const getContact = useCallback((id: string) => data.contacts.find((c) => c.id === id), [data.contacts]);

  const getStaffName = useCallback(
    (id: string | null) => {
      if (!id) return "Unassigned";
      const member = data.staff.find((s) => s.id === id);
      if (!member) return "Former staff member";
      return member.fullName.trim() || member.email;
    },
    [data.staff],
  );

  // ---------------------------------------------------------------- contacts
  const replaceContacts = (updated: Contact[]) =>
    setData((d) => {
      const byId = new Map(updated.map((c) => [c.id, c]));
      return {
        ...d,
        // keep the notes we already have; the server returns contact fields only
        contacts: d.contacts.map((c) => (byId.has(c.id) ? { ...byId.get(c.id)!, notes: c.notes } : c)),
      };
    });

  const addContact = useCallback(
    async (input: ContactInput) => {
      const res = await call(() => api.createContact(input));
      if (!res) return null;
      setData((d) => ({ ...d, contacts: [res.contact, ...d.contacts], activities: res.activities }));
      return res.contact;
    },
    [call],
  );

  const updateContact = useCallback(
    async (id: string, input: ContactInput) => {
      const { initialNote: _ignored, ...fields } = input;
      const res = await call(() => api.updateContact(id, fields));
      if (!res) return false;
      replaceContacts([res.contact]);
      setActivities(res.activities);
      return true;
    },
    [call],
  );

  const deleteContacts = useCallback(
    async (ids: string[]) => {
      const res = await call(() => api.deleteContacts(ids));
      if (!res) return false;
      const gone = new Set(res.deletedIds);
      setData((d) => ({
        ...d,
        contacts: d.contacts.filter((c) => !gone.has(c.id)),
        tasks: d.tasks.map((t) => (t.contactId && gone.has(t.contactId) ? { ...t, contactId: null } : t)),
        activities: res.activities,
      }));
      return true;
    },
    [call],
  );

  const deleteContact = useCallback((id: string) => deleteContacts([id]), [deleteContacts]);

  const setStages = useCallback(
    async (ids: string[], stage: LifecycleStage) => {
      const before = dataRef.current.contacts;
      const changing = new Set(ids.filter((id) => before.find((c) => c.id === id)?.stage !== stage));
      if (changing.size === 0) return true;
      // optimistic
      setData((d) => ({ ...d, contacts: d.contacts.map((c) => (changing.has(c.id) ? { ...c, stage } : c)) }));
      const res = await call(() => api.setContactsStage([...changing], stage));
      if (!res) {
        const original = new Map(before.map((c) => [c.id, c.stage]));
        setData((d) => ({
          ...d,
          contacts: d.contacts.map((c) => (changing.has(c.id) ? { ...c, stage: original.get(c.id) ?? c.stage } : c)),
        }));
        return false;
      }
      replaceContacts(res.contacts);
      setActivities(res.activities);
      return true;
    },
    [call],
  );

  const setStage = useCallback((id: string, stage: LifecycleStage) => setStages([id], stage), [setStages]);

  // ---------------------------------------------------------------- notes
  const addNote = useCallback(
    async (contactId: string, content: string) => {
      const res = await call(() => api.addNote(contactId, content));
      if (!res) return false;
      setData((d) => ({
        ...d,
        contacts: d.contacts.map((c) => (c.id === contactId ? { ...c, notes: [res.note, ...c.notes] } : c)),
        activities: res.activities,
      }));
      return true;
    },
    [call],
  );

  const deleteNote = useCallback(
    async (contactId: string, noteId: string) => {
      const res = await call(() => api.deleteNote(noteId));
      if (!res) return false;
      setData((d) => ({
        ...d,
        contacts: d.contacts.map((c) =>
          c.id === contactId ? { ...c, notes: c.notes.filter((n) => n.id !== noteId) } : c,
        ),
      }));
      return true;
    },
    [call],
  );

  const logInteraction = useCallback(
    async (contactId: string, type: "email_sent" | "call_logged" | "meeting_held") => {
      const res = await call(() => api.logInteraction(contactId, type));
      if (!res) return false;
      setData((d) => ({
        ...d,
        contacts: d.contacts.map((c) => (c.id === contactId ? { ...c, lastContactedAt: res.lastContactedAt } : c)),
        activities: res.activities,
      }));
      return true;
    },
    [call],
  );

  // ---------------------------------------------------------------- tasks
  const replaceTask = (task: Task) =>
    setData((d) => ({ ...d, tasks: d.tasks.map((t) => (t.id === task.id ? task : t)) }));

  const addTask = useCallback(
    async (input: TaskInput) => {
      const res = await call(() => api.createTask(input));
      if (!res) return false;
      setData((d) => ({ ...d, tasks: [res.task, ...d.tasks], activities: res.activities }));
      return true;
    },
    [call],
  );

  const updateTask = useCallback(
    async (id: string, input: TaskInput) => {
      const res = await call(() => api.updateTask(id, input));
      if (!res) return false;
      replaceTask(res.task);
      return true;
    },
    [call],
  );

  const toggleTask = useCallback(
    async (id: string) => {
      const task = dataRef.current.tasks.find((t) => t.id === id);
      if (!task) return false;
      const completed = !task.completed;
      replaceTask({ ...task, completed, completedAt: completed ? new Date().toISOString() : null }); // optimistic
      const res = await call(() => api.setTaskCompleted(id, completed));
      if (!res) {
        replaceTask(task); // roll back
        return false;
      }
      replaceTask(res.task);
      setActivities(res.activities);
      return true;
    },
    [call],
  );

  const deleteTask = useCallback(
    async (id: string) => {
      const res = await call(() => api.deleteTask(id));
      if (!res) return false;
      setData((d) => ({ ...d, tasks: d.tasks.filter((t) => t.id !== id), activities: res.activities }));
      return true;
    },
    [call],
  );

  // ---------------------------------------------------------------- admin tools
  const runSnapshotAction = useCallback(
    async (fn: () => Promise<ActionResult<CRMSnapshot>>) => {
      const res = await call(fn);
      if (!res) return false;
      applySnapshot(res);
      return true;
    },
    [applySnapshot, call],
  );

  const resetDemoData = useCallback(() => runSnapshotAction(api.resetDemoData), [runSnapshotAction]);
  const removeDemoData = useCallback(() => runSnapshotAction(api.removeDemoData), [runSnapshotAction]);
  const clearAllData = useCallback(
    (confirmation: string) => runSnapshotAction(() => api.clearAllData(confirmation)),
    [runSnapshotAction],
  );

  const importData = useCallback(
    async (payload: unknown) => {
      const res = await call(() => api.importBackup(payload));
      if (!res) return null;
      applySnapshot(res.snapshot);
      return res.counts;
    },
    [applySnapshot, call],
  );

  const value = useMemo<CRMContextValue>(
    () => ({
      ...data,
      ready,
      loadError,
      refreshing,
      refresh,
      getContact,
      getStaffName,
      addContact,
      updateContact,
      deleteContact,
      deleteContacts,
      setStage,
      setStages,
      addNote,
      deleteNote,
      logInteraction,
      addTask,
      updateTask,
      toggleTask,
      deleteTask,
      resetDemoData,
      removeDemoData,
      clearAllData,
      importData,
      toasts,
      notify,
      dismissToast,
    }),
    [
      data,
      ready,
      loadError,
      refreshing,
      refresh,
      getContact,
      getStaffName,
      addContact,
      updateContact,
      deleteContact,
      deleteContacts,
      setStage,
      setStages,
      addNote,
      deleteNote,
      logInteraction,
      addTask,
      updateTask,
      toggleTask,
      deleteTask,
      resetDemoData,
      removeDemoData,
      clearAllData,
      importData,
      toasts,
      notify,
      dismissToast,
    ],
  );

  return <CRMContext.Provider value={value}>{children}</CRMContext.Provider>;
}

export function useCRM(): CRMContextValue {
  const ctx = useContext(CRMContext);
  if (!ctx) throw new Error("useCRM must be used within CRMProvider");
  return ctx;
}
