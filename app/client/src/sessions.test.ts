import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Multi-session guard: migration 0017, a sessions table, and the
// door phone staying signed in. Source guards only: the behaviour
// is pinned by the server tests in server/tests/core.test.ts.
const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, "App.tsx"), "utf-8");
const server = readFileSync(join(dir, "..", "..", "server", "actions-ported.ts"), "utf-8");
const migration = join(dir, "..", "..", "drizzle", "0017_add_sessions_table.sql");

describe("multi-session", () => {
  it("has a sessions table migration with a token hash and an account index", () => {
    expect(existsSync(migration)).toBe(true);
    const sql = readFileSync(migration, "utf-8");
    expect(sql).toContain("CREATE TABLE sessions");
    expect(sql).toContain("token_hash TEXT NOT NULL UNIQUE");
    expect(sql).toContain("CREATE INDEX sessions_account_id_idx ON sessions (account_id)");
  });

  it("issues a sessions row on sign in and accepts it alongside the legacy hash", () => {
    expect(server).toContain("await db.insert(schema.sessions).values({");
    expect(server).toContain("listMySessions");
    expect(server).toContain("revokeSession");
    expect(server).toContain("findSessionByHash");
  });

  it("signs out only this device, never the shared profile row", () => {
    expect(server).toContain("await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hash))");
    expect(server).toContain("Signs out on this device only");
  });

  it("sends a plain device label on every sign in and sign up", () => {
    expect(src).toContain('deviceLabel: "This phone"');
    const uses = src.match(/deviceLabel: "This phone"/g) ?? [];
    expect(uses.length).toBeGreaterThanOrEqual(4);
  });

  it("shows signed in devices in Settings with a per device sign out", () => {
    expect(src).toContain("Signed in devices");
    expect(src).toContain("These phones stay signed in. Sign out a phone you do not use");
    expect(src).toContain("listMySessions");
    expect(src).toContain("revokeSession");
    expect(src).toContain("This device");
  });

  it("tells the organiser the door phone stays signed in now", () => {
    expect(src).toContain(
      "Your door phone and your own phone can both stay signed in now. Sign the door phone in once and it stays signed in.",
    );
    expect(src).not.toContain("Only one phone stays signed in at a time");
  });
});
