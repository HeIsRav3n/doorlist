// Database access for the Vercel deployment: drizzle-orm over libsql.
// Turso when TURSO_DATABASE_URL is a libsql:// URL, otherwise a local
// file (doorlist.db next to this module) for dev and tests.
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema";

let client: Client | undefined;
let db: LibSQLDatabase<typeof schema> | undefined;

export function getClient(): Client {
  if (client) return client;
  const url = process.env.TURSO_DATABASE_URL;
  if (url && url.startsWith("libsql://")) {
    client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  } else {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    client = createClient({ url: `file:${path.join(dir, "doorlist.db")}` });
  }
  return client;
}

export function getDb(): LibSQLDatabase<typeof schema> {
  if (!db) db = drizzle(getClient(), { schema });
  return db;
}
