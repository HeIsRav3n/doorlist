-- 2026-11-29: multi-session sign in. The sessions table holds one
-- row per signed-in device: a random id, the member account it
-- belongs to, the SHA-256 of its random session token (the token
-- itself is never stored), a plain device label the client sends,
-- and created / last seen times. A second sign in now inserts a
-- new row instead of replacing the single hash on the profile row,
-- so the door phone and the member's own phone stay signed in at
-- the same time. The old profiles.session_token_hash column is
-- left in place and still accepted as a fallback, so a device
-- signed in before this deploy stays signed in until it signs in
-- again and gets a sessions row.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX sessions_account_id_idx ON sessions (account_id);
