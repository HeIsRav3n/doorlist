// Database error mapping tests: a database failure reaching a member
// must become one plain generic message, never table names, column
// names, SQL text or constraint names. Validation errors keep their
// own plain messages. Run with `npm test` (vitest).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { sql } from "drizzle-orm";
import {
  GENERIC_DB_ERROR,
  isDatabaseError,
  toMemberError,
} from "../errors";
import { dispatchAction } from "../dispatch";

// A fake LibsqlError, the shape @libsql/client throws: a code and a
// message naming the table and constraint.
function fakeLibsqlError(): Error {
  const e = new Error(
    'UNIQUE constraint failed: tickets.idempotency_key, INSERT INTO "tickets" ("id", "idempotency_key") VALUES (?, ?)',
  ) as Error & { code: string; name: string };
  e.name = "LibsqlError";
  e.code = "SQLITE_CONSTRAINT_UNIQUE";
  return e;
}

describe("isDatabaseError", () => {
  test("recognises a LibsqlError by code and name", () => {
    expect(isDatabaseError(fakeLibsqlError())).toBe(true);
  });

  test("recognises a Drizzle-wrapped error through its cause chain", () => {
    const inner = fakeLibsqlError();
    const wrapped = new Error(
      'INSERT INTO "tickets" ("id") VALUES (?)',
    );
    (wrapped as Error & { cause: unknown }).cause = inner;
    expect(isDatabaseError(wrapped)).toBe(true);
  });

  test("recognises a missing table or column", () => {
    expect(isDatabaseError(new Error("no such table: sessions"))).toBe(
      true,
    );
    expect(
      isDatabaseError(new Error("no such column: tickets.foo")),
    ).toBe(true);
  });

  test("does not flag plain validation or handler errors", () => {
    expect(
      isDatabaseError(new Error("That event does not exist.")),
    ).toBe(false);
    expect(isDatabaseError(new Error("Missing action name"))).toBe(
      false,
    );
    expect(isDatabaseError("not an error")).toBe(false);
    expect(isDatabaseError(null)).toBe(false);
  });
});

describe("toMemberError", () => {
  // toMemberError logs the real error server-side by design; silence
  // that log in these tests so the suite output stays readable.
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    spy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    spy.mockRestore();
  });

  test("a stubbed DB failure returns only the generic message", () => {
    const out = toMemberError(fakeLibsqlError());
    expect(out).toBe(GENERIC_DB_ERROR);
    expect(out).not.toContain("tickets");
    expect(out).not.toContain("idempotency_key");
    expect(out).not.toContain("INSERT");
    expect(out).not.toContain("UNIQUE");
  });

  test("a real Drizzle error from the database is mapped the same way", async () => {
    const client = createClient({ url: "file::memory:" });
    const db = drizzle(client, { schema: await import("../schema") });
    let caught: unknown;
    try {
      await db.run(sql`SELECT * FROM does_not_exist_here`);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeDefined();
    const out = toMemberError(caught);
    expect(out).toBe(GENERIC_DB_ERROR);
    expect(out).not.toContain("does_not_exist_here");
    expect(out).not.toContain("SELECT");
    client.close();
  });

  test("a validation error still returns its plain message", () => {
    expect(
      toMemberError(new Error("That event does not exist.")),
    ).toBe("That event does not exist.");
  });

  test("a non-Error becomes the fallback message", () => {
    expect(toMemberError("boom")).toBe("Action failed");
  });
});

describe("dispatchAction error mapping", () => {
  test("a validation failure keeps its plain zod message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await dispatchAction({
      action: "buyTicket",
      args: { eventId: "not-a-number" },
    });
    expect(res.payload).toEqual(
      expect.objectContaining({ ok: false }),
    );
    if (!res.payload.ok) {
      expect(res.payload.error).not.toBe(GENERIC_DB_ERROR);
      expect(res.payload.error.length).toBeGreaterThan(0);
    }
    spy.mockRestore();
  });

  test("an unknown action keeps its plain message", async () => {
    const res = await dispatchAction({
      action: "noSuchAction",
      args: {},
    });
    expect(res.payload).toEqual({
      ok: false,
      error: "Unknown action: noSuchAction",
    });
  });
});
