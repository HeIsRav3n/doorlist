-- 2026-11-29: real buyTicket idempotency. tickets.idempotency_key
-- holds the client-generated key for one buy intent (a UUID made
-- once per BuyGuard acquisition, reused on a retry of that same
-- intent, never reused for a new buy). A replayed buyTicket with
-- the same key returns the ticket already issued for it instead
-- of inserting a second ticket. The UNIQUE index is the backstop:
-- two concurrent replays cannot both insert, and SQLite lets many
-- NULLs through a UNIQUE index, so old rows and buys without a key
-- are unaffected.
ALTER TABLE tickets ADD COLUMN idempotency_key TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX tickets_idempotency_key_unique ON tickets (idempotency_key);
