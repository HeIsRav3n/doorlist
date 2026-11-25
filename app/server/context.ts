// Shared server types for the ported Doorlist actions.
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import type * as schema from "./schema";
import type { BlobStore } from "./blobs";

export type Db = LibSQLDatabase<typeof schema>;

// What an action handler receives besides the db and its validated
// input. `viewer` is always null on this deployment: there is no Muse
// runtime stamping callers, so nothing may branch on who is calling.
// `sessionTokenHash` is the SHA-256 of the per-device session token
// the client sends with each call (see requireSessionProfile in
// actions-ported.ts). Null means the caller sent no token and is
// treated as signed out. `invalidateQueries` is a no-op: the Vercel
// client refetches after mutations instead of relying on a server push.
export type ActionContext = {
  blobs: BlobStore;
  invalidateQueries: () => void;
  viewer: null;
  sessionTokenHash?: string | null;
};
