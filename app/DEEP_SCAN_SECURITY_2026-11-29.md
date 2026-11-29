# Doorlist Deep Security Scan — 2026-11-29

**Scope:** web port `~/workspace/doorlist-vercel` (the `app/` of repo `HeIsRav3n/doorlist`)
and Rust Ootle template `~/workspace/doorlist-template`. Re-verified the internal audit
`SECURITY_AUDIT.md` (2026-11-25) fresh from code and live runs; none of its claims were trusted.

**Method:** four parallel passes — (A) dependencies, secrets, headers; (B) auth, API surface,
input validation; (C) Rust template; (D) test suite, typecheck, builds. Every finding below was
read from the code or produced by running a command. The author spot-checked the two headline
claims (`signInWithWallet`, `verifyOnChainPayment`, template cap/bps code) directly.

**Verdict in one line:** the auth core from the 2026-11-25 audit holds (scrypt PINs, hash-only
session tokens, email codes, no SQLi/XSS/CSRF, double check-in refused, DB error leak fixed),
but the scan found **5 critical web issues, 5 high template issues, and 11 high web issues**
that the first audit missed. The most urgent: wallet sign-in takes a public address with no
proof of ownership (full account takeover), unauthenticated endpoints mint free tickets, and
on-chain payment "verification" never reads the transaction. The template has a real
vault-drain path. **Do not present Doorlist as production-hardened until C1–C5 and template
H1–H5 are fixed.** Three template highs (H1, H2, H3) and two header gaps are already fixed in
the working tree — see §7. Nothing was pushed to GitHub; nothing touched the live Render DB.

**Test evidence this run:** web `npm test` 190/190, `tsc --noEmit` clean, `npm run build` and
`npm run build:server` both pass. Template `cargo test` 21/21 (18 original + 3 new regression
tests added by this scan).

**Important caveat:** the workspace copies have no `.git` directory (snapshots, not checkouts),
so the git-history secrets check could **not** be run here — see open item O1. The template
fixes in §7 change the WASM: the template already published on Esmeralda still runs the old
code until it is republished.

---

## 1. Critical — web app

### C1. `signInWithWallet`: no proof of wallet ownership — full account takeover with a public address
- **File:** `server/actions-ported.ts:4129-4142`
- **Proof:** the handler only looks up `accounts.walletAddress` and issues a session token.
  No signature, nonce, or challenge anywhere in the flow. A wallet address is public on-chain
  data; anyone can sign in as any wallet-linked account, including the organiser account.
- **Fix:** server-issued nonce, signed by the wallet, verified server-side before issuing a
  session. Do the same for `connectWallet` / `signUpWithWallet` (C2).

### C2. `connectWallet` / `signUpWithWallet`: arbitrary wallet addresses, no proof — discount theft + address squatting
- **File:** `server/actions-ported.ts:4051-4088` (sets `walletConnected: 1` from a client-supplied
  address, min 8 chars, no format or proof check), `4143-4166`
- **Proof:** any signed-in member links any address and gets the 25% wallet discount. The
  2026-11-25 audit's "discount theft fixed" claim only covers *whose session* presents the
  account id, not whether the wallet is really theirs.
- **Fix:** same signature verification as C1 before setting `walletConnected: 1`.

### C3. Unauthenticated free-ticket minting: `createClaimLink` + `claimTicket`
- **File:** `server/actions-ported.ts:1840-1868` (no session, no event/status check),
  `1869-1925` (no session, no event-live check, **no sold-out/capacity check** — mints
  without counting sold tickets)
- **Proof:** any anonymous caller mints unlimited valid door-code tickets for any event,
  including the on-chain demo event.
- **Fix:** gate `createClaimLink` behind session + organiser check; enforce per-type quantity
  in `claimTicket`'s transaction; require the event to be `live`.

### C4. `payShare` / `createSplit`: unauthenticated, no payment, mints tickets
- **File:** `server/actions-ported.ts:3122-3167` (`createSplit`: no session, doesn't even check
  `eventId` exists), `3228-3303` (`payShare`: no session; flips `paid=1` for any sequential,
  enumerable `shareId` and mints tickets when all are paid — no capacity, event-status, or
  payment check)
- **Fix:** require session on both; verify real payment; enforce capacity + `live` in a
  transaction before minting.

### C5. `buyTicket`: server never refuses app-record tickets for on-chain events
- **File:** `server/actions-ported.ts:1627-1839`
- **Proof:** the stop-and-ask guard is client-only (`client/src/buy-ticket.ts`
  `buyAppTicket` / `decideBuyPath`). A guest buy (`buyerAccountId: null`, `txId: ""`) on an
  event with `tariConfig.componentAddress` set still issues a valid ticket, and `checkIn`
  doesn't distinguish app-record from on-chain tickets.
- **Fix:** when a component address is saved, require `txId` plus the fixed
  `verifyOnChainPayment` (H1 below); refuse `txId: ""` buys for on-chain events.

---

## 2. High — Rust template

All in `~/workspace/doorlist-template/src/lib.rs`. `Amount` is a `u128` wrapper whose
`+`/`-`/`*` are checked and panic on overflow, so Amount arithmetic cannot silently wrap —
but plain `u32`/`u64` arithmetic is unchecked in the release WASM (`Cargo.toml` sets no
`overflow-checks`; default off in release, on in debug/test), so release behaviour differs
from test behaviour exactly where it matters (H2). Panics are transaction-atomic in Ootle,
so a failed call corrupts no state — the grief surface is *liveness* (funds/tickets locked
when the only exit path panics).

