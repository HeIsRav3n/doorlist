## Holder name: door said "Welcome in, 1" 2026-11-29 (web port only)

Live check-in, 2026-11-29 ~07:57 CST: the user re-scanned the real
on-chain ticket DL3RYP1WZT after the organiser fix and it worked —
Valid, proof of attendance collectible minted, demo checkedIn 0 to 1
— but the welcome line read "Welcome in, 1" instead of RAV3N. The
ticket's stored holderName was literally "1", the buyer's account id.

Root cause, proven from the code: buyTicket stored the
client-supplied holder name verbatim, and a "1" reached the server
that way. checkIn returned the stored name, so the door printed it.

Fix, server only, no client change, no event data change, no template
change:
- buyTicket: when the buyer is signed in (buyerAccountId present),
  the ticket is named after the session profile's displayName; the
  client-supplied value is ignored. Guest buys keep the typed name
  exactly as before. Covers on-chain, wallet-transfer, and
  app-record buys — all go through buyTicket.
- checkIn: the name shown at the door is resolved from the ticket
  buyer's profile displayName when the ticket has a buyerAccountId
  whose profile exists, falling back to the stored holderName
  otherwise. A ticket already issued with a wrong stored name still
  greets its holder by name.
- Migration 0018 (drizzle/0018_backfill_ticket_holder_names.sql):
  backfills existing tickets whose holderName is all digits from
  the display name of their buyer account's profile. Only those
  rows are touched; normal names, guest tickets, and numeric names
  with no matching profile are left alone. Verified first on a
  throwaway DB copy in /tmp (DL3RYP1WZT "1" became RAV3N; "Alex",
  "Guest", and an orphan "7" were untouched).
- Idempotency replay behaviour unchanged: a replay returns the
  stored ticket.

Tests: 190/190 (186 + 4 new server tests: signed-in buy stores the
profile name, guest buy keeps the typed name, checkIn greets by the
profile name despite a stored "1", migration 0018 backfills and
leaves normal names alone). Typecheck and build clean.

Live Turso migration: confirmed only indirectly — the Render build
runs migrate before build, so a successful deploy with health ok
means 0018 applied. The live ticket row cannot be read without a
session, so the user should check Tickets, or re-scan DL3RYP1WZT:
a second scan now says already_used with the right name.

## Door scan: organiser list hid the demo event 2026-11-29 (web port only)

Failed scan, 2026-11-29: the user scanned the real on-chain ticket
DL3RYP1WZT in Organiser door mode on their phone (camera worked, QR
decoded, code shown) and got "Invalid. No live ticket with that code
for this event." The ticket exists: bought on Tari 2026-11-29, tx
f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5,
outcome Commit, demo sold 6, tickets 7.

Root cause, proven from the code: OrganiserTab built myEvents by
filtering events where organiserName equals the signed-in profile's
displayName. The signed-in profile is RAV3N, the demo event
"Doorlist Live Demo - First Door" (event id 1) has organiserName
"Doorlist", and Rooftop Sessions (event id 2) has organiserName
"RAV3N". So myEvents contained only Rooftop, ev defaulted to
Rooftop, and checkIn was called with eventId 2 for a ticket that
belongs to event 1 — hence invalid. The door scan, the QR decode,
and the ticket were all fine. Server checkIn looks the ticket up by
(eventId, code) and returns invalid when no row matches.

Fix, client only, no template change, no event data change, no
server change:
- OrganiserTab: myEvents is now every event on the board for a
  signed-in member (`profile ? events : []`). The server already
  gates organiser actions by session only, with no organiser-name
  check, so showing all events matches the server's access model.
  Signed-out members still see no events. The picker still shows
  when there is more than one event, and the default is the first
  event in list order (the demo, id 1).
- Empty-state copy updated to match: "No events on the board yet.
  Create one from Discover and it appears here."
- Door-mode line made accurate (one-line change): "The event has
  not started on Tari yet, but the scan above still records the
  check in in the app." The scan is an app-ledger check-in and
  checkIn does not block on the epoch.

Tests: 186/186 pass (180 + 6 new: 5 client source guards in
client/src/organiser-events.test.ts, 1 server test in
server/tests/core.test.ts proving DL3RYP1WZT checks in valid against
event 1 and invalid against another event). Typecheck and build clean.

## On-chain buy: deposit the ticket bucket 2026-11-29 (web port only)

Root cause, proven by the live transaction, not a guess: buy attempt
2026-11-29, tx
f9fcec437bde31ba9036571e9fa936f2eab216e6f83a5952243c9f2dbffd6bb0,
epoch 13498, fee 3023 uT, no ticket. ExecutionFailure code
DanglingResources, message "1 dangling buckets remain after
transaction execution". The transaction's own instructions, read
back from the Esmeralda indexer, were withdraw, PutLast key 0, buy
from workspace 0 — the plain path, no stealth. The template's buy
returns (ticket, change): the payment was exactly 10 TARI so the
change bucket is empty and the engine drops it, and the ticket NFT
bucket was left with nowhere to go. A bucket must be deposited
into a vault or it dangles, and the engine rejects the whole
transaction. The buy itself ran; the sale window was open (epoch
13498, saleEnd ~13510).

Fix, client only, no template change (the template's own engine
tests already execute buy + deposit and pass 18/18, see below):
- New builders in client/src/tari-instructions.ts:
  buildPutLastOnWorkspace(key) and buildDepositInstruction(account,
  workspaceId, offset) — the account's "deposit" method with one
  workspace argument.
- Plain path in payOnChainBuyTicket: withdraw, PutLast 0, buy,
  PutLast 1, deposit workspace {id: 1, offset: 0} into the buyer's
  account. Only offset 0, the ticket, is deposited: the change
  bucket (offset 1) is empty — the payment is always exactly the
  face price — so depositing it is unnecessary risk.
- Stealth path (withdrawStealthAndExecute followUpInstructions):
  buy, PutLast 2, deposit workspace {id: 2, offset: 0} into the
  buyer's account, and the account component is now read via
  getConnectedAccountComponent() and added to relatedComponents.
  The buy output is saved at id 2 because ids 0 and 1 are already
  used there. The payment workspace id stays 0: the llms-full
  integration doc says id 1 for withdrawStealthAndExecute while
  the main integration page says id 0 — that conflict is
  unresolved, the live failure was on the plain path, so the
  payment id is left as it is.
- Tests: 6 new (3 in tari-instructions.test.ts for the new
  builders, 3 source guards in buy-ticket.test.ts for both buy
  paths and for no deposit of offset 1). Full suite 180/180,
  typecheck clean, build clean.
- Strongest verification available: the template's Rust engine
  tests were run (cargo test, 18/18 pass), including
  exact_payment_mints_ticket_and_returns_no_change, which executes
  buy at the exact price and deposits the ticket bucket back into
  the buyer's account — the same deposit this client fix now
  performs. No template code was changed.

## Fresh demo event on Tari 2026-11-29 (web port only)

