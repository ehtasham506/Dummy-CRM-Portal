import { describe, expect, it } from "vitest";
import { buildBackup } from "../backup";
import { dbErrorMessage, GENERIC_ERROR } from "../errors";
import { activityFromRow, contactFromRow, contactToColumns, groupNotes, staffFromRow, taskFromRow } from "../mappers";
import { backupSchema } from "../schemas";

describe("row mappers", () => {
  it("maps a contact row and coerces numeric strings", () => {
    const c = contactFromRow({
      id: "c1",
      first_name: "Ada",
      last_name: "L",
      email: "a@x.example",
      phone: "",
      company: "",
      job_title: "",
      stage: "Client",
      source: "Referral",
      owner_id: null,
      deal_value: "1234.50" as unknown as number,
      last_contacted_at: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
      is_demo: true,
    });
    expect(c).toMatchObject({ firstName: "Ada", stage: "Client", dealValue: 1234.5, ownerId: null, isDemo: true, notes: [] });
  });

  it("falls back safely on unexpected enum values", () => {
    const t = taskFromRow({
      id: "t",
      title: "x",
      description: "",
      type: "Weird",
      priority: "Urgent",
      due_date: "2026-01-01",
      completed: false,
      completed_at: null,
      contact_id: null,
      created_at: "2026-01-01T00:00:00Z",
    });
    expect(t.type).toBe("To-do");
    expect(t.priority).toBe("Medium");
    expect(activityFromRow({ id: "a", type: "hack", description: "", contact_id: null, created_at: "" }).type).toBe(
      "contact_updated",
    );
    // A role the app doesn't know (e.g. a bad manual edit in the database) is treated as plain staff.
    expect(staffFromRow({ id: "s", full_name: "", email: "e", role: "owner" as never, is_active: true }).role).toBe("staff");
  });

  it("groups notes by contact, newest first", () => {
    const grouped = groupNotes([
      { id: "n1", contact_id: "c1", content: "old", author_id: null, created_at: "2026-01-01T00:00:00Z" },
      { id: "n2", contact_id: "c1", content: "new", author_id: "u", created_at: "2026-02-01T00:00:00Z" },
      { id: "n3", contact_id: "c2", content: "other", author_id: null, created_at: "2026-01-15T00:00:00Z" },
    ]);
    expect(grouped.get("c1")!.map((n) => n.id)).toEqual(["n2", "n1"]);
    expect(grouped.get("c2")).toHaveLength(1);
  });

  it("only writes user-editable contact columns", () => {
    const cols = contactToColumns({
      firstName: "A",
      lastName: "B",
      email: "a@b.example",
      phone: "",
      company: "",
      jobTitle: "",
      stage: "Hot",
      source: "Website",
      ownerId: null,
      dealValue: 0,
    });
    expect(cols).not.toHaveProperty("is_demo");
    expect(cols).not.toHaveProperty("created_by");
    expect(cols).not.toHaveProperty("id");
  });
});

describe("database error messages never leak internals", () => {
  it.each([
    [{ code: "42501", message: 'permission denied for table contacts' }, "You don't have permission to do that."],
    [{ code: "23505", message: 'duplicate key value violates unique constraint "contacts_email_unique_idx"' }, "A contact with this email already exists."],
    [{ code: "23514", message: 'new row violates check constraint "contacts_stage_check"' }, "Some values are not allowed. Check the form and try again."],
    [{ code: "23503", message: "insert or update violates foreign key" }, "A linked record no longer exists. Refresh the page and try again."],
    [{ code: "22023", message: "Confirmation phrase does not match" }, "Confirmation phrase does not match."],
    [
      { code: "P0001", message: "Demo data was not removed: real records are linked to demo contacts (2 notes, 1 tasks, 3 activities)" },
      "Demo data was not removed: real records are linked to demo contacts (2 notes, 1 tasks, 3 activities). Nothing was deleted. Review those records first (an administrator can list them with supabase/setup/review_demo_links.sql).",
    ],
    [{ code: "P0001", message: "Demo data was not removed: real records are linked to demo contacts (2 notes) -- plus injected text" }, GENERIC_ERROR],
    // import_crm_backup() (migration 0006)
    [{ code: "22023", message: "The backup contains duplicate contact ids" }, "The backup contains duplicate contact ids."],
    [
      { code: "22023", message: "A task or activity refers to a contact that is not in the backup" },
      "A task or activity refers to a contact that is not in the backup.",
    ],
    [{ code: "22023", message: "Backups cannot contain admin audit entries" }, "Backups cannot contain admin audit entries."],
    [{ code: "XX000", message: "internal error at /var/lib/postgresql relation public.secret" }, GENERIC_ERROR],
    [null, GENERIC_ERROR],
  ])("%j", (error, expected) => {
    expect(dbErrorMessage(error)).toBe(expected);
  });
});