### H1 (template). `withdraw_organiser_early` cap ignores prior withdrawals: repeated withdrawals drain ~the whole vault — FIXED in working tree (§7)
- **File:** `src/lib.rs:562-571`
- **Proof:** the doc comment claims "repeated withdrawals can never take more than the
  organiser's share in total" — false. The cap was recomputed from the *shrinking live
  balance* and `early_withdrawn` was tracked but never subtracted. Revenue 200, 8000 bps:
  withdraw 160 → balance 40 → withdraw 32 → 8 → withdraw 6 → 2 → withdraw 1 → 1.
  Total withdrawn **199 of 200, vs an 8000-bps entitlement of 160**; the venue loses 39 and
  `settle` then pays organiser 0 / venue 1. A geometric-series drain, not a cap.
- **Fix applied:** cap lifetime withdrawals at the organiser's share of lifetime revenue
  (live balance + already withdrawn early), saturating at 0. Regression test added.

### H2 (template). `create_event` bps sum uses wrapping `u32` add: a huge `organiser_bps` passes validation, drains the vault, and bricks `settle` forever — FIXED in working tree (§7)
- **File:** `src/lib.rs:194-198`
- **Proof:** no per-value bound, no `checked_add`. In the release WASM
  `organiser_bps = 4_294_967_295` (u32::MAX) + `venue_bps = 10_001` wraps to exactly
  `10_000` and passes. Then (a) the early-withdraw cap becomes `balance * 4_294_967_295 /
  10_000` ≈ 429,496× balance, so any amount ≤ balance passes — full vault drain; (b)
  `settle` computes `organiser_share ≈ 429,496 × total`, then
  `total.checked_sub(organiser_share).expect("Settle arithmetic overflow")` panics on
  **every** settle attempt — revenue permanently locked, venue never paid. The creator is
  the attacker, but the *venue* is a separate party relying on the bps split, and no test
  can catch this: debug/test builds panic on the wrapping add, release silently wraps.
- **Fix applied:** `assert!(organiser_bps <= 10_000 && venue_bps <= 10_000)` plus
  `organiser_bps.checked_add(venue_bps) == Some(10_000)`. Regression test added.

### H3 (template). Duplicate payers in `create_split_buy` permanently lock split funds — FIXED in working tree (§7)
- **File:** `src/lib.rs:582-615` (creation), `:636-671` (pay), `:712-740` (refund)
- **Proof:** with `payers = [A, A]`, `shares = 2`: duplicates collapse in the `paid` map, so
  `paid_shares` can never reach 2 and the split never completes; after expiry,
  `refund_split` withdraws the single 50 µTARI share for the first `A`, then panics on the
  second — the whole transaction rolls back (including `split.refunded = true`), so **every
  refund attempt fails and the escrowed funds are locked forever**. Trigger is one duplicated
  address — an easy app/UI mistake, not just malice.
- **Fix applied:** assert all payers are unique at creation (`paid.len() as u64 == shares`
  after building the map). Regression test added.

### H4 (template). No delist/cancel for resale listings: a listed ticket can be locked in escrow forever
- **File:** `src/lib.rs:373-410` (`list_resale`); no `delist`/`cancel_listing`/`unlist`
  function exists anywhere in `src/` or `tests/`
- **Proof:** the doc comment says the ticket stays in escrow "until it is bought or delisted"
  — but there is no delist path. Once listed, the only exit is `buy_resale`. If the ask is
  too high, nobody buys, the event passes, or the event is cancelled, the holder cannot get
  the ticket back: `refund` requires the ticket bucket in hand, and `check_in` requires a
  proof from the holder's vault, both impossible while the NFT sits in the component escrow
  vault. A cancelled-event listing is worst: the refund right the cancellation was supposed
  to open is unreachable.
- **Fix:** add `delist_resale(ticket_id, proof-or-seller-check)` returning the escrowed NFT
  to the recorded seller. Note H9 (template M5 in §3): the `seller` field is currently
  unauthenticated, so delist needs a real caller binding, not just the stored address. Also
  consider auto-delisting on `cancel`.

### H5 (template). Early withdrawal has no refund reserve: organiser can drain the vault before refunds, stranding later refunders
- **File:** `src/lib.rs:562-571` + `refund` at `:771-795`
- **Proof:** `withdraw_organiser_early` is allowed at any epoch before settle (only
  `!settled`, `!cancelled`), including before `refund_deadline_epoch` and before the event.
  `refund` pays full face from `self.revenue.withdraw(self.price)` — if the vault is short,
  the withdraw panics and that holder's refund transaction fails outright (first-come,
  first-served; later holders get nothing). Even with H1 fixed, withdrawing the organiser's
  80% share pre-refund leaves only 20% of the vault to cover 100% of refund liabilities;
  on cancellation after an early withdrawal, most holders cannot be refunded.
- **Fix:** gate early withdrawal to after `refund_deadline_epoch`, and cap it by revenue
  minus outstanding refund liability (`(sold - refunded_count) * price` — requires tracking
  a refund count, since `refund` currently never decrements `sold`, see M2 in §3).
  Alternatively disallow early withdrawal entirely once any ticket is sold until refunds close.

---

## 3. High — web app (continued)

### H1 (web). `verifyOnChainPayment` checks only HTTP 200; never reads the tx result
- **File:** `server/actions-ported.ts:1262-1303` — spot-checked by the scan author: after
  fetching `/transactions/${txId}/result` it only tests `res.ok`; the body is never parsed.
- **Proof:** no `outcome === "Commit"`, no amount, no template/component/event match, no
  check the tx is a `buy`. `tickets.txId` has no UNIQUE index, so one known committed tx
  (e.g. the public demo buy tx) replays for unlimited tickets across events. Network comes
  from saved config, not the tx; `args.network` is stored verbatim.
