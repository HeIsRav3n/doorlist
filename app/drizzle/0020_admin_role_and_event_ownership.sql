-- 2026-11-29 (security fix chain, H2/C5): organiser/admin role and event
-- ownership, so saveTariConfig and organiser actions stop being "any
-- signed-in member".
-- accounts.role: 'member' by default, 'admin' for the founding organiser
-- account (id 1, RAV3N — the only account on this single-operator
-- deployment, and the account that created the demo event and published
-- the template). Future admins are promoted by an existing admin; there
-- is no self-promotion path.
ALTER TABLE accounts ADD COLUMN role TEXT NOT NULL DEFAULT 'member';
--> statement-breakpoint
UPDATE accounts SET role = 'admin' WHERE id = 1;
--> statement-breakpoint
-- events.created_by_account_id: the member who created the event.
-- events.component_address: the on-chain component for this event, empty
-- for app-only events. buyTicket refuses app-record tickets for an event
-- whose component is set (C5). Backfill: the live demo event is the one
-- whose component is saved in tari_config.
ALTER TABLE events ADD COLUMN created_by_account_id INTEGER;
--> statement-breakpoint
ALTER TABLE events ADD COLUMN component_address TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
UPDATE events
SET component_address = (SELECT component_address FROM tari_config WHERE id = 1)
WHERE title = 'Doorlist Live Demo - First Door';
