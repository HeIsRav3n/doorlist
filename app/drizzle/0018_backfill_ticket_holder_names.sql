-- 2026-11-29: backfill ticket holder names that are only digits.
-- The server used to store the client-supplied holder name verbatim,
-- and a "1" reached it: the live on-chain ticket DL3RYP1WZT stored
-- its buyer's account id as its holder name, so the door scan
-- greeted the holder as "Welcome in, 1". From this migration on,
-- buyTicket names a signed-in buy after the session profile, and
-- checkIn resolves the door greeting from the buyer profile, but
-- tickets already issued keep the wrong stored name unless it is
-- fixed here. Only rows whose holder name is all digits, whose
-- buyer account has a profile with a non-empty display name, are
-- touched; every other ticket is left exactly as it is.
UPDATE tickets
SET holder_name = (
  SELECT display_name
  FROM profiles
  WHERE profiles.account_id = tickets.buyer_account_id
)
WHERE holder_name <> ''
  AND holder_name NOT GLOB '*[^0-9]*'
  AND buyer_account_id IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM profiles
    WHERE profiles.account_id = tickets.buyer_account_id
      AND TRIM(profiles.display_name) <> ''
  );