- **Fix:** parse the result JSON, require `Commit`, verify the decoded instructions (buy on
  the saved component, amount ≥ face price), reject reused `txId` (UNIQUE index + lookup).

### H2 (web). No organiser/admin role
- **File:** `createEvent` (1467), `setEventStatus` (1558), `updateEvent` (1576),
  `saveTariConfig` (4461) — all only require *any* session. `saveTariConfig` can overwrite
  template/component/payment address (redirecting on-chain funds). No creator/organiser
  account column exists on `events`. The 2026-11-25 audit acknowledged this as a residual;
  still open.
- **Fix:** add `events.createdByAccountId` + an organiser/admin role.

### H3 (web). Holders-only chat not enforced; anyone can post as organiser
- **File:** `chatAccess` (3017) and `listMessages` (3056) are unauthenticated (anyone reads
  every event's chat); `postMessage` (3090) requires a session but never checks `chatAccess`,
  and `authorKind: args.asOrganiser ? "organiser" : "you"` is client-controlled.
- **Fix:** require session + `chatAccess` for list/post; derive `authorKind` server-side.

### H4 (web). `refundTicket` / `resellTicket` ownership check vacuous for null-buyer tickets
- **File:** `2034-2072`, `2073-2112`: `if (t.buyerAccountId !== null && t.buyerAccountId !==
  profile.accountId)` — guest/claim/split tickets have `buyerAccountId: null`, so any
  signed-in member can refund/resell them.
- **Fix:** bind a buyer at mint for every source, or require the ticket code for refund/resell
  of null-buyer tickets.

### H5 (web). `createResaleListing` / `cancelResaleListing` have no ownership check at all
- **File:** `2113-2165`, `2290-2313`: only `requireSessionProfile`; any signed-in member can
  list anyone's ticket or cancel anyone's listing.
- **Fix:** check `ticket.buyerAccountId === profile.accountId`.

### H6 (web). Sessions never expire, never revoked on new sign-in
- **File:** `server/schema.ts:60-80` (`sessions` has no `expiresAt`); `isSessionValid`
  (574-603) never checks age; `issueProfileSession` (1167-1210) inserts a new row without
  revoking priors. A stolen token works forever; rows accumulate unboundedly.
- **Fix:** expiry (e.g. 30 days + idle timeout), revoke-all on PIN change, per-account cap,
  cleanup job.

### H7 (web). A second account's sign-in breaks the first account's sessions
- **File:** `isSessionValid` requires `session.accountId === profileRow.accountId`, and
  `issueProfileSession` overwrites the single shared `profiles` row (id 1) on every sign-in.
  Migration 0017 multi-session only works for the *same* account on two devices.
- **Fix:** per-account profile rows; stop gating sessions on the shared row.

### H8 (web). `saveProfile` lets any member set any frame incl. `vip`; sign-in resets frame to `none`
- **File:** `1372-1451`: `values.frame = args.frame` unchecked — quest frames are
  client-settable. `issueProfileSession` builds the row with `frame: "none"` — every sign-in
  wipes an earned frame.
- **Fix:** frames server-computed from quests only; preserve stored frame on sign-in.

### H9 (web). PIN bound to handle; changing your tag locks you out of PIN sign-in
- **File:** `473-482` hashes `` `pin:${handle}:${pin}` ``; `saveProfile` updates
  `accounts.handle` with no PIN re-hash, so `signInByHandle` against the new handle always
  fails.
- **Fix:** re-hash on handle change (require PIN) or bind to immutable account id.

### H10 (web). Identity by display-name string: Soon/quests/leaderboard spoofable by renaming
- **File:** `getGameProgress` (2566), `claimQuestReward` (2670), `getSoonStatus` /
  `claimSoonCollectible` (2722-2813) all match holders by `displayName.toLowerCase()`, which
  is user-controlled and non-unique. Renaming to a victim's name claims their Soon, quest
  frames, XP.
- **Fix:** match by `buyerAccountId`.

### H11 (web). `checkIn`: any signed-in member can check in any ticket; no organiser/door binding, no rate limit
- **File:** `2314-2429`. Only `requireSessionProfile`. With bearer codes + weak entropy (M1
  below), anyone obtaining/guessing a code can burn someone else's ticket.
- **Fix:** organiser/door binding (needs H2 above), rate-limit, audit-log scans.

---

## 4. Medium

### Template mediums (`src/lib.rs`)
- **M1 (template). `buy` has no `!settled` check** (`:303-320`): at `epoch == sale_end ==
  event_epoch` both buy and settle are legal in the same epoch. Owner settles, a buyer buys:
  the ticket mints but the price lands in the revenue vault after settlement — `settle`
  can't re-run, `withdraw_organiser_early` and `cancel` both assert `!settled`. Funds locked
  forever. Same gap in `pay_split_share` completion (`:636-710`). Fix: `assert!(!self.settled)`
  in `buy` and `pay_split_share`.
- **M2 (template). `refund` always pays full face, even for below-face resale buys; never
  decrements `sold`** (`:771-795`; `list_resale` cap at `:387`): `list_resale` allows any
  `ask_price <= price`, including 0. A ticket resold at 1 µTARI refunds for the full 100
  face — buyer nets +99 at the seller's expense. Vault accounting still balances (each
  ticket refunds at most once), but every below-face listing becomes a wealth transfer
  through the refund path, and combined with H5 it lets a discount buyer jump the refund
  queue at full face. `sold` is never decremented, so refunded tickets permanently consume
  capacity and stats overstate sales. Fix: track last-paid price per ticket number and
  refund `min(face, last_paid)`; decrement `sold` (and track a refunded count for H5).
