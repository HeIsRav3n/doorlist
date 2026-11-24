// Runs every drizzle/*.sql migration in filename order against the
// database from server/db.ts (Turso when TURSO_DATABASE_URL is set,
// otherwise the local doorlist.db). Applied files are recorded in
// doorlist_migrations, so re-running is safe: only new files run.
// Each file is split on `--> statement-breakpoint` when present,
// otherwise run as a whole file.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getClient } from "../server/db.ts";

const dir = path.dirname(fileURLToPath(import.meta.url));
const drizzleDir = path.join(dir, "..", "drizzle");
const client = getClient();

await client.execute(
  "CREATE TABLE IF NOT EXISTS doorlist_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
);
const applied = new Set(
  (await client.execute("SELECT name FROM doorlist_migrations")).rows.map(
    (r) => r.name,
  ),
);
const files = (await readdir(drizzleDir))
  .filter((f) => f.endsWith(".sql"))
  .sort();

let ran = 0;
for (const file of files) {
  if (applied.has(file)) {
    console.log(`skip ${file} (already applied)`);
    continue;
  }
  const sql = await readFile(path.join(drizzleDir, file), "utf8");
  const statements = sql.includes("--> statement-breakpoint")
    ? sql
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter(Boolean)
    : [sql.trim()];
  for (const stmt of statements) {
    await client.execute(stmt);
  }
  await client.execute({
    sql: "INSERT INTO doorlist_migrations (name, applied_at) VALUES (?, ?)",
    args: [file, Date.now()],
  });
  console.log(`applied ${file} (${statements.length} statement(s))`);
  ran += 1;
}
console.log(`migrate done: ${ran} new, ${files.length - ran} already applied.`);
