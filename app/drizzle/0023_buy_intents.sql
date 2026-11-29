-- 2026-11-29 (security fix chain, M2/C4): server-issued buy intents and
-- split share payer binding.
-- buy_intents: startBuyIntent issues one unguessable reference per buy
-- (ticket type + buyer + price), valid 24 hours. buyTicket only accepts
-- a reference issued here — client-chosen keys are refused. Expired rows
-- are pruned when a new intent is issued.
CREATE TABLE buy_intents (
  key TEXT PRIMARY KEY,
  ticket_type_id INTEGER NOT NULL,
  buyer_account_id INTEGER,
  price_tari REAL NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
-- split_shares.paid_by_account_id: the member account that paid this
-- share, so the ticket minted for it is owned by the payer, not by
-- whoever happens to complete the split.
ALTER TABLE split_shares ADD COLUMN paid_by_account_id INTEGER;