- **M3 (template). `pay_split_share` has no `!cancelled`, sale-window, or event-epoch
  check** (`:636-710`). A split created before cancellation can complete after cancellation
  (minting a ticket for a cancelled event) and after the event/settle (M1's stranded-revenue
  case). Fix: assert `!self.cancelled && !self.settled`; decide explicitly whether splits
  may complete after `sale_end_epoch` (currently they may — expiry 200 > sale end 100 in
  the tests — document if intentional).
- **M4 (template). Payout addresses are never validated** (`create_event` `:174-185`,
  `list_resale` `:373-410`, `create_split_buy` `:582-615`, `refund` `:771-795`): every
  payout is `ComponentManager::get(addr).invoke("deposit", ...)` against a caller-supplied
  `ComponentAddress`, with no check the target is an account exposing `deposit`. A
  non-account venue makes `settle` panic on every attempt (revenue locked forever); a
  seller that can't receive deposits makes `buy_resale` always fail and — with no delist
  (H4) — bricks the ticket in escrow. Fix: validate at creation/listing time, and/or make
  payouts pull-based (record a claimable balance the payee withdraws).
- **M5 (template). Caller-supplied identity addresses are trusted without any signer
  binding** (`list_resale(seller)` `:373`, `refund(buyer)` `:771`,
  `pay_split_share(payer)` `:636`, `create_split_buy(payers)` `:582`,
  `ticket_transfer(to)` `:749`, `create_event(organiser, venue)` `:174`). No use of
  `CallerContext` / signer checks anywhere; the only authentication is possession of the
  ticket/payment bucket. In Ootle the signer approves the whole transaction, so a caller
  can mostly only misdirect their own funds — but anyone that builds the call (a relayer
  or the app server) can redirect a refund, a resale payout, or a split share to an
  arbitrary account, and `pay_split_share` lets anyone mark *any* listed payer as paid by
  funding their share. Fix: bind address params to the transaction signer where the intent
  is "pay me"; document the relayer trust assumption where a third-party address is
  genuinely intended.

### Web mediums (`server/actions-ported.ts` unless noted)
- **M1 (web). Ticket/claim codes use `Math.random`, ~41 bits, `0`-padded** (`:36-42`); no
  rate limit on `checkIn` / `claimTicket`. Fix: `crypto.randomBytes` + throttling.
- **M2 (web). `buyTicket` idempotency key is client-chosen, global, a bearer credential
  for the ticket** (`1627-1839`): any string ≤128 chars; replay returns the ticket to *any*
  caller, skipping payment/sold-out/ownership checks. Fix: validate UUID, bind to buyer +
  type, require matching caller on replay.
- **M3 (web). Sold-out race not provably closed:** count-then-insert in a transaction, but
  no DB constraint capping tickets per type and libsql/Turso txs aren't serializable. Fix:
  DB-level enforcement (conditional insert / trigger / counter).
- **M4 (web). Email-code compare not constant-time** (`3977`: `hash !== row.codeHash`); hash
  is fast unsalted SHA-256(`email:code`); attempt counter is racy read-then-write. Fix:
  `timingSafeEqual`, HMAC with server secret, atomic `UPDATE ... WHERE attempts < 5`.
- **M5 (web). Rate limits per-target, in-memory, reset on restart; account existence
  leaks** (`623-670`): `Map`s never pruned, reset on Render restart/sleep; no per-IP/global
  cap (Brevo 300/day drain across many victim emails); "That email already has an account"
  / "No account with that user tag yet" enumerate; stamps recorded before send, so failed
  sends burn quota. Fix: per-IP + global caps, persistent store, generic messages, record
  stamp after successful send.
- **M6 (web). `syncOfflineQueue`: collectible insert has no dup guard and sits outside the
  status-update transaction** (`2430-2505`; unlike `checkIn`). Crash between them loses the
  collectible permanently. Offline `checkIn` also inserts duplicate queue rows per scan.
  Fix: same tx + guard as `checkIn`; dedupe by `(eventId, ticketCode)`.
- **M7 (web). `checkIn` mislabels `resold` tickets as `already_used`** (conditional
  `status="valid"` update matches 0 rows); no event `live` check. Fix: explicit branches +
  event-status check.
- **M8 (web). `deleteAccount` deletes every member's self-going rows** (`4275-4306`:
  `delete(going).where(isSelf=1)` unscoped — `going` has no account link) and the shared
  profile row, signing everyone out. Fix: scope by account or don't delete `going`.
- **M9 (web). Second wallet signup fails:** `signUpWithWallet` inserts `email: ""`
  (`4051-4088`) vs `accounts_email_unique` (`drizzle/0004:14`). Also `schema.ts` omits the
  handle/email unique indexes (schema/DB drift). Fix: NULL email for wallet accounts;
  declare uniques in schema.
- **M10 (web). No rate limiting on expensive/unauthenticated actions; server as indexer
  proxy.** `getIndexerStatus` / `getLiveFeed` / `dryRunCreateEvent` / `lookup*` (`3495-3891`)
  are unauthenticated, each firing 9–10s-timeout fetches to the Tari indexer (base fixed +
  `encodeURIComponent`, so no SSRF to arbitrary hosts — but anyone can hammer the indexer
  through this server). Fix: per-IP limits; auth/caching for lookups.