describe("backup round-trip", () => {
  it("an exported backup passes the import validation, with owners written by name", () => {
    const backup = buildBackup(
      {
        contacts: [
          {
            id: "c1",
            firstName: "Ada",
            lastName: "L",
            email: "ada@x.example",
            phone: "",
            company: "",
            jobTitle: "",
            stage: "Client",
            source: "Referral",
            ownerId: "u1",
            dealValue: 10,
            notes: [{ id: "n1", content: "hi", createdAt: "2026-01-01T00:00:00Z", authorId: "u1" }],
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
            lastContactedAt: null,
            isDemo: true,
          },
        ],
        tasks: [],
        activities: [{ id: "a1", type: "note_added", description: "Note added", contactId: "c1", timestamp: "2026-01-01T00:00:00Z" }],
      },
      [{ id: "u1", fullName: "Dr Smith", email: "s@clinic.example", role: "staff", isActive: true }],
    );
    expect(backup.contacts[0].owner).toBe("Dr Smith");
    expect(backup.contacts[0]).not.toHaveProperty("isDemo");
    expect(backupSchema.safeParse(JSON.parse(JSON.stringify(backup))).success).toBe(true);
  });

  it("exports leave out admin audit entries, so the export can be re-imported", () => {
    const at = "2026-01-01T00:00:00Z";
    const backup = buildBackup(
      {
        contacts: [],
        tasks: [],
        activities: [
          { id: "a1", type: "call_logged", description: "Logged a call", contactId: null, timestamp: at },
          { id: "a2", type: "data_cleared", description: "All CRM data was cleared", contactId: null, timestamp: at },
          { id: "a3", type: "demo_data_reset", description: "Demo data was reset", contactId: null, timestamp: at },
          { id: "a4", type: "data_imported", description: "Backup imported", contactId: null, timestamp: at },
        ],
      },
      [],
    );
    expect(backup.activities.map((a) => a.type)).toEqual(["call_logged"]);
    expect(backupSchema.safeParse(JSON.parse(JSON.stringify(backup))).success).toBe(true);
  });

  it.each(["demo_data_reset", "demo_data_removed", "data_cleared", "data_imported"])(
    "import validation rejects the admin audit type %s",
    (type) => {
      const result = backupSchema.safeParse({
        contacts: [{ firstName: "A" }],
        activities: [{ type, description: "forged", timestamp: "2020-01-01T00:00:00Z" }],
      });
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues[0]?.message).toBe("Backups cannot contain admin audit entries");
    },
  );

  it("import validation still accepts ordinary activity types", () => {
    const result = backupSchema.safeParse({
      contacts: [{ firstName: "A" }],
      activities: [{ type: "note_added", description: "Note added", timestamp: "2020-01-01T00:00:00Z" }],
    });
    expect(result.success).toBe(true);
  });

  it("accepts the OLD localStorage format (owner names, string ids)", () => {
    const legacy = {
      contacts: [
        {
          id: "c_seed01",
          firstName: "Olivia",
          lastName: "Bennett",
          email: "olivia.bennett@northwind-demo.com",
          phone: "(555) 200-1000",
          company: "Northwind",
          jobTitle: "VP",
          stage: "Client",
          source: "Referral",
          owner: "Alex Morgan",
          dealValue: 48000,
          notes: [{ id: "n_seed1", content: "Renewed", createdAt: "2026-01-01T00:00:00.000Z" }],
          createdAt: "2025-05-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          lastContactedAt: null,
        },
      ],
      tasks: [
        {
          id: "t_seed01",
          title: "Send pricing",
          description: "",
          type: "Email",
          priority: "High",
          dueDate: "2026-01-05",
          completed: false,
          contactId: "c_seed01",
          createdAt: "2026-01-01T00:00:00.000Z",
          completedAt: null,
        },
      ],
      activities: [{ id: "a_x", type: "call_logged", description: "Logged", contactId: "c_seed01", timestamp: "2026-01-01T00:00:00.000Z" }],
    };
    expect(backupSchema.safeParse(legacy).success).toBe(true);
  });
});
