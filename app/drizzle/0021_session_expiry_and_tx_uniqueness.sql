-- 2026-11-29 (security fix chain, H6/H1/M9): session expiry, on-chain
-- tx uniqueness, wallet-account emails.
-- sessions.expires_at: 30 days after sign-in. Rows created before this
-- migration get created_at + 30 days; new rows always carry an expiry.
-- A NULL expiry is read as created_at + 30 days, so no row is immortal.
ALTER TABLE sessions ADD COLUMN expires_at INTEGER;
--> statement-breakpoint
UPDATE sessions SET expires_at = created_at + 2592000000 WHERE expires_at IS NULL;
--> statement-breakpoint
-- tickets.tx_id: one on-chain buy transaction may back exactly one
-- ticket. A partial unique index (empty string = app ticket, no tx)
-- stops the public demo buy tx replaying for unlimited tickets. The
-- partial form keeps the many "" app-ticket rows legal.
CREATE UNIQUE INDEX tickets_tx_id_unique ON tickets (tx_id) WHERE tx_id <> '';
--> statement-breakpoint
-- accounts.email: wallet accounts have no email, so the old full unique
-- index blocked every wallet signup after the first (M9). The index is
-- now partial: real emails stay unique, empty ones do not collide.
DROP INDEX IF EXISTS accounts_email_unique;
--> statement-breakpoint
CREATE UNIQUE INDEX accounts_email_unique ON accounts (email) WHERE email <> '';
--> statement-breakpoint
-- going.account_id (M8): lets deleteAccount scope its going-row delete
-- to the caller's own rows instead of every member's self-going rows.
-- Old rows keep NULL and are left alone by the scoped delete.
ALTER TABLE going ADD COLUMN account_id INTEGER;