- **M11 (web). Vercel entrypoint sets no security headers.** `api/actions.ts` sets none;
  `vercel.json` has no headers block — the header claim holds only on Render
  (`render-server.ts:56-62`) and Netlify. No CSP anywhere. Fix: add headers in
  `api/actions.ts` / `vercel.json`.
- **M12 (web). Avatar upload: no magic-byte check, raw `atob` throw, predictable blob
  keys.** `storeAvatarImage` (`902-926`) allowlists MIME but never verifies bytes are a real
  image; `atob()` throws uncaught on malformed base64; `blobs.ts` uses
  `addRandomSuffix: false`, key `avatars/${owner}-${Date.now()}`. Fix: verify magic bytes,
  UUID/random-suffix keys, catch `atob` errors.
- **M13 (web). `buyResaleListing` not transactional, never transfers ownership**
  (`2232-2289`): ticket + listing updates are separate statements; `buyerAccountId` stays
  the seller's, so the buyer never owns the ticket; self-buy check is a display-name string
  compare. Fix: single transaction; set `buyerAccountId`; compare account ids.
- **M14 (web). `scryptSync` blocks the event loop** (`484-510`, ~50–100 ms per verify) with
  no per-IP limit — sign-in flood can DoS the single Render process. Fix: async `scrypt` +
  per-IP throttling.

---

## 5. Low

### Template lows (`src/lib.rs`)
- **L1. "Price lock" does not exist as a function.** Grep for `price_lock` / `lock_price` /
  `locked_price` finds nothing. The price is immutable only because no setter exists; there
  is no lock function, no locked-price state, and `TicketMeta.face_value` (set at mint) is
  never read back: `refund` uses `self.price`. Fix: ship an explicit `lock_price` or correct
  the README.
- **L2. `early_withdrawn` uses a truncating cast and unchecked add** (`:570`):
  `self.early_withdrawn += amount.to_u128() as u64;` — `Amount` is `u128`, so `as u64`
  truncates above 2⁶⁴, and `+=` on `u64` wraps in release. Unreachable at realistic
  balances, but it is the field H1's fix relies on, so it should be exact. Fix: store
  `early_withdrawn` as `Amount` (u128) with checked/saturating arithmetic.
- **L3. Owner ≠ organiser:** admin rights belong to the creating signer, not the organiser
  (`:291`, `OwnerRule::OwnedBySigner`); `cancel` / `settle` / `withdraw_organiser_early`
  are owner-only by omission from the `AllowAll` list (`:237-258`). If the app (or a
  relayer) creates the event with a different signer than the organiser's account, the
  organiser cannot cancel, settle, or withdraw early, and there is no ownership-transfer
  function. Fix: assert at creation that the creator is the organiser (or document it),
  and/or add an owner-transfer method.
- **L4. `create_event` validation gaps** (`:191-193`): `refund_deadline_epoch` is only
  checked `<= event_epoch` — it may be *before* `sale_start_epoch`, in which case no buyer
  can ever refund unless the event is cancelled. `venue_bps` may be 0 (only
  `organiser_bps > 0` is asserted). Fix: assert `sale_start_epoch <= refund_deadline_epoch`
  and require `venue_bps > 0` (or document a zero venue share as intended).
- **L5. Read-only liveness panics instead of returning false** (`:843-844`, `is_valid` →
  `read_ticket` → panicking get on an unknown ticket id; same shape in
  `record_checkin_streak` `:881-897`, `claim_ticket`, and `check_in` via `ticket_number`
  `:954-959`). A caller querying a nonexistent ticket gets a transaction failure rather
  than `false`. Fix: make `is_valid` return `false` for unknown ids.
- **L6. `check_in` has no upper bound; streak is always 1** (`:448-480`): check-in is allowed
  at any epoch ≥ `event_epoch`, indefinitely. Streak is per-ticket and a ticket checks in at
  most once, so `streak_for` can only ever return 0 or 1. Fix (optional): add a check-in
  deadline epoch; document that on-chain streak is 0/1 by construction.
- **L7. `create_split_buy` has no capacity or event-epoch checks at creation** (`:582-615`):
  no check the event isn't sold out, that `expiry_epoch <= event_epoch`, or that the sale is
  still open. A split created for a sold-out event escrows funds and can only fail at
  completion, with recovery only via `refund_split` after expiry. Fix: assert
  `sold < capacity` and `expiry_epoch <= event_epoch` at creation.

### Web lows
- **L1 (web).** Session token in `localStorage` (`client/src/api.ts:49-72`) — XSS-stealable
  by design.
- **L2 (web).** Unauthenticated info disclosure: `getHealth` (counts), `listMembers`
  (directory, 50 cap), `listCollectibles`, `listFriends`, `organiserStats`,
  `getDeFiOverview` (revenue) — mostly by design; confirm intentional.
- **L3 (web).** `listMyTickets` hides guest/claim/split tickets (null buyer) from everyone,
  including the buyer.
- **L4 (web).** Verified email usable for sign-up up to 30 min though the code expires in
  10 min.
- **L5 (web).** `getSoonStatus` unauthenticated reads the shared profile row — leaks the last
  signer's Soon state.
- **L6 (web).** Refund doesn't cancel open resale listings.
- **L7 (web).** `lookup*` echo up to 300 chars of raw indexer response in `summary`.
- **L8 (web).** Dispatch always returns HTTP 200, even for errors/unknown actions; Render
  JSON-parse errors return the raw parser message.
- **L9 (web).** `setChecklistItem` (unauthenticated shared-checklist write) and
  `importReferenceEvents` (unauthenticated, no-op once seeded).
- **L10 (web).** No TODO/FIXME security comments; no `console.log` of tokens/PINs/codes in
  server or client. Audit finding 12 verified fixed.

