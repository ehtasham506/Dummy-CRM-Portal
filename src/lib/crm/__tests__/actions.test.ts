import { beforeEach, describe, expect, it, vi } from "vitest";
import { can, type AppRole, type Permission } from "@/lib/auth/permissions";
import { createFakeDb, has, op, type RecordedCall, type Responder } from "./fake-db";

/**
 * Server-action tests: authorization, data isolation, validation and CRUD.
 * The session check and the Supabase client are replaced with fakes, so these
 * tests never contact a real database.
 */

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ authorize: mocks.authorize }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

const actions = await import("../actions");

// ---------------------------------------------------------------- fixtures
const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";

const contactRow = (over: Record<string, unknown> = {}) => ({
  id: ID1,
  first_name: "Ada",
  last_name: "Lovelace",
  email: "ada@example-demo.com",
  phone: "",
  company: "",
  job_title: "",
  stage: "Engaged",
  source: "Website",
  owner_id: USER,
  deal_value: "1500.00",
  last_contacted_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  is_demo: false,
  ...over,
});
const taskRow = (over: Record<string, unknown> = {}) => ({
  id: ID2,
  title: "Call back",
  description: "",
  type: "Call",
  priority: "High",
  due_date: "2026-02-01",
  completed: false,
  completed_at: null,
  contact_id: ID1,
  created_at: "2026-01-01T00:00:00Z",
  ...over,
});
const validContact = {
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ADA@Example-Demo.com ",
  phone: "(555) 123-4567",
  company: "Analytical Engines",
  jobTitle: "Mathematician",
  stage: "Engaged",
  source: "Website",
  ownerId: USER,
  dealValue: 1500,
};
const validTask = {
  title: "Call back",
  description: "",
  type: "Call",
  priority: "High",
  dueDate: "2026-02-01",
  contactId: ID1,
};
const validBackup = {
  contacts: [{ id: "c_old_1", firstName: "Old", lastName: "Contact", email: "old@example-demo.com", notes: [] }],
  tasks: [{ title: "Old task", dueDate: "2025-01-01", contactId: "c_old_1" }],
  activities: [],
};

const ok = { data: [], error: null };
const defaultResponder: Responder = (call) => {
  if (call.table === "contacts" && has(call, "insert")) return { data: contactRow(), error: null };
  if (call.table === "contact_notes" && has(call, "insert")) {
    return {
      data: { id: ID2, contact_id: ID1, content: "Hello", author_id: USER, created_at: "2026-01-02T00:00:00Z" },
      error: null,
    };
  }
  if (call.table === "tasks" && (has(call, "insert") || has(call, "update"))) return { data: taskRow(), error: null };
  return ok;
};

let calls: RecordedCall[] = [];
function useDb(responder: Responder = defaultResponder) {
  const fake = createFakeDb(responder);
  calls = fake.calls;
  mocks.createClient.mockResolvedValue(fake.db);
}

/** Mimics the real authorize(): role checked with the same permission table. */
function signInAs(role: AppRole) {
  mocks.authorize.mockImplementation(async (permission?: Permission) =>
    permission && !can(role, permission)
      ? { ok: false, status: 403, error: "You don't have permission to do that." }
      : { ok: true, user: { id: USER, email: "u@clinic.example", fullName: "U", role } },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useDb();
});

// Every action with valid arguments.
const ALL_ACTIONS: [string, () => Promise<{ ok: boolean }>][] = [
  ["loadCRMData", () => actions.loadCRMData()],
  ["createContact", () => actions.createContact(validContact)],
  ["updateContact", () => actions.updateContact(ID1, validContact)],
  ["setContactsStage", () => actions.setContactsStage([ID1], "Hot")],
  ["deleteContacts", () => actions.deleteContacts([ID1])],
  ["addNote", () => actions.addNote(ID1, "Hello")],
  ["deleteNote", () => actions.deleteNote(ID2)],
  ["logInteraction", () => actions.logInteraction(ID1, "call_logged")],
  ["createTask", () => actions.createTask(validTask)],
  ["updateTask", () => actions.updateTask(ID2, validTask)],
  ["setTaskCompleted", () => actions.setTaskCompleted(ID2, true)],
  ["deleteTask", () => actions.deleteTask(ID2)],
  ["resetDemoData", () => actions.resetDemoData()],
  ["removeDemoData", () => actions.removeDemoData()],
  ["clearAllData", () => actions.clearAllData("DELETE ALL CRM DATA")],
  ["importBackup", () => actions.importBackup(validBackup)],
];