Root cause, proven by the user's live screenshot 2026-11-29
~06:46 CST: an on-chain buy on the demo event failed with
TemplateError "Sale has ended". Transaction
156f7d2232df05a0918c5211e6c0c7fb8826384b3696215962875a55b7f6eac7,
epoch 13497, fee paid 2644 uT, no ticket issued. The demo event
was created 2026-11-25 with sale_end_epoch 13490 and event_epoch
13506, from demoEpochWindow(saleStart) = saleEnd +110, refund
+120, event +126. So the sale ended ~16 epochs (~16 hours)
BEFORE the event starts, and any buy after epoch 13490 is
refused by the template (buy asserts epoch <= sale_end_epoch).
The "Put the demo event on Tari" button is hidden once a
component address is saved, so there was no way in the app to
recover.

Fix, all in client/src/App.tsx plus new client/src/demo-event.ts:
- New `freshDemoEpochWindow(saleStart)` in demo-event.ts: saleEnd
  live + 12, refund live + 13, event live + 14, about a 12-hour
  buy window and an event start about 14 hours out. The long
  window (+110/+120/+126) is unchanged for a first create.
- Live tab now shows a second button even when a component
  address is already saved: "Put a fresh demo event on Tari",
  with the plain line "The first demo event's sale has ended, so
  no more tickets can be bought on Tari from it. This puts a fresh
  one on Tari with a sale that is open now." It reuses the
  existing createDemoEvent machinery (pre-flight, wallet dry run
  with timeout, continue-anyway, runTransactionRequest, saving
  the new component address via savetariconfig), with its own
  continue-anyway path. The new component overwrites the saved
  tari_config componentAddress; the old component
  component_8efa87085e3d61a468b5dc96ea79edfde7e0f3379dfbb859b0fba3bfe7e35cde
  stays on chain, just no longer referenced.