---

## 6. Dependencies, secrets, headers

### Dependencies (OSV API — `npm audit` is blocked in this sandbox, 403 `policy_denied`; `cargo audit` not installed)
- npm: 223 installed packages checked, **4 vulns, all in the dev-only `@vercel/node` chain**,
  none in the Render production bundle (esbuild externals `@libsql/client`, `@vercel/blob`,
  `nodemailer`, `resend` are all clean):
  - **Medium — `path-to-regexp` 6.1.0, ReDoS** (GHSA-9wv6-86v2-598j, CVSS 3.1 7.5), fixed
    in 6.3.0. Reachability: not reachable from app code (`api/actions.ts:7` imports
    `@vercel/node` as `import type` only; live host is Render, not Vercel). Fix: upgrade
    `@vercel/node` to a release pinning `path-to-regexp >= 6.3.0` (or an `overrides` entry).
  - **Low — `ajv` 8.6.3, ReDoS via `$data`** (GHSA-2g4f-4pwh-qvx6), fixed in 8.18.0.
  - **Low — `glob` 13.0.7, AbortSignal bypass** (GHSA-3g3m-2fjr-6pw4), fixed in 14.0.2.
  - **Low — `minimatch` 10.2.6, DoS via globparts** (GHSA-g3hv-75wg-m249), fixed in 11.0.1.
    One `@vercel/node` upgrade fixes all four.
- Rust: 402 crates in `Cargo.lock` checked, **14 advisories across 5 crates, all in
  dev/test tooling only** (`tari_template_test_tooling` 0.54.0 tree; the shipped `cdylib`
  depends only on `tari_template_lib` + `minicbor`, both OSV-clean):
  `heapless` 0.8.0 (9 soundness advisories, fixed 0.9.4), `bincode` 1.3.3 (unmaintained),
  `memmap2` 0.6.2 (fixed 0.9.11), `paste` 1.0.15 / `proc-macro-error2` 2.0.1 /
  `unsafe-libyaml` 0.2.11 (unmaintained). Fix: pick up on the next Tari test-tooling bump;
  no direct action in the template.
- All direct production deps OSV-clean: zod 4.6.7, nodemailer 10.6.1, vitest 5.1.2, vite
  8.3.8, esbuild 0.27.0, typescript 5.6.3, react/react-dom 19.2.5, three 0.187.0,
  drizzle-orm 0.45.2, @libsql/client 0.18.0, @tanstack/react-query 5.100.10,
  @vercel/blob 2.9.0, resend 6.39.0, qrcode 1.5.4, jsqr 1.4.0, recharts 2.15.3,
  tailwindcss 4.1.13, tsx 4.20.0. Template: tari_template_lib 0.41.0, minicbor 2.3.1,
  tari_template_abi 0.24.1, tari_template_test_tooling 0.54.0.

### Secrets
- **No hardcoded real secrets found** in either repo (grep over both repos excluding
  `node_modules`, `dist`, `dist-server`, `package-lock.json`, `target` for API keys, tokens,
  passwords, private keys, `BREVO_API_KEY` / `TURSO_*` / `RESEND_API_KEY` /
  `BLOB_READ_WRITE_TOKEN`, JWTs, `libsql://` values). All secret access goes through
  `process.env` (`server/actions-ported.ts:341,385,421`, `server/db.ts:50-52`,
  `server/blobs.ts:36`). Only matches are clearly-fake test fixtures
  (`server/tests/core.test.ts:109-110,119-120,171-172,178`). `.env.example` has placeholders
  only (minor staleness: `EMAIL_IMAGE_BASE_URL` still defaults to the dead Netlify host
  `https://doorlist-18kn.netlify.app`). Long strings in `DEPLOY_STATUS.md` are public
  on-chain identifiers (tx hashes, component/template addresses), not secrets. No `.env`
  files anywhere in either repo.
- **Low — workspace copy has no `.gitignore`; the repo does.** Verified via GitHub that the
  real repo has `app/.gitignore` (SHA `8fc26bb9…`) with `node_modules/`, `dist/`,
  `dist-server/`, `server/doorlist.db*`, `.env`, generated-asset globs. The repo is
  protected; only the local snapshot diverged. **Fixed in this scan** — the file was copied
  into `~/workspace/doorlist-vercel/.gitignore` (§7).
- **Open — git history never scanned for leaked secrets.** No local `.git` in either
  workspace copy; `gh` not authenticated; GitHub secret-scanning was approval-gated and not
  invoked. GitHub code search for `xkeysib-`, `BEGIN PRIVATE KEY`, `TURSO_AUTH_TOKEN`
  returned 0 hits but with `incomplete_results:true` — and it failed to match even the known
  `process.env.TURSO_AUTH_TOKEN` string in `server/db.ts`, so treat that as inconclusive,
  not proof. See open item O1.

### Headers / CSP (verified live against a throwaway local copy of the server)
- Present on every response: `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy: camera=(self), microphone=(), geolocation=(self)`.
  Source: `server/render-server.ts:60-69` (`SECURITY_HEADERS`); same 4 in `netlify.toml`.
  Anonymous `POST /api/actions {"action":"listMyTickets"}` is refused live.
  Positives: 1 MB body limit (`readBody`), path-traversal guard in `resolveStatic`, generic
  500 `"Internal error"` (no stack leak), `X-XSS-Protection` correctly absent (deprecated).
