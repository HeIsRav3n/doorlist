-- Security audit 2026-11-25: per-device session binding and ticket ownership.
-- profiles.session_token_hash holds the SHA-256 of the random session
-- token issued at sign in / sign up. The token itself is never stored.
-- A caller must present the matching token for any action that acts as
-- the signed in member, so the old shared profiles row can no longer be
-- used by anyone on the internet. tickets.buyer_account_id links a
-- bought ticket to the member who bought it, so listMyTickets can stop
-- returning every ticket code in the database to any caller.
ALTER TABLE profiles ADD COLUMN session_token_hash TEXT;
--> statement-breakpoint
ALTER TABLE tickets ADD COLUMN buyer_account_id INTEGER;
