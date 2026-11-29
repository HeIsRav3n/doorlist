-- 2026-11-29 (security fix chain, C1/C2): server-issued wallet-ownership
-- challenges. requestWalletChallenge inserts one row per challenge: the
-- wallet address it was issued for, the random 32-byte challenge (hex),
-- and a 10-minute expiry. The row is deleted when the proof is verified,
-- so a challenge is single use; expired rows are pruned on issue.
CREATE TABLE wallet_challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wallet_address TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX wallet_challenges_address_idx ON wallet_challenges (wallet_address);
--> statement-breakpoint
CREATE UNIQUE INDEX wallet_challenges_challenge_unique ON wallet_challenges (challenge);