- **Medium-low — no `Strict-Transport-Security` anywhere** (grep over `server/`, `netlify/`,
  `api/`, `index.html`, `client/src/` finds none). Render terminates TLS, so the app relied
  entirely on the platform redirect. **Fixed in this scan** — added
  `Strict-Transport-Security: max-age=31536000; includeSubDomains` to `SECURITY_HEADERS`
  in `render-server.ts` (§7); verified live on a throwaway local server.
- **Low — no Content-Security-Policy.** Deliberate and documented (`render-server.ts:57-59`,
  `netlify.toml`): the Tari connector + Fontshare load from external origins; a wrong CSP
  would break wallet connect. Fix when time allows: report-only CSP first, tune from
  violation reports, then enforce.
- **Low — `Cache-Control: no-store` was missing on API JSON responses** (`sendJson`
  `render-server.ts:66-76`); `serveFile` correctly uses `no-cache` for HTML and `immutable`
  for hashed assets. **Fixed in this scan** (§7).
- **Low — `vercel.json` sets no headers at all** (only build/rewrites; `api/actions.ts`
  sets only `Content-Type`). If the app is ever deployed on Vercel again, responses would
  carry zero security headers. Fix: add a `headers` block mirroring the Render/Netlify set
  (+ HSTS).

---

## 7. Fixes applied in this scan (working tree only — NOT pushed, NOT committed)

The workspace copies have no `.git`, so these are uncommitted working-tree edits in
`~/workspace/doorlist-vercel` and `~/workspace/doorlist-template`. They still need a commit
and push through the normal flow, and the template fixes need a republish before they take
effect on-chain (the Esmeralda template still runs the old code).

1. **Template H2** — `src/lib.rs` `create_event`: per-value bound
   `organiser_bps <= 10_000 && venue_bps <= 10_000` plus
   `organiser_bps.checked_add(venue_bps) == Some(10_000)`. One assert block.
2. **Template H1** — `src/lib.rs` `withdraw_organiser_early`: cap is now lifetime-based —
   entitlement = (live balance + already withdrawn early) × bps / 10_000, minus already
   withdrawn, saturating at 0. Uses `Amount::from_u64` / `saturating_add` /
   `saturating_sub` (checked Amount API).
3. **Template H3** — `src/lib.rs` `create_split_buy`: assert payers are unique after
   building the `paid` map (`paid.len() as u64 == shares`).
4. **Template regression tests** — `tests/test.rs`: three new tests
   (`early_withdrawal_cap_is_lifetime_not_per_call`,
   `create_event_rejects_wrapping_bps`, `create_split_buy_rejects_duplicate_payers`).
   `cargo test`: **21/21 pass** (was 18/18).
5. **Web headers** — `server/render-server.ts`: added HSTS
   `max-age=31536000; includeSubDomains` to `SECURITY_HEADERS`, and
   `Cache-Control: no-store` to `sendJson`. Verified: rebuilt server bundle contains
   `no-store`; HSTS observed live on a throwaway local server (`GET /healthz` → 200,
   HSTS present). Web `npm test` after the change: **190/190 pass**;
   `npm run build:server` passes.
6. **`.gitignore`** — copied the repo's `app/.gitignore` into
   `~/workspace/doorlist-vercel/.gitignore`.

**Not fixed here (too big for a quick safe fix):** C1–C5, web H1–H11, template H4/H5,
template M1–M5, web M1–M14. Those need design decisions (wallet signature verification,
organiser role, session expiry/per-account sessions, real tx verification, delist function,
refund reserve) and their own test + review passes.

---

## 8. What the 2026-11-25 audit got right, wrong, or stale

| Audit claim | This scan |
|---|---|
| 61 actions | **FAIL — 65** (parsed from `export const actions`) |
| PIN scrypt N=16384 r=8 p=1, 64-byte key, 16-byte salt; legacy SHA-256 + upgrade | HOLD |
| Session token 32 random bytes, SHA-256 stored only, timing-safe compare | HOLD |
| PIN lockout 5/15 min; email 3/hr + 60 s gap | HOLD, modulo M5 (web) |
| Email codes: `crypto.getRandomValues`, 6 digits, hash-only, 10-min expiry, 5 tries, single-use, `fetchPendingEmailCode` always refuses | HOLD, modulo M4 (web) |
| `listMyTickets` only caller's; discount only with matching session | HOLD, modulo C2 and L3 (web) |
| Races fixed (buy/check-in/claim atomic) | PARTIAL — `checkIn`/`claimTicket` sound; `buyTicket`/`payShare` not provably (M3, C4 web); `syncOfflineQueue` regressed vs `checkIn` (M6 web) |
| SQL injection: none | HOLD — all Drizzle parametrised; no raw SQL in `server/` (only tests) |
| XSS: none | HOLD — no `dangerouslySetInnerHTML`/`innerHTML` in `client/src` (excl. vendored map bundle in `assets`); React escapes text; reference links use `rel="noreferrer"/"noopener"` |
| CSRF: none needed (body token, no cookie) | HOLD — no cookies; no CORS headers, so cross-origin JSON POST is preflight-blocked; form-encoded requests fail JSON parse |
| DB error leak (finding 12) | **FIXED** — `server/errors.ts` maps DB errors to `"Something went wrong. Try again."`, wired in `server/dispatch.ts:76`; `server/tests/errors.test.ts` exists |
| zod/nodemailer/vitest advisories | **FIXED** — zod 4.6.7, nodemailer 10.6.1, vitest ^5.1.2 |
| "One concurrent session by design" | STALE — migration 0017 multi-session exists, but H7 (web) remains |
| No admin role / in-memory limits / no CSP | STILL OPEN (H2, M5, M11 web) |
| Session fixation | NOT PRESENT — fresh random token on every sign-in/sign-up; client can't supply a token to sign-in. (Old tokens never revoked — H6 web.) |
| Test count "52 passed" | STALE — now **190 passed**; audit's own block still present at `server/tests/core.test.ts:537` (`describe("security audit 2026-11-25")`, 27 tests) |

