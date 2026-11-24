// Database access for the Vercel deployment: drizzle-orm over libsql.
// Turso when TURSO_DATABASE_URL is a libsql:// URL, otherwise a local
// file (doorlist.db next to this module) for dev and tests.
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { copyFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema";

let client: Client | undefined;
let db: LibSQLDatabase<typeof schema> | undefined;

// The bundled seed database can sit in different places depending on the
// host's bundler layout: next to this module in source (server/doorlist.db),
// at the function root, or under server/ next to the function bundle.
// Try each layout and take the first file that exists.
function findBundledDb(dir: string): string | undefined {
  for (const candidate of [
    path.join(dir, "doorlist.db"),
    path.join(dir, "server", "doorlist.db"),
    path.join(dir, "..", "server", "doorlist.db"),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function resolveLocalDbPath(): string {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const bundled = findBundledDb(dir);
  // Serverless (AWS Lambda, which backs both Vercel and Netlify functions)
  // runs the code directory read-only, so a file database cannot be opened
  // there. Use a writable copy in /tmp instead. It is per-instance and
  // ephemeral — a new instance starts again from the bundled seed database
  // — exactly the same limitation the local-file DB has on Vercel. Turso
  // is the persistent option; see DEPLOY_STATUS.md.
  if (process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT) {
    const tmpPath = path.join("/tmp", "doorlist.db");
    if (!existsSync(tmpPath) && bundled) {
      copyFileSync(bundled, tmpPath);
    }
    return tmpPath;
  }
  return bundled ?? path.join(dir, "doorlist.db");
}

export function getClient(): Client {
  if (client) return client;
  const url = process.env.TURSO_DATABASE_URL;
  if (url && url.startsWith("libsql://")) {
    client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  } else {
    client = createClient({ url: `file:${resolveLocalDbPath()}` });
  }
  return client;
}

export function getDb(): LibSQLDatabase<typeof schema> {
  if (!db) db = drizzle(getClient(), { schema });
  return db;
}