- Door mode now reads the fresh event's start epoch:
  recordDemoEventEpoch(window.event) on a successful create,
  readDemoEventEpoch() in the door mode line (falls back to the
  first event's 13506 before any create on this device), so it
  does not claim the old event has started.
- Buy path verified, not changed: TicketTypeCard reads the
  component address from the saved config
  (configQ.data?.config?.componentAddress), no hardcoded old
  component anywhere, so a buy after the fresh create goes to
  the new event.
- Tests 174/174 (168 + 6 new in client/src/demo-event.test.ts:
  long window unchanged, short window saleEnd live+12 / refund
  +13 / event +14 with saleEnd <= eventEpoch, fallback start
  13506, fresh button renders when a component is saved, buy
  reads the saved config component, first-create button kept),
  typecheck clean, build clean. polish.test.ts now reads the
  window lines from demo-event.ts, where they live.

## Vitest upgrade + DB error mapping 2026-11-29 (web port only)

Two audit follow-ups, the last open ones.
- Vitest 3.2.0 -> 5.1.2 (dev-only, `npm install -D vitest@5.1.2`,
  package.json and package-lock.json updated). No test file needed
  any change for the new version: the full suite passes as-is.
- Database errors no longer reach a member verbatim: new
  server/errors.ts (`isDatabaseError`, `toMemberError`) recognises
  a Libsql/Drizzle error by its SQLITE_ code, Libsql/Drizzle name,
  or message markers (UNIQUE / FOREIGN KEY / no such table or
  column / syntax error) anywhere in the error cause chain, and
  the dispatch catch in server/dispatch.ts now returns the single
  plain line "Something went wrong. Try again." for it, logging
  the real error server-side with console.error. Validation
  errors and the plain-worded handler errors keep their existing
  messages — only DB errors are mapped. Dispatch is the single
  place action errors are returned, so the mapping covers every
  action on every host.
- Tests 168/168 (158 + 10 new in server/tests/errors.test.ts:
  stubbed LibsqlError, a real Drizzle error from an in-memory
  database, a Drizzle-wrapped cause chain, missing table/column,
  validation errors untouched, dispatch validation and unknown
  action paths), typecheck clean, build clean.

## Multi-session sign in 2026-11-29 (web port only)

The door phone and the member's own phone can both stay signed in
now. Before this, a second sign in replaced the single hash on the
profile row and signed the first device out.
- Migration 0017_add_sessions_table.sql: new sessions table (id
  TEXT primary key, account_id INTEGER, token_hash TEXT UNIQUE,
  device_label TEXT, created_at / last_seen_at). Only the SHA-256
  of each random token is stored, never the token itself.
  Migration verified on the local dev database copy (sessions
  table and sessions_account_id_idx present, all 17 migrations
  recorded); live Turso was never touched from here, Render's
  build runs migrate on deploy.
- Sign in / sign up (signInByHandle, signInWithWallet, signUp,
  signUpWithWallet) now insert a sessions row as well as writing
  the legacy profile hash, and take an optional deviceLabel
  ("This phone" from the client, a plain label, never a
  fingerprint). requireSessionProfile and getProfile accept a
  token that matches EITHER the legacy profile hash OR a sessions
  row whose account matches the profile row's account, so a device
  signed in before this deploy stays signed in until it signs in
  again. The account check keeps the old property that a token
  stops working once the shared profile row belongs to another
  member.
- Sign out deletes only this device's sessions row and clears the
  legacy hash only when it matches that device's token, so other
  devices stay signed in and the profile row is no longer deleted
  on sign out. Revoking a session does the same legacy-hash clear
  when the revoked device was the last to sign in. deleteAccount
  deletes all sessions for the account.
- New actions listMySessions and revokeSession, and a "Signed in
  devices" section in Settings (ProfileSheet) listing each device
  with its label, sign in date, a "This device" mark and a per
  device Sign out button. A device signed in before this change
  has no row, so the list says so plainly until it signs in again.
- Door checklist hint now reads: "Your door phone and your own
  phone can both stay signed in now. Sign the door phone in once
  and it stays signed in."
- Tests 158/158 (147 + 5 new server multi-session tests + 6 new
  client sessions tests, plus the stale layman-copy door-hint test
  updated to the new wording), typecheck clean, build clean. The
  revoke test caught a real flaw while it was being written: a
  revoked token that was also the legacy hash stayed valid through
  the fallback, so revokeSession now clears the legacy hash when
  it matches the revoked token.

## buyTicket idempotency key 2026-11-29 (web port only)

Real idempotency, not a flag: the client makes one UUID per buy
intent (newIdempotencyKey in client/src/buy-ticket.ts, once per
BuyGuard acquisition) and reuses it on a retry of that same
intent; a new buy gets a new key. The key rides in buyTicket
args, validated as a string up to 128 chars.
- Migration 0016_add_ticket_idempotency_key.sql: nullable
  idempotency_key TEXT on tickets, plus UNIQUE index
  tickets_idempotency_key_unique. SQLite lets many NULLs through
  a UNIQUE index, so old rows (NULL) and buys without a key are
  unaffected. The migration was applied to a throwaway copy of
  the local database in /tmp first: column and index present,
  a duplicate key rejected with UNIQUE constraint failed, two
  NULL keys accepted. It runs on Render at deploy via the
  existing migrate step; the live Turso database was never
  touched from here.
- Server (actions-ported.ts): a replayed key returns the ticket
  already issued for it, with its stored price, code, tx id and
  network, without re-checking the payment on the indexer and
  without counting against the sold-out limit, so a replay is
  answered even after the type sells out. The replay lookup runs
  before the indexer check and again inside the same transaction
  as the sold-out check and the insert. The UNIQUE index is the
  backstop: if a concurrent replay inserts between the lookup
  and the insert, the failed insert rolls back and the handler
  re-reads and returns the ticket that won. (Drizzle wraps the
  database error, so the catch walks the error-cause chain.)
- Scope: the key is global, not per event or buyer, because a
  UUID minted per intent cannot collide with another member's
  intent — a replayed key always means this same buy.
- Tests 147/147 (140 + 7 new: same key returns the same ticket
  once, different keys buy two tickets, no key behaves as
  before, the UNIQUE index rejects a duplicate and allows many
  NULLs, an on-chain replay needs no second indexer call, a
  replay after sell-out is answered, client key is UUID-shaped
  and the card keeps one key per intent and clears it on
  success). A live race hitting the UNIQUE backstop inside the
  transaction is not covered by a test — races are not
  deterministic in a test — it is covered by the index test plus
  the catch, and the sequential replay tests cover the lookup
  path. Typecheck clean, build clean.

## Upgrade review fixes 2026-11-29 (web port only)

All ten items from the 2026-11-29 upgrade review, in the review's
own order. No data, price, auth or template change; no new visible
words except plain layman rewrites; no hyphens in new visible copy.
1. Buy card: the 25% wallet upsell ("this ticket would cost 7.50")
   is hidden when the buy is on Tari. The charge was already the
   full 10 TARI; only the contradictory line is gone.
2. Organiser checklist: the door hint now says only one phone stays
   signed in at a time, a second sign in signs the first phone out,
   so pick one door phone and sign it in last. Session behaviour
   unchanged.
3. Pay paths: one shared pollTransactionRequest (2s poll, 120s cap)
   for payWithSapientWallet and runTransactionRequest; connect and
   balance reads run under withTimeout (30s, 60s, 120s for the
   approval). A Cancel payment button sets a flag and clears the
   waiting state; buyOnChainOrFail checks the flag before issuing,
   and the wallet transfer path checks it before buy.mutate, so a
   cancelled or timed out payment never issues a ticket.
4. The stop-and-ask app ticket button now goes through the same
   BuyGuard as Buy ticket, and the guard releases on buy settle.
   (Server idempotency key: skipped, it needs a migration. There
   is no idempotency column on tickets and no key/value table to
   store one in, so accepting a key without durable storage would
   be fake idempotency. What it needs: an idempotency_key column
   on tickets plus a drizzle migration, then accept an optional
   idempotencyKey in buyTicket and return the existing ticket on
   replay. The BuyGuard single flight is the mitigation in place.)
5. QR scan: a tick is skipped while a decode is running, and the
   frame is downscaled to 640px wide before jsQR decodes it.
6. Contrast: new --accent-text (#b3271a light, #ff8a7a dark) and
   --lime-text (#4a6a00 light, #c6f24e dark) tokens, all 4.5:1 or
   better on their surfaces; text uses of accent/lime now use
   them. The coral fill and white button text are unchanged.
7. Tap targets: base min-height 2.25rem -> 2.75rem (44px) for
   buttons, inputs and selects. Soon gem hit area enlarged to
   36% by 20% of the figure, same centre, about 42 by 35px at
   the 118px phone size; the visible gem does not move.
8. Layman copy: Discover shows "step" not "epoch"; the Tickets
   paragraph no longer mentions a template, Esmeralda, NFTs or a
   component; door mode says check in on Tari is not ready yet
   because it needs a ticket proof step that is not verified;
   create event messages say "advance check" not "dry run".
9. Hyphens: "on-chain" and "check-in" are gone from visible copy
   (the demo event name is chain data and is untouched). The
   permanently disabled check in button is removed; the honest
   explainer stays.
10. After-demo items, done now: (a) buyTicket verifies a tx id
    against the Esmeralda indexer before marking a ticket paid
    on Tari, failing closed when the indexer cannot be reached;
    (b) check in collectible insert is in the same transaction
    as the guarded update, or idempotent; (c) offline check in
    validates the code exists before queueing; (d) on-chain buy
    only falls back to a real TARI balance, never the first
    balance in the list; (e) index.html no longer sets
    user-scalable=no, so pinch zoom works; (f) see 9 above;
    (g) the demo event window is worked out from the live
    Esmeralda epoch at create time (sale end +110, refund +120,
    event +126 steps), never hard coded. The already created
    demo event (component saved, starts at epoch 13506) is
    untouched.
- Tests: 140/140 (client 72, server 68, including 7 new server
  tests for txId verification, the collectible transaction and
  offline validation, and 1 new client test for a cancelled
  on-chain buy, plus source guards for contrast, tap targets,
  the epoch window, the QR guard and the pay timeouts).
  Typecheck clean, build clean.

## Foot spacing fix 2026-11-27 (web port only)

The Discover foot showed a huge empty gap above the bottom nav:
Powered by Tari floated in the middle of it. Cause: the main
reserved 168px below the footer (nav + Soon peek + gap) and, on
a short page, the page ended there while the fixed nav sat at
the viewport bottom, so the gap was the reserve plus the
unfilled viewport. Fix, client/src/theme.css + App.tsx +
components.tsx comment only: .dl-main-clear is now a flex
column, min-height calc(100dvh - 132px), padding-bottom
safe-area + 96px (nav ~60px + small gap; Powered by Tari sits
centred, far from Soon's left corner, and the last card ends
above his peek once the footer and its gap are counted);
Powered by Tari is now mt-auto pt-6, so it sits at the foot
just above the nav on a short page and 24px below the last
card on a long one. No data, price, auth, on-chain, email or
server change; no new visible words.
- Tests 121/121 (120 + 1 new foot-spacing test), typecheck clean, build clean.

## UI polish pass 2026-11-27 (web port only)

Refinement in Operate mode, impeccable + hallmark floor points only, no
redesign. All in client/src/theme.css + App.tsx, plus new
client/src/polish.test.ts (11 tests). No data, price, auth, on-chain,
email or server change; no new visible words anywhere (the tickets
left pill reuses the exact existing "X left" / "Sold out" strings).
- Browser surfaces: :focus-visible coral ring with offset, ::selection
  plum with cream text, thin themed scrollbar, caret-color coral on
  inputs, .dl-num tabular numerals on prices, epoch/version figures,
  ticket counts, sold counts and organiser stat/vault values.
- Event cards only: desktop hover lift (pointer fine media query),
  translateY(-2px) + soft 0 12px 28px shadow, transform and
  box-shadow only; tap zoom (.dl-zoom) untouched, pressing a hovered
  card keeps both; prefers-reduced-motion switches the lift off.
- Buy ticket card: price text-xl -> text-2xl bold, tickets left is
  now a plum Chip pill with cream text, sold count stays as dim text
  below it. Buy button untouched, same label and place.
- Empty states: one .dl-empty panel (surface, border, 24px radius,
  20px padding) on Discover, Tickets, Friends (was a bare paragraph),
  Map and the Top holders by XP board. Exact existing copy, no new
  words, no icons.
- Live: tabular numerals on epoch/version figures only; pulsing dots
  and layman wording untouched.
- Not changed: 8 second logo sequence, Soon, wordmark, motion timings,
  colour tokens, layout grid, bottom nav.
- Tests 120/120 (109 + 11 new), typecheck clean, build clean,
  headless 390px and 1440px 0px horizontal overflow, no new console
  errors (only the pre-existing sandbox proxy blocks for Fontshare
  and the Tari connector).

## On-chain buy fix 2026-11-25

User: "start fixing to be number 1" — the gap was 0 real on-chain
sales: 5 app-record tickets sold instead of on-chain tickets.
Root cause, two parts. (1) The ticket card decided the buy path from
profile.walletConnected (the wallet LINKED to the account), while the
Live tab's Connect wallet only shared the wallet with the page and
never linked it. A member with a live Sapient session still looked
walletless to the buy box, and the buy silently fell through to an
app record. The Live tab now links the wallet to the account too.
(2) The buy box never asked: with an on-chain event in place and no
linked wallet, it issued an app ticket with no choice at all. Now it
stops and asks: "Connect wallet and buy on Tari" or "Buy an app
ticket instead (not on Tari)".
Found while fixing that: the template's buy asserts the payment is at
least the event's full price, fixed at 10 TARI when the demo event
was created. The 25% wallet discount (7.5 TARI) can never buy through
the template — a 7.5 TARI payment is refused with "Insufficient
payment". On-chain buys therefore pay the full 10 TARI face price,
and the card says so in plain words; the server ledger records the
full price for on-chain buys too. The discount still applies to
wallet transfers and app tickets.
Also fixed: a double tap could start two buys before the button
disabled (BuyGuard, synchronous), and the Buy button stayed live
after a ticket was issued — it now reads "Ticket issued" and stays
disabled. A failed on-chain payment issues nothing and leaves the
ticket unbought with the exact error shown. New client/src/buy-ticket.ts
(decideBuyPath, BuyGuard, buyOnChainOrFail, buyAppTicket) with 12
tests; 1 new server test pins full-price on-chain ledgering. Tests
109/109 (94 + 15 new), typecheck clean, client + server builds clean.

## Discover and Live in plain words 2026-11-25

User: "make it more easy to use, both live & discover. layman style".
Wording + arrangement pass only, no redesign, no data, price, auth,
on-chain or email change.
Discover: greeting keeps "Hi <name>", plus one plain line "Pick an
event, buy a ticket, show the code at the door."; search placeholder
is now "Search for an event, a place, or an area…"; every event card
shows what/when/where, tickets left and price at a glance, plus a big
"Buy ticket" button (or "Sold out" when none are left) — the card
itself is now a div with keyboard support instead of a nested button.
Live: top of the tab is now three plain status lines with green/red
dots — "Doorlist is live on Tari", "Demo event is on Tari" / "Demo
event is not on Tari yet", "Your wallet is connected" / "Your wallet
is not connected". Headings renamed in plain English: "Network
activity" → "What's happening on Tari" (with "This is Tari's live
record. It updates by itself."), "Indexer" → "Tari network",
"Template" → "Doorlist on Tari", "On-chain event" → "Demo event on
Tari", "Sapient wallet" → "Your Tari wallet". Template/component
addresses, publish epoch and fee, indexer version and epoch numbers,
recent transaction hashes and manual lookups now sit behind closed
"Details" / "Advanced" sections. "Create demo event on chain" is now
"Put the demo event on Tari", with "This puts the demo event on Tari.
You approve it in your wallet first, and your wallet shows the fee
before you approve." underneath; the continue-anyway button stays,
with a one-sentence plain explainer. Ticket copy is plain too:
"Paid tickets are real tickets on Tari", and app-record tickets read
"This ticket is saved in Doorlist, not a real ticket on Tari yet."
All controls kept: Refresh, Copy, View on indexer, wallet
connect/disconnect, create, lookups. Tests 94/94 (88 + 6 new
layman-copy tests), typecheck clean, build clean, headless check at
390px and 1440px: 0px overflow on Discover and Live, no new console
errors (only the pre-existing sandbox-proxy blocks for Fontshare and
the Tari connector).

# Doorlist on Vercel — build status (2026-11-24)

## On-chain create dry-run, second blocker: wallet could not reach the indexer 2026-11-25

After the CBOR fix, the wallet's own dry run failed differently:
"Could not reach the Tari indexer at https://ootle-indexer-a.tari.com.
(Failed to fetch)", and on the next tap the request never settled,
leaving the button stuck on "Creating on chain…" for over two minutes.
Nothing was submitted either time. Root cause, in two parts:
(1) the dry run is built, signed and sealed inside the wallet
(Sapient) — the indexer's /transactions/dry-run endpoint only accepts
a signed, sealed envelope, and sealing needs the wallet's private key,
which the server never has. So a faithful execution dry run cannot
move server-side; verified directly against the live Esmeralda
indexer (an unsigned transaction's CBOR is rejected with "Failed to
decode transaction"). (2) The app's dry-run call had no timeout, so
a wallet request that never settles leaves the button disabled
forever, and an indexer-reachability failure was treated the same as
a rejected transaction, blocking the member even though the
transaction itself was never judged.
Fix: new server action dryRunCreateEvent (server/actions-ported.ts)
— a pre-flight, honestly named: from the server that can reach the
indexer it checks the indexer answers, the template is published
there, the account component exists there, the sale window is open
at the current epoch, and the instruction is in the wallet's shape
(validateCreateEventInstruction). Live-verified against the real
Esmeralda indexer: passed, epoch 13402 (the first version failed
its own check because the template lookup used the prefixed
template_ address; the indexer takes bare hex, and the test stub
now 400s a prefixed address). The client (App.tsx createDemoEvent)
now runs the pre-flight first, then the wallet dry run under a
45-second timeout (client/src/dry-run.ts withTimeout +
classifyDryRunError); an indexer-unreachable dry run now offers a
"Continue anyway — Sapient still asks me to approve" button instead
of blocking, while a real rejection still stops. The buy path was
checked and has no dry run and no direct indexer fetch, so it needs
no change. Tests 88/88 (64 + 24 new: 11 client, 13 server),
typecheck clean, build clean. Nothing was submitted on chain; the
user retries the same tap on Render once this deploy lands.

## On-chain create-event dry-run fix 2026-11-25

The "Create demo event on chain" dry run failed before anything was
submitted: "JSON deserialization failed: data did not match any
variant of untagged enum TransactionInput". Root cause, two shape
errors in the instruction the app sent: CallFunction was built as
{ call: { Address: tpl }, function, args } but the wallet reads
{ address (bare 64-hex), function, args }; and the arguments were
raw JSON values (string, number, address string) where the wallet
reads InstructionArg values, i.e. every literal as
{ Literal: "<hex of its CBOR bytes>" }. New client/src/tari-instructions.ts
builds the instructions in the wallet's own shape (CBOR hand encoder:
string = text, integer/Amount = uint, component = tag 128 + 32 bytes,
resource = tag 131 + 32 bytes), and App.tsx uses it for create_event
and for both buy paths (withdraw args are literals now; the stealth
buy references the revealed bucket at workspace id 0, per the
integration docs, not id 1). An otl_ address passed where a component
belongs is now refused with a plain error instead of the cryptic
deserialization message. Verified against the real Rust types:
the exact generated JSON deserializes as
tari_ootle_transaction::Instruction and round-trips identically, its
literals CBOR-decode back to the template's arguments, and the old
payload is rejected. Tests 64/64 (52 + 12 new), typecheck clean,
build clean. Nothing was submitted on chain; the user retries the
same tap on Render once this deploy lands.

## Security audit 2026-11-25 (internal audit, NOT third-party)

Full report: `SECURITY_AUDIT.md`. Fixed 2 Critical + 4 High + 2 Medium
findings: session tokens now gate all 19 signed-in actions (previously
anyone on the internet could call any action as the last signed-in member),
scrypt PIN hashing with 15-min lockout after 5 wrong PINs (was unsalted
SHA-256, unlimited guesses), ticket codes no longer listed to everyone
(`tickets.buyer_account_id`, migration 0015), wallet discount only for the
session holder of that account, email codes rate-limited (3/hour, 60s gap),
buy/claim/check-in races made atomic, security headers on Render + Netlify.
Deps: zod 4.4.3 → 4.6.7 (GHSA-mrhx-c7xc-m3w5), nodemailer 7.0.12 → 10.6.1.
Tests 52/52 (43 + 9 new audit tests), typecheck clean, build clean, live
smoke test of the Render bundle (anonymous calls refused, headers present).
Deploy note: Render build runs `npm run migrate`, which applies 0015 to
Turso. Existing live users are signed out once after deploy (no token hash
on their profile) and sign in again; legacy PIN hashes upgrade to scrypt
on that sign-in. The Muse artifact copy still has the old auth model —
separate builder pass needed if the same fixes are wanted there. Residual
risks (PIN lightweight by design, one concurrent session, no admin role,
in-memory rate limits, no CSP/WAF/monitoring) are listed in the report.

## Render free — entry point added (2026-11-25 ~04:40 CST)

Netlify is out of credits (300/300, reset Dec 24, 2026 — after the Dec 1
Tari deadline) and Vercel is Overdue $40 with only $1.45 of $20 credit
left, so Render free is the $0 route to get new code live. Code prep
only — no Render account/service created yet.

- New `server/render-server.ts`: plain Node http server, no new
  dependencies. Serves dist/ as static files with SPA fallback to
  /index.html, POST /api/actions via the same shared dispatch as the
  Netlify function, GET /healthz returns { ok: true } without touching
  the DB, listens on $PORT / 0.0.0.0. No dispatch, schema, migration
  or email logic changed.
- New `render.yaml` (app root): one free web service, region ohio,
  build `npm install && npm run migrate && npm run seed && npm run
  build && npm run build:server`, start `node dist-server/render-server.mjs`,
  healthCheckPath /healthz. Env vars are sync: false placeholders
  only — no values in the repo: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN,
  BREVO_API_KEY, EMAIL_IMAGE_BASE_URL; EMAIL_FROM is
  officialdoorlist@gmail.com. Gmail SMTP will NOT work on Render
  (ports 25/465/587 blocked); Brevo over HTTPS is first in the
  provider order, so email codes keep working.
- New `build:server` script in package.json: esbuild bundle of the
  server to dist-server/render-server.mjs, with @libsql/client,
  @vercel/blob, nodemailer and resend external (resolved from
  node_modules at runtime, same as the Netlify function).
- Netlify function and netlify.toml untouched. Client api.ts unchanged
  — it already posts to the relative /api/actions path, which the
  Render server serves too.
- Verified locally against a throwaway copy of the local DB (live
  Turso untouched): tests 43/43, typecheck clean, client build
  passes, server bundle builds (901.8 kB). Staging server on port
  4179: GET /healthz { ok: true }, GET / serves the login-gate HTML,
  POST getHealth { accounts 0, events 1, tickets 0, referenceEvents
  15, indexerOk true, 0.56.0, epoch 39423 }, POST listEvents returns
  the demo event, /discover 200 (SPA fallback), /logo-email.png 200.
- Still needed (browser step): Render account sign-up via GitHub,
  create the web service from HeIsRav3n/doorlist (branch main, root
  directory app), set the env vars above. EMAIL_IMAGE_BASE_URL must
  be the Render service URL once it exists, or Brevo emails keep
  pointing logo/Soon images at the Netlify site. The Brevo v3 key
  value was only shown once at creation — if it cannot be retrieved
  from Netlify, create a new v3 key in Brevo.

## Bottom space, Powered by Tari link, indexer strip to Settings (2026-11-24 ~21:30 CST)

- Bottom reserve cut: `.dl-main-clear` was safe-area + 380px desktop / 287px mobile / 264px small (Soon's full standing height); now safe-area + 168px everywhere (bottom nav ~60px + Soon peek ~80px + gap), `.dl-gate-clear` 328/235/212px -> safe-area + 112px. Soon already tucks to his 54px peek when content would sit under him (zoneBlocked) and while scrolling, so the full-height reserve was pure empty space. Verified locally on a throwaway DB copy: main padding-bottom 168px at 390px and 1440px, overflowX 0 on Discover/Tickets/Map/Friends/Live/Organiser, Powered by Tari link bottom gap 168px when scrolled to the foot.
- "Powered by Tari" is now a link: `https://x.com/tari` (Tari's official X, @tari), target _blank, same look.
- IndexerStatusStrip removed from Discover; it now lives in Settings (ProfileSheet) as "Live indexers", same two-short-lines-per-card style, Refresh + checked time, no extra explainer. Its Discover-only error copy ("The board below still works") is now neutral.
- Settings (ProfileSheet) reordered: Avatar studio (nickname, handle, avatar, frame, Save profile) -> Account & wallet -> Soon, one short line, real portrait only (picker removed from Settings) -> Privacy -> Live indexers -> Log out -> Delete account last. Removed the duplicate "Signed in as @handle" line. Every control kept: save, wallet connect/disconnect, Soon tap, privacy toggles, log out, two-step delete.
- Tests 43/43 pass, typecheck clean, build passes.
- NOTE: Netlify free plan is out of credits (300/300 used, production deploys paused) — this push will be Skipped on Netlify until credits reset or the plan is upgraded. The Muse artifact build is the one that goes live now.

## updateEvent action — fix Rooftop Sessions venue and capacity (2026-11-24 ~17:17 CST)

New server action `updateEvent` (Netlify port `server/actions-ported.ts`, Muse app `server/src/actions.ts`): updates an event's venue fields and capacity before any tickets are sold; refuses when the event does not exist or when non-refunded tickets exist. Used to fix event 2, Rooftop Sessions Vol. 1: venue "Chicago Isle, Vegas" / "3354, City Of Lights, Las Vegas" (made up) replaced with the real Skyfall Rooftop Bar & Lounge, W Las Vegas, 3940 S Las Vegas Blvd, Las Vegas, NV 89119, lat 36.09314, lng -115.17762, entrance "64th floor, Skyfall Rooftop Bar & Lounge", venue partner W Las Vegas, capacity 130 -> 30 to match the 30 General tickets. Event 1 (demo) untouched. Tests: 38/38 pass (35 + 3 new updateEvent tests: updates when nothing sold, refuses when sold, refuses when missing), typecheck clean, build passes.

## Brevo email images — hosted URLs, not data URIs (2026-11-24 ~16:42 CST)

Live test to hanuelkija@gmail.com via Brevo succeeded, but the logo
and Soon did not show in Gmail: the Brevo path inlined them as
`data:image/png;base64,...` URIs and Gmail strips data: URIs in HTML
email. Fix (this commit): the two files are now served by the site
itself from its Vite public folder (`public/logo-email.png`,
`public/soon-email.png` — 128x128 / 208x307, 16,785 + 32,905 =
49,690 bytes) and the Brevo path only (`hostedImagesForBrevo` in
`server/actions-ported.ts`) swaps `cid:doorlist-logo` /
`cid:doorlist-soon` for hosted absolute URLs
(`EMAIL_IMAGE_BASE_URL`, default
`https://doorlist-18kn.netlify.app`). Gmail SMTP and Resend keep
their cid attachments unchanged. Note: Vite's root here is this
folder (index.html lives here), so the public folder is `./public/`,
not `client/public/` — files there land at dist root and are served
at `/logo-email.png` and `/soon-email.png`. The public PNGs are
decoded on every build from their committed `.b64` text copies by
`scripts/restore-assets.mjs` (assetDirs now includes `public`), and
`public/*.png` is gitignored like every other decoded asset — a
fresh checkout has only the `.b64` files, same as server/assets.
Verified locally: tests pass, typecheck clean, build passes, dist
contains both PNGs at root, local preview serves them 200
image/png, bundled function with a fake Brevo key fails at Brevo
("Key not found"). Live: unverified until Netlify builds this push
— after it lands, re-test requestEmailCode once to
hanuelkija@gmail.com and check the logo and Soon render in Gmail.
No real email was sent by this change. The Gmail profile picture is
a separate Google account issue and was not touched.

## What is done and verified locally

Port of the Muse Doorlist app (v39) to a standard Vite + Vercel serverless
app, in this directory. Source `~/workspace/ts-spaces/doorlist` untouched.

- Client copied verbatim except `api.ts` (own fetch client to `/api/actions`)
  and `main.tsx` (own QueryClient, plain `#root`). Theme, Soon, logo, wordmark,
  glass buttons unchanged.
- Server: **61 actions** (source has 61 `defineAction` entries, not 62), all
  ported off `@hatch/space-sdk` to `api/actions.ts` (`POST /api/actions`
  `{action, args}` → `{ok:true, data}` / `{ok:false, error}`), Drizzle +
  `@libsql/client` (Turso when `TURSO_DATABASE_URL` is set, local
  `server/doorlist.db` otherwise).
- Tests: `npm test` — **24/24 pass** (vitest). `npm run build` passes,
  `npx tsc --noEmit` passes.
- Migrations: `npm run migrate` — **14/14 applied**. Seed: tari_config 1,
  events 1 (demo, 29 Nov 2026 2pm PST, 10 tickets at 10 / 7.5 TARI),
  ticket_types 1, reference_events 15, accounts 0, tickets 0.
- Local end-to-end (own check, 2026-11-24): gate 200, `getHealth` live
  (indexer 0.56.0, epoch 39373, accounts 0, events 1, tickets 0,
  referenceEvents 15), `getTariConfig` returns network esmeralda and
  template `template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee`,
  `listEvents` returns the demo event, `listReferenceEvents` returns 15.
- Login gate verified rendering at 390px in headless Chromium (client builder),
  0px overflow, no console errors, no failed local assets.

## Behaviour changes vs the Muse original (see server/PORT_NOTES.md)

- Email codes are sent **immediately** by `requestEmailCode` via Resend
  (`RESEND_API_KEY` + `EMAIL_FROM`); without a key it refuses with
  "Email is not configured yet" and never returns the code to a client.
  `fetchPendingEmailCode` always refuses — no Muse agent exists on Vercel.
  Code rules unchanged: hash only in DB, 10 min expiry, 5 tries, single use.
  Branded template (logo + Soon, inline cid) unchanged.
- Avatars: Vercel Blob when `BLOB_READ_WRITE_TOKEN` is set, otherwise the
  photo is stored as a data URL in the profile row.
- `ctx.invalidateQueries` is a no-op; the client refetches via React Query.

## What is NOT done: the deploy itself — blocked by Vercel authorization

`create_project` (with and without `teamId`) returns 403:
"Not authorized: Trying to access resource under scope
`rav3ns-projects-8355849a`. You must re-authenticate to this scope."
The recovery the API names, `authorize_team_access`, is **not** in the
reviewed Vercel tool list available to this agent. No project was created,
no deployment attempted, no URL exists. Do not claim a live Vercel URL
until this is cleared.

## To finish the deploy (needs the user / parent)

1. Approve Vercel team access for scope `rav3ns-projects-8355849a`
   (team `team_7pX6fgrlgC13oTnNoKUH9rbH`) — the authorize link must come
   from the Vercel connection; this agent cannot generate it.
2. Provide secrets (never invent them): `TURSO_DATABASE_URL` +
   `TURSO_AUTH_TOKEN` (or accept the local-file DB will not persist on
   Vercel), `RESEND_API_KEY` (+ `EMAIL_FROM`, default
   officialdoorlist@gmail.com), `BLOB_READ_WRITE_TOKEN` (optional;
   data-URL fallback works without it).
3. Then: create project `doorlist` (framework vite, build `npm run build`,
   output `dist`), set the env vars, deploy this directory, run
   `npm run migrate` + `npm run seed` against the Turso DB, and verify
   the live URL (login gate, one action round-trip, Live tab shows the
   Esmeralda template).
4. Still unverified in this environment (sandbox blocks the hosts):
   Fontshare fonts and the Tari connector (`universe.tari.mw`) load, and
   Sapient wallet connect on a real phone. Verify those on the live URL.

## Retry 2026-11-24 ~12:52 CST (after disconnect/reconnect, personal account requested)
- Vercel status: connected, authenticated as RAV3N iamrav3n / ravnnft@gmail.com, Hobby, billing active.
- Scope is STILL the team: get_auth_user defaultTeamId team_7pX6fgrlgC13oTnNoKUH9rbH, list_teams returns [], list_projects 403, create_project 403 — "Not authorized: Trying to access resource under scope rav3ns-projects-8355849a. You must re-authenticate to this scope."
- Recovery named by the API, authorize_team_access, is STILL not in the reviewed tool list (177 tools; only list_teams/get_team/list_team_members for teams). The reconnect did NOT switch the scope to personal.
- Local re-verification on this retry: npm test 24/24 pass, dist/index.html present, vercel.json vite / npm run build / dist.
- No project created, no deployment attempted, no URL exists. Secrets still missing: TURSO_DATABASE_URL + TURSO_AUTH_TOKEN, RESEND_API_KEY, BLOB_READ_WRITE_TOKEN optional.

## Netlify port — built and verified locally 2026-11-24 ~14:06 CST (Vercel abandoned)

Vercel is dead for this user: the personal account cannot be selected as a
project destination anywhere in Vercel (web import also offers only the
Overdue RAV3N's projects team), and the user cannot pay the $40 invoice.
Netlify was chosen over Cloudflare Pages because it runs Node.js serverless
functions, the same runtime as the Vercel port — Cloudflare Workers would
have needed the libsql driver, Resend SDK and blob storage rewritten for
the Workers runtime. Netlify free tier: 100 GB bandwidth, 125,000 function
requests/month, 300 build minutes/month, no card required.

What changed (all in this directory; the Vercel port still works unchanged):
- `server/dispatch.ts` (new): the 61-action dispatch extracted from
  `api/actions.ts` so Vercel and Netlify share one code path and cannot
  drift. `api/actions.ts` is now a thin Vercel wrapper around it.
- `netlify/functions/actions.mts` (new): modern Netlify default handler
  (Web Request/Response), `export const config = { path: "/api/actions" }`,
  so the API serves at /api/actions with no redirect rule. No new
  dependency (`@netlify/functions` not added).
- `netlify.toml` (new): base `.`, build `npm run migrate && npm run seed
  && npm run build`, publish `dist`, functions `netlify/functions` with
  `node_bundler = "esbuild"`, `external_node_modules =
  ["@libsql/client", "@vercel/blob"]`, `included_files =
  ["server/doorlist.db", "server/assets/**"]`, SPA fallback `/*` →
  `/index.html` (force false, so real asset files are served as-is).
- `server/db.ts`: in a serverless runtime (Lambda env vars present) the
  local file DB is copied to /tmp first, because the code directory is
  read-only; the bundled DB is found by trying `doorlist.db`,
  `server/doorlist.db` and `../server/doorlist.db` relative to the module,
  since bundlers flatten the layout. Turso still takes priority when set.
- `server/actions-ported.ts`: email images are resolved with the same
  candidate search (`assets/`, `server/assets/`, `../server/assets/`),
  so the branded email keeps its logo and Soon on every host.
- `tsconfig.json`: `include` extended to `api/**/*` and
  `netlify/functions/**/*`.

Why `external_node_modules` is required (found by testing, not guessing):
an esbuild ESM bundle that inlines `@libsql/client` fails at import with
`Dynamic require of "path" is not supported` (@neon-rs/load), and inlining
`@vercel/blob` fails the same way via `jose` (`Dynamic require of
"node:buffer"`). With both external, the bundle loads and runs. This is
also what Netlify's docs recommend for native add-ons.

Verified locally 2026-11-24 (no live URL yet — see blockers):
- `npm test` 24/24 pass, `npx tsc --noEmit` clean, `npm run build` passes.
- esbuild bundle of the Netlify function (same externals as netlify.toml)
  invoked with real Request objects under a Lambda env var: getHealth
  ok (database ok, indexer 0.56.0, epoch 39378, accounts 0, events 1,
  tickets 0, referenceEvents 15), getTariConfig returns network esmeralda
  and template
  `template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee`,
  listEvents returns the demo event, listReferenceEvents returns 15,
  requestEmailCode refuses "Email is not configured yet" (no Resend key),
  unknown action / bad JSON / GET 405 all correct, saveTariConfig write
  round-trips on the /tmp copy (bundled DB untouched).
- HTTP end-to-end simulation (dist served + function behind /api/actions):
  GET / 200 with title Doorlist, JS asset 200, POST getHealth ok with
  live indexer, getTariConfig ok, SPA fallback /tickets 200.
- No headless browser is available in this environment, so the 390px
  visual gate check was NOT done here — verify it on the live URL.

What is NOT done: the deploy itself. No Netlify account is connected to
this agent, there is no Netlify connector and no CLI token, and as a
subagent I cannot drive the Netlify web UI. The code is pushed to GitHub
(HeIsRav3n/doorlist, `app/` folder) — see below — and the deploy must be
finished in the browser by the parent agent:
1. Go to https://app.netlify.com, sign in as the user (no team needed;
   a Netlify account can be created free with GitHub/Google, no card).
2. Add new site → Import an existing project → GitHub → HeIsRav3n/doorlist.
3. Base directory: `app`. Build command: `npm run migrate && npm run
   seed && npm run build` (pre-filled from netlify.toml). Publish
   directory: `dist`. Functions directory: `netlify/functions`.
4. Environment variables (Site settings → Environment variables, scope
   Functions): TURSO_DATABASE_URL + TURSO_AUTH_TOKEN (persistent DB),
   RESEND_API_KEY (+ EMAIL_FROM, default officialdoorlist@gmail.com).
   BLOB_READ_WRITE_TOKEN is optional (data-URL avatar fallback works).
   Without Turso the live DB is the per-instance /tmp copy: the app works
   end to end for testing, but signups/tickets do not survive a new
   function instance. Without Resend, email signup refuses with "Email is
   not configured yet" and no code is sent.
5. Deploy, then verify the live URL: login gate, 390px no overflow, one
   action round-trip, Live tab shows the Esmeralda template above.
   Still unverified anywhere: Fontshare fonts and the Tari connector
   (universe.tari.mw) loading, and Sapient wallet connect on a real phone.

GitHub push for the Netlify port: HeIsRav3n/doorlist `app/`, commit
[918b1416c0cd1740f88934c473f989e1a63c2548](https://github.com/HeIsRav3n/doorlist/commit/918b1416c0cd1740f88934c473f989e1a63c2548)
("Doorlist Netlify port: shared dispatch, Netlify function + netlify.toml,
serverless DB and asset paths", 2026-11-24T20:08:39Z), on top of a29d817e.
Template root untouched.

## Live on Netlify — email image bug fix (2026-11-24 ~15:07 CST)

Live site: https://doorlist-18kn.netlify.app/ (public, Turso wired).
Live `getHealth` ok: database ok, accounts 0, events 1, tickets 0,
referenceEvents 15, indexer 0.56.0, epoch 39381.

Bug, verified live by curl: `requestEmailCode` for hanuelkija@gmail.com
returned `{"ok":false,"error":"ENOENT: no such file or directory, open
'/var/task/netlify/functions/assets/logo-email.png'"}`. Cause: the
function bundle lives at `/var/task/netlify/functions/` while
`included_files` land at `/var/task/server/assets/`, so no candidate
path in the old `assetFile()` search matched.

Fix: the logo and Soon PNGs are now embedded as base64 in
`server/email-assets.ts` (generated by
`scripts/embed-email-assets.mjs`, run as `prebuild` / `pretest`);
`sendVerificationEmail` decodes those bytes and never reads the
filesystem. Email content, logo, Soon, code rules (hash only, 10 min /
5 tries / single use) and sender are unchanged. `netlify.toml` no
longer includes `server/assets/**`.

Verified locally: `npm test` 25/25 pass (24 + 1 new regression test
asserting the embedded bytes match the PNGs byte for byte),
`npx tsc --noEmit` clean, `npm run build` passes, esbuild Netlify
function bundle invoked with real requests: getHealth ok, no-key
requestEmailCode refuses "Email is not configured yet" (not ENOENT),
fake-key requestEmailCode fails at Resend ("API key is invalid", not
ENOENT) — proving the images load from the bundle.

GitHub push: HeIsRav3n/doorlist `app/`, commit
c3f5ff3a81f84513dcc382942d2779ddcb6b39be ("Fix Netlify email ENOENT:
embed logo and Soon PNGs in server/email-assets.ts", 2026-11-24
21:10:43Z), verified head of main; `app/server/email-assets.ts`
confirmed present on GitHub. Template root untouched.

Live verification — STILL FAILING as of 21:23 CST, ~13 minutes after
the push: `requestEmailCode` on https://doorlist-18kn.netlify.app/
still returns the same ENOENT for
`/var/task/netlify/functions/assets/logo-email.png` (checked at 21:13,
21:18 and 21:23 CST; getHealth still ok). The fix is in the repo and
verified in the bundled function locally, so the live site is still
serving the pre-fix deploy — either Netlify has not auto-deployed the
push, the build failed, or auto-publish is stopped for this site.
This agent has no Netlify browser/connector access, so the deploy
status could not be checked. Next step for the parent: open the
Netlify deploys page for doorlist-18kn, check whether a deploy for
c3f5ff3a exists / failed, and trigger a redeploy if needed; then
re-test requestEmailCode once (a success sends one real code email to
hanuelkija@gmail.com — do not verify or consume the code).

## Fix for the failed c3f5ff3 build — prebuild ran embed before restore (2026-11-24 ~15:32 CST)

Root cause, confirmed against the repo: in a fresh checkout
`app/server/assets/logo-email.png` and `soon-email.png` do NOT exist.
They are gitignored; only their `.b64` text copies are committed, and
`app/scripts/restore-assets.mjs` decodes them. Commit c3f5ff3 rewired
`prebuild` / `pretest` to run ONLY `scripts/embed-email-assets.mjs`,
which reads the PNGs directly — so every Netlify build died in
prebuild with `ENOENT ... open '/opt/build/repo/app/server/assets/logo-email.png'`
at `scripts/embed-email-assets.mjs:28:17` (deploys 6b05fd551e3f,
6b06006b8dc8, 6b0600eb23bf; exit code 2, ~16s). The embed idea itself
was sound — `server/email-assets.ts` is committed and correct — only
the ordering was wrong. `restore-assets.mjs` was in the repo all
along; it was simply never invoked.

Fix (this commit):
- `package.json`: `prebuild` / `pretest` are now
  `node scripts/restore-assets.mjs && node scripts/embed-email-assets.mjs`.
- `scripts/restore-assets.mjs` restored into the working copy (it had
  been lost locally; identical to the repo copy).
- `scripts/embed-email-assets.mjs` hardened: it now tries the PNG,
  then its `.b64` sibling, then falls back to the already-committed
  `server/email-assets.ts` (warn, exit 0) instead of crashing the
  build. A PNG over the 50 KB email limit is still a hard error.
- `server/assets/*.b64` now present in the working copy so the push
  staging carries them.

Verified locally:
- Fresh-checkout simulation (all PNGs/webp removed, only .b64 kept):
  restore + embed regenerates both PNGs and `server/email-assets.ts`
  byte-identical (SHA-256 match).
- Embed with no PNG and no .b64: exits 0, keeps the committed
  `email-assets.ts`, warns.
- `npm test` 25/25 pass, `npx tsc --noEmit` clean, `npm run build`
  passes (prebuild ran restore + embed).
- esbuild Netlify function bundle invoked with real requests and a
  fake Resend key: `requestEmailCode` fails at Resend
  ("API key is invalid", not ENOENT) and `getHealth` ok (database ok,
  indexer 0.56.0, epoch 39382).

Live: still serving old 918b141 until Netlify builds this push.
After the deploy succeeds, re-test `requestEmailCode` once (a success
sends one real code email to hanuelkija@gmail.com — do not verify or
consume the code).

## Gmail SMTP email (replaces Resend as the sender)

Resend's free test sender can only mail the Resend account owner's
own address (ravnnft@gmail.com). Live test 2026-11-24 15:34 CST:
`requestEmailCode` to hanuelkija@gmail.com failed with "You can only
send testing emails to your own email address". The user has no
domain, only officialdoorlist@gmail.com, so the sender is now Gmail
SMTP: `sendVerificationEmail` in `server/actions-ported.ts` uses
nodemailer to smtp.gmail.com:465 (TLS), auth `GMAIL_USER` (default
`EMAIL_FROM`) + Google App Password `GMAIL_APP_PASSWORD`. Resend
(`RESEND_API_KEY`) stays as the fallback when no Gmail app password
is set. Branded template, logo + Soon inline images, code rules
(hash only, 10 min, 5 tries, single use) unchanged. `nodemailer`
is in `external_node_modules` in netlify.toml: inlined by esbuild
it fails at import with "Dynamic require of events is not
supported", the same failure mode as @libsql/client and
@vercel/blob. Tests 29/29 pass (4 new sender selection tests),
typecheck clean, build passes. Bundled Netlify function with fake
Gmail creds fails at the SMTP TLS handshake (sandbox proxy on port
465), not ENOENT and not "Email is not configured yet", proving
the Gmail path is selected and the images load.

Env vars needed on Netlify (in addition to Turso):
`GMAIL_USER` (officialdoorlist@gmail.com), `GMAIL_APP_PASSWORD`
(16 character Google App Password, made after turning on 2 step
verification on officialdoorlist@gmail.com), `EMAIL_FROM`
(officialdoorlist@gmail.com). `RESEND_API_KEY` can stay set as the
fallback, or be removed.

## Brevo email (replaces Gmail SMTP as the sender) — 2026-11-24 ~16:10 CST

Gmail SMTP is blocked for this user: Google only offers a passkey
for officialdoorlist@gmail.com (the user did not set one) and
rejects sign-in from unfamiliar browsers, so no Google App Password
can be created. Resend's free test sender can only mail
ravnnft@gmail.com. Brevo's free tier (300 emails/day) needs no
verified domain and no App Password: the sender address is verified
by clicking the confirmation link Brevo sends to that inbox, and it
can mail any recipient over HTTPS (POST
https://api.brevo.com/v3/smtp/email), so no SMTP ports are involved.

What changed (`server/actions-ported.ts`):
- `selectEmailProvider` is now Brevo first (`BREVO_API_KEY` set),
  then Gmail (`GMAIL_APP_PASSWORD`), then Resend (`RESEND_API_KEY`),
  then "none". Gmail and Resend paths are unchanged fallbacks.
- Brevo send: `api-key` header with the v3 API key from Brevo
  Settings -> API keys (NOT the SMTP key — that returns 401 against
  this REST endpoint), body `{ sender: { email: EMAIL_FROM, name:
  "Doorlist" }, to: [{ email }], subject, htmlContent, textContent }`,
  15s fetch timeout. Brevo has no Content-ID attachment field, so
  the logo and Soon ride in the HTML as data URIs built from the
  same embedded base64 bytes (`inlineImagesForBrevo`, exported for
  tests); Gmail/Resend keep their cid attachments. Branded template,
  code rules (hash only, 10 min / 5 tries / single use) unchanged.
- `.env.example`, `netlify.toml` comment, `netlify/functions/actions.mts`
  comment and `server/PORT_NOTES.md` updated.

Verified locally:
- `npm test` 33/33 pass (29 + 4 new: Brevo wins over Gmail+Resend,
  Brevo wins over Gmail, Brevo inlines both images as data URIs with
  no cid: left, fake Brevo key fails at Brevo with "Could not send
  the verification email").
- `npx tsc --noEmit` clean, `npm run build` passes.
- esbuild Netlify function bundle invoked with real requests and a
  fake Brevo key: getHealth ok (database ok, indexer 0.56.0, epoch
  39384), requestEmailCode fails at Brevo ("Key not found", Brevo's
  401 message), not ENOENT and not "Email is not configured yet" —
  proving the Brevo path is selected and the images load.

Env vars needed on Netlify (site doorlist-18kn):
`BREVO_API_KEY` (new — v3 API key, created in Brevo after verifying
officialdoorlist@gmail.com as the sender), `EMAIL_FROM`
(officialdoorlist@gmail.com). `GMAIL_APP_PASSWORD` / `RESEND_API_KEY`
can stay set as fallbacks, or be removed. No Brevo account was
created by this agent and no real email was sent — that is the
parent/user's step: create a free Brevo account, add
officialdoorlist@gmail.com as a sender, click the confirmation link
in that inbox, copy the v3 API key into Netlify, redeploy, then test
requestEmailCode once to hanuelkija@gmail.com.