### Verified clean (checked, no finding)
- **Template:** resale cap enforced at listing (`ask_price <= self.price`, `:387`) and
  re-checked in `buy_resale` (`:422`); vault accounting on the happy path (buy deposits
  exactly `price`, change returned; `settle` floors the organiser share, dust to venue,
  vault ends empty; split completion moves exactly `price` to revenue); check-in epoch gate
  (`epoch >= event_epoch`), proof must be of this event's ticket resource, `checked_in`
  asserted false then set true and written back in the same call — no double check-in path;
  no free mint / no check-in without a ticket (minting only in `buy` after payment and
  split completion after full price; NFT resources mintable/burnable/update by the component
  only); refund burns the ticket so it can't be refunded twice or checked in afterwards;
  refund refuses checked-in tickets; access control deny-all by default, `AllowAll` only
  for listed public methods, `cancel`/`settle`/`withdraw_organiser_early` owner-only (tests
  confirm non-owner settle/withdraw fail with "Access Denied").
- **Web:** SQL injection none; XSS none (as above); CSRF none needed (as above); no
  `console.log` of tokens/PINs/codes; DB error leak fixed.

### Test-coverage gaps (no test covers these)
Refund/resale ownership enforcement; resale-cap enforcement (`createResaleListing` /
`resellTicket` refusing above `priceLockedTari` — the audit's claim has no test behind it);
`claimTicket` double-claim / double-mint race (the audit says it is "covered by the
double-scan test", but that test exercises `checkIn` only); `saveTariConfig` /
`setEventStatus` session gating (only `createEvent`/`updateEvent` gating tested, despite
the audit's "19 gates" claim); `deleteAccount` auth gating; template: duplicate payers
(now covered by the new test), delist (no function to test), buy-after-settle same-epoch,
repeated early withdrawals (now covered), refund of a below-face resale ticket,
wrapped/huge bps (now covered), non-account payout addresses, refund after capacity is
consumed, split completing after cancel/settle.

### Action inventory (65) — auth verdict per action
29 actions touch `requireSessionProfile` / `isSessionValid`; 36 ungated, of which 7 mutate
outside the by-design auth endpoints. Ungated mutating: `createClaimLink`, `claimTicket`
(C3), `createSplit`, `payShare` (C4), `setChecklistItem`, `importReferenceEvents` (low, L9).
Ungated reads with impact: `chatAccess`, `listMessages` (H3), `getSoonStatus` (L5),
`getHealth` / `listMembers` / `listCollectibles` / `listFriends` / `organiserStats` /
`getDeFiOverview` (L2, mostly by design). Full per-action table is in
`~/workspace/security-audit-part-b.md` (the Part B working notes).

---

## 9. Priority order for fixes

1. **C1/C2** — wallet signature verification (account takeover + discount theft).
2. **C3/C4** — gate claim/split minting behind session + capacity + event-live.
3. **C5 + H1 (web)** — enforce on-chain buys server-side with real tx verification
   (parse result, require `Commit`, verify buy on the saved component, amount ≥ face,
   reject reused `txId`).
4. **H6/H7 (web)** — session expiry + per-account sessions.
5. **Template H2 → H1+H5 → H3** — H2/H1/H3 are done in the working tree (§7); H5 (refund
   reserve) and H4 (delist) remain, then M1/M3 (`!settled`/`!cancelled` asserts), M2
   (refund at last-paid price + decrement `sold`), M4 (validate payout addresses or
   pull-based payouts).
6. **H2 (web)** — organiser/admin role + `events.createdByAccountId`.
7. **H3–H5, H8–H11 (web)** — chat enforcement, resale ownership, frame/PIN/handle fixes,
   name-keyed identity → account ids, check-in organiser binding.
8. **Headers/deps** — `@vercel/node` upgrade (fixes all 4 npm vulns); `vercel.json`
   headers block; report-only CSP when time allows; next Tari test-tooling bump for the
   Rust advisories.
9. **Tests** — add the coverage-gap tests in §8 (refund/resale ownership, resale cap,
   claim double-claim, `saveTariConfig`/`setEventStatus` gating, `deleteAccount` gating).

## 10. Open items for the parent agent

- **O1 — git history secrets scan not done.** Needs a real clone (or GitHub
  secret-scanning) of `HeIsRav3n/doorlist`: `git log -p --all -S BREVO_API_KEY
  -S TURSO_AUTH_TOKEN -S TURSO_DATABASE_URL -S RESEND_API_KEY -S password`, or run
  GitHub secret-scanning on the repo. This sandbox had no `.git` and no authenticated `gh`.
- **O2 — fixes in §7 are uncommitted and unpushed.** Commit and push through the normal
  flow; the template fixes also need a republish (new WASM) before they protect the
  on-chain template.
- **O3 — live smoke test of the new headers on Render** after the next deploy (HSTS +
  `no-store` were verified on a throwaway local server only).
- **O4 — `npm audit` / `cargo audit` could not run in this sandbox** (registry 403;
  `cargo` audit not installed). The OSV fallback covered all 223 npm packages and all 402
  crates, but a clean `npm audit` run on a machine with registry access is still worth
  doing once.
- **O5 — the Muse artifact copy** (`~/workspace/ts-spaces/doorlist`) was not in scope and
  was not scanned; it carries the same web-app code shape and likely shares C1–C5/H6/H7.