// ===========================================================================
describe("data isolation: no access without an active session", () => {
  it.each(ALL_ACTIONS)("%s refuses a signed-out caller and never touches the database", async (_name, run) => {
    mocks.authorize.mockResolvedValue({ ok: false, status: 401, error: "Your session has expired. Please sign in again." });
    const result = await run();
    expect(result.ok).toBe(false);
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it.each(ALL_ACTIONS)("%s refuses an inactive account", async (_name, run) => {
    mocks.authorize.mockResolvedValue({ ok: false, status: 403, error: "Your account is not active." });
    const result = await run();
    expect(result).toEqual({ ok: false, error: "Your account is not active." });
    expect(calls).toHaveLength(0);
  });
});

// ===========================================================================
describe("role-based permissions are enforced on the server", () => {
  const ADMIN_ONLY: [string, Permission, () => Promise<{ ok: boolean }>][] = [
    ["deleteContacts", "contacts.delete", () => actions.deleteContacts([ID1, ID2])],
    ["deleteTask", "tasks.delete", () => actions.deleteTask(ID2)],
    ["resetDemoData", "data.reset", () => actions.resetDemoData()],
    ["removeDemoData", "data.reset", () => actions.removeDemoData()],
    ["clearAllData", "data.clear", () => actions.clearAllData("DELETE ALL CRM DATA")],
    ["importBackup", "data.import", () => actions.importBackup(validBackup)],
  ];

  it.each(ADMIN_ONLY)("staff cannot call %s (checks %s)", async (_name, permission, run) => {
    signInAs("staff");
    const result = await run();
    expect(mocks.authorize).toHaveBeenCalledWith(permission);
    expect(result).toEqual({ ok: false, error: "You don't have permission to do that." });
    expect(calls).toHaveLength(0);
  });

  it.each(ADMIN_ONLY)("admin may call %s", async (_name, permission, run) => {
    signInAs("admin");
    useDb((call) => {
      if (call.table === "contacts" && has(call, "delete")) return { data: [{ id: ID1 }, { id: ID2 }], error: null };
      if (call.table === "tasks" && has(call, "delete")) return { data: [{ id: ID2 }], error: null };
      if (call.rpc === "import_crm_backup") {
        return { data: { contacts: 1, skipped: 0, notes: 0, tasks: 1, activities: 0 }, error: null };
      }
      return ok;
    });
    const result = await run();
    expect(mocks.authorize).toHaveBeenCalledWith(permission);
    expect(result.ok).toBe(true);
  });

  it.each([
    ["createContact", () => actions.createContact(validContact)],
    ["updateContact", () => actions.updateContact(ID1, validContact)],
    ["setContactsStage", () => actions.setContactsStage([ID1, ID2], "Client")],
    ["addNote", () => actions.addNote(ID1, "Hello")],
    ["createTask", () => actions.createTask(validTask)],
    ["setTaskCompleted", () => actions.setTaskCompleted(ID2, true)],
  ] as const)("staff may %s (no admin permission required)", async (_name, run) => {
    signInAs("staff");
    useDb((call) => {
      if (call.table === "contacts" && has(call, "update")) {
        return { data: op(call, "maybeSingle") ? contactRow() : [contactRow(), contactRow({ id: ID2 })], error: null };
      }
      return defaultResponder(call);
    });
    const result = await run();
    expect(mocks.authorize).toHaveBeenCalledWith(undefined);
    expect(result.ok).toBe(true);
  });
});

// ===========================================================================
describe("Row Level Security outcomes are never reported as success", () => {
  beforeEach(() => signInAs("admin"));

  it("deleteContacts fails if the database deleted nothing", async () => {
    useDb((call) => (call.table === "contacts" && has(call, "delete") ? { data: [], error: null } : ok));
    expect(await actions.deleteContacts([ID1])).toEqual({ ok: false, error: "You don't have permission to do that." });
  });

  it("deleteContacts warns when only some rows were deleted", async () => {
    useDb((call) => (call.table === "contacts" && has(call, "delete") ? { data: [{ id: ID1 }], error: null } : ok));
    const result = await actions.deleteContacts([ID1, ID2]);
    expect(result.ok && result.data.deletedIds).toEqual([ID1]);
    expect(result.ok && result.warning).toMatch(/1 contact\(s\) could not be deleted/);
  });

  it("deleteNote explains that staff can only delete their own notes", async () => {
    signInAs("staff");
    useDb((call) => (call.table === "contact_notes" && has(call, "delete") ? { data: [], error: null } : ok));
    expect(await actions.deleteNote(ID2)).toEqual({ ok: false, error: "You can only delete notes you wrote." });
  });

  it("updateContact fails when RLS hides the row", async () => {
    useDb((call) => (call.table === "contacts" && has(call, "update") ? { data: null, error: null } : ok));
    const result = await actions.updateContact(ID1, validContact);
    expect(result.ok).toBe(false);
  });

  it("a database permission error becomes a safe message", async () => {
    useDb(() => ({ data: null, error: { code: "42501", message: 'new row violates row-level security policy for table "contacts"' } }));
    expect(await actions.createContact(validContact)).toEqual({ ok: false, error: "You don't have permission to do that." });
  });
});

// ===========================================================================
describe("input validation (untrusted network input)", () => {
  beforeEach(() => signInAs("admin"));

  it.each([
    ["missing first name", { ...validContact, firstName: "  " }],
    ["missing last name", { ...validContact, lastName: "" }],
    ["invalid email", { ...validContact, email: "not-an-email" }],
    ["invalid phone", { ...validContact, phone: "call me" }],
    ["unknown stage", { ...validContact, stage: "VIP" }],
    ["unknown source", { ...validContact, source: "Billboard" }],
    ["negative deal value", { ...validContact, dealValue: -1 }],
    ["non-numeric deal value", { ...validContact, dealValue: "100" }],
    ["owner is not an id", { ...validContact, ownerId: "Alex Morgan" }],
    ["first name too long", { ...validContact, firstName: "x".repeat(101) }],
    ["not an object", "DROP TABLE contacts"],
  ])("createContact rejects %s without writing", async (_label, input) => {
    const result = await actions.createContact(input);
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("strips server-controlled fields smuggled into the input", async () => {
    await actions.createContact({
      ...validContact,
      id: ID2,
      is_demo: true,
      isDemo: true,
      created_by: ID2,
      createdBy: ID2,
      created_at: "2000-01-01",
    });
    const insert = op(calls.find((c) => c.table === "contacts"), "insert")!.args[0] as Record<string, unknown>;
    expect(Object.keys(insert).sort()).toEqual(
      ["company", "deal_value", "email", "first_name", "job_title", "last_name", "owner_id", "phone", "source", "stage"].sort(),
    );
    expect(insert.email).toBe("ada@example-demo.com"); // normalised
  });

  it.each([
    ["bad id", () => actions.updateContact("1 OR 1=1", validContact)],
    ["bad ids", () => actions.setContactsStage(["abc"], "Hot")],
    ["empty selection", () => actions.setContactsStage([], "Hot")],
    ["too many ids", () => actions.deleteContacts(Array.from({ length: 501 }, () => ID1))],
    ["bad stage", () => actions.setContactsStage([ID1], "Deleted")],
    ["empty note", () => actions.addNote(ID1, "   ")],
    ["huge note", () => actions.addNote(ID1, "x".repeat(5001))],
    ["bad interaction", () => actions.logInteraction(ID1, "sms_sent")],
    ["impossible due date", () => actions.createTask({ ...validTask, dueDate: "2026-02-30" })],
    ["bad task type", () => actions.createTask({ ...validTask, type: "Party" })],
    ["non-boolean completed", () => actions.setTaskCompleted(ID2, "yes")],
    ["wrong clear phrase", () => actions.clearAllData("delete all crm data")],
    ["missing clear phrase", () => actions.clearAllData(undefined)],
    ["invalid backup", () => actions.importBackup({ contacts: "nope" })],
    ["backup with invalid stage", () => actions.importBackup({ contacts: [{ firstName: "A", stage: "VIP" }] })],
    ["empty backup", () => actions.importBackup({ contacts: [], tasks: [] })],
  ])("rejects %s without writing", async (_label, run) => {
    const result = await run();
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("import sends only known backup fields to the database", async () => {
    useDb((call) =>
      call.rpc === "import_crm_backup"
        ? { data: { contacts: 1, skipped: 0, notes: 0, tasks: 1, activities: 0 }, error: null }
        : ok,
    );
    await actions.importBackup({
      ...validBackup,
      contacts: [{ ...validBackup.contacts[0], isDemo: true, createdBy: ID2, is_demo: true }],
    });
    const rpc = calls.find((c) => c.rpc === "import_crm_backup")!;
    const contact = (rpc.rpcArgs as { p_payload: { contacts: Record<string, unknown>[] } }).p_payload.contacts[0];
    expect(contact).not.toHaveProperty("isDemo");
    expect(contact).not.toHaveProperty("is_demo");
    expect(contact).not.toHaveProperty("createdBy");
  });
});

// ===========================================================================
describe("CRUD operations", () => {
  beforeEach(() => signInAs("staff"));

  it("createContact inserts the contact and its initial note, then refreshes activity", async () => {
    const result = await actions.createContact({ ...validContact, initialNote: "Met at expo" });
    expect(result.ok).toBe(true);
    const tables = calls.map((c) => c.table);
    expect(tables).toEqual(["contacts", "contact_notes", "activities"]);
    expect(op(calls[1], "insert")!.args[0]).toEqual({ contact_id: ID1, content: "Met at expo" });
    if (result.ok) {
      expect(result.data.contact).toMatchObject({ id: ID1, firstName: "Ada", dealValue: 1500, ownerId: USER });
      expect(result.data.contact.notes).toHaveLength(1);
    }
  });

  it("createContact reports a duplicate email clearly", async () => {
    useDb((call) =>
      call.table === "contacts"
        ? { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "contacts_email_unique_idx"' } }
        : ok,
    );
    expect(await actions.createContact(validContact)).toEqual({ ok: false, error: "A contact with this email already exists." });
  });

  it("setContactsStage updates only the stage, for exactly the given ids", async () => {
    useDb((call) => (call.table === "contacts" ? { data: [contactRow({ stage: "Client" })], error: null } : ok));
    await actions.setContactsStage([ID1, ID2], "Client");
    const update = calls.find((c) => c.table === "contacts")!;
    expect(op(update, "update")!.args[0]).toEqual({ stage: "Client" });
    expect(op(update, "in")!.args).toEqual(["id", [ID1, ID2]]);
  });

  it("logInteraction calls the database function with validated arguments", async () => {
    await actions.logInteraction(ID1, "meeting_held");
    const rpc = calls.find((c) => c.rpc)!;
    expect(rpc.rpc).toBe("log_interaction");
    expect(rpc.rpcArgs).toEqual({ p_contact_id: ID1, p_type: "meeting_held" });
  });

  it("setTaskCompleted sends only the completed flag (completed_at is set by the database)", async () => {
    await actions.setTaskCompleted(ID2, true);
    const update = calls.find((c) => c.table === "tasks")!;
    expect(op(update, "update")!.args[0]).toEqual({ completed: true });
    expect(op(update, "eq")!.args).toEqual(["id", ID2]);
  });

  it("updateTask maps fields to database columns", async () => {
    await actions.updateTask(ID2, { ...validTask, title: "  Follow up  " });
    const update = calls.find((c) => c.table === "tasks")!;
    expect(op(update, "update")!.args[0]).toEqual({
      title: "Follow up",
      description: "",
      type: "Call",
      priority: "High",
      due_date: "2026-02-01",
      contact_id: ID1,
    });
  });

  it("admin clearAllData passes the typed confirmation to the database function", async () => {
    signInAs("admin");
    await actions.clearAllData("DELETE ALL CRM DATA");
    expect(calls.find((c) => c.rpc)!.rpcArgs).toEqual({ p_confirm: "DELETE ALL CRM DATA" });
  });

  it("loadCRMData reads past Supabase's 1,000-row page limit", async () => {
    let contactPage = 0;
    useDb((call) => {
      if (call.table === "contacts") {
        contactPage++;
        const size = contactPage === 1 ? 1000 : 5;
        return { data: Array.from({ length: size }, (_, i) => contactRow({ id: `${contactPage}-${i}` })), error: null };
      }
      return ok;
    });
    const result = await actions.loadCRMData();
    expect(result.ok && result.data.contacts).toHaveLength(1005);
    const ranges = calls.filter((c) => c.table === "contacts").map((c) => op(c, "range")!.args);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("a removed demo function (after handover) gives a clear message", async () => {
    signInAs("admin");
    useDb((call) => (call.rpc ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } } : ok));
    const result = await actions.resetDemoData();
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/removed at handover/);
  });
});
