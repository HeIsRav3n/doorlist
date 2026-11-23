# Doorlist template

Private, mobile-first event tickets on Tari Ootle. One component per event:
the organiser creates the event, buyers pay exact price in TARI and receive
a locked-mint ticket NFT, the door checks the holder in with a proof of that
NFT, and revenue settles to organiser and venue by basis points (dust to the
last share).

Pinned stack: `tari_template_lib =0.41.0`, `tari_template_test_tooling
=0.54.0` (the proven mainnet-published pair, ootle-split).
Licence: MIT.

## Template functions

| Function | What it does |
|---|---|
| `create_event(name, price, capacity, sale_start, sale_end, event_epoch, refund_deadline, organiser, venue, organiser_bps, venue_bps)` | Creates the event component, allocates addresses, builds the locked-mint ticket NFT resource (`mintable` + `burnable` + `update_non_fungible_data` = this component only, `LOCKED`), and an empty TARI revenue vault. Split must add to 10000 bps. |
| `buy(payment: Bucket) -> (Bucket, Bucket)` | Exact-price buy. Returns (ticket NFT, change). Panics on underpayment, closed sale window, cancelled event, or sold out. |
| `claim_ticket(ticket_id, badge: Proof) -> bool` | Walletless-claim verification: proves the presenter holds the ticket NFT for this event and the ticket is live. `buy` already puts the NFT in the buyer's hands, so there is no voucher to claim. |
| `list_resale(ticket: Bucket, seller, ask_price)` | Lists a ticket in component escrow, capped at face value. Panics above face value. |
| `buy_resale(ticket_id, payment: Bucket) -> (Bucket, Bucket)` | Buys an escrow-listed ticket; the seller is paid, the NFT goes to the buyer. Returns (ticket, change). |
| `check_in(ticket_id, badge: Proof)` | Door check-in. The proof must be of this event's ticket NFT and contain this ticket id. Marks the NFT used. Double check-in panics. Door opens at the event epoch. |
| `refund(ticket: Bucket, buyer)` | Burns the ticket NFT and pays face value from the revenue vault to the buyer, atomically. Before the refund deadline, or any time after cancellation. |
| `cancel()` | Owner only. Cancels the event; refunds open to every holder. |
| `settle() -> (Amount, Amount)` | Owner only, after the event starts. Pays organiser/venue by bps, rounded down, dust to the venue; the revenue vault ends empty. |
| `is_valid(ticket_id) -> bool` | Read-only liveness (not checked in, not cancelled). Does NOT prove the holder. |
| `event_info()`, `ticket_resource()`, `stats()` | Read-only getters. |

## Expansion: all four Ootle areas (2026-11-23)

### NFTs

| Function | What it does |
|---|---|
| `mint_collectible(ticket_id, badge) -> Bucket` | Mints the proof-of-attendance collectible NFT for a ticket that has really been checked in. Proof must be of this event's ticket NFT and contain the ticket id. One per ticket. |
| `mint_soon_collectible(ticket_id, badge) -> Bucket` | Mints the limited edition Soon collectible, same proof + check-in rule, once per ticket holder, so total supply can never exceed the event capacity. |
| `collectible_resources() -> (ResourceAddress, ResourceAddress)` | (attendance collectible resource, Soon resource). |

### DeFi

| Function | What it does |
|---|---|
| `withdraw_organiser_early(amount) ` | Owner only, before settle. Withdraws part of the revenue early, capped at the organiser's bps share of the revenue currently held; the cap is recomputed from the live balance, so repeated withdrawals can never take more than the organiser's share in total. |
| `create_split_buy(split_id, share_price, shares, expiry_epoch, payers)` | Creates an all-or-nothing group split buy for one ticket. `share_price * shares` must equal the ticket price exactly. The first payer is the split leader and receives the ticket on completion. |
| `pay_split_share(split_id, payment, payer) -> Bucket` | Pays one share, returns change. When the last share lands, the ticket mints to the split leader and the full price moves from the split escrow into the revenue vault. Nothing mints before every share is paid. |
| `refund_split(split_id)` | After the split expiry, when it never completed, refunds every payer who paid their share back from the split escrow. Cannot refund a completed split. |

### Gaming

| Function | What it does |
|---|---|
| `check_in` (expanded) | Still the door check-in, and now also awards 100 XP and records a streak of 1 for the ticket, inside the same transaction. XP is only written here; there is no free award function. |
| `leaderboard() -> Vec<(u64, u64)>` | Top holders by XP: up to 5 (ticket number, XP), highest first, ties by lowest ticket number. |
| `xp_for(ticket_id) -> u64` | XP earned by a ticket (100 per real check-in). |
| `streak_for(ticket_id) -> u64` | Check-in streak recorded for a ticket. |
| `record_checkin_streak(ticket_id, badge) -> u64` | Badge-proved read-back of the recorded streak. Awards nothing and changes no state. |

### Applications

| Function | What it does |
|---|---|
| `event_board() -> (String, Amount, u64, u64, u64, bool, bool, Amount, u64)` | Public board read for one event: name, price, capacity, sold, event epoch, cancelled, settled, revenue held, early withdrawn by the organiser. |
| `ticket_transfer(ticket, to)` | Plain transfer of a ticket NFT to another account. No payment is taken and no price is checked. |

Access rules: deny-all by default; `buy`, `claim_ticket`, `list_resale`,
`buy_resale`, `check_in`, `refund`, `mint_collectible`,
`mint_soon_collectible`, `create_split_buy`, `pay_split_share`,
`refund_split`, `record_checkin_streak`, `leaderboard`, `xp_for`,
`streak_for`, `event_board`, `ticket_transfer`,
`collectible_resources`, `is_valid`, `event_info`,
`ticket_resource`, `stats` are `allow_all` (all real checks are in-method).
`cancel`, `settle` and `withdraw_organiser_early` are owner-only
(`OwnedBySigner`). Rules updater is locked.

## Design decisions (honest limits)

- The 25% Tari-wallet discount is enforced in the Doorlist app server,
  NOT in this template. The on-chain price is the exact price quoted.
- Resale at or below face value is enforceable ONLY through this
  component's escrow. A plain NFT transfer between wallets bypasses any
  cap; the app must say so. `ticket_transfer` is that plain transfer,
  on purpose, with no price check and no payment: use it for gifts and
  genuine transfers, not for capped resale.
- A public `buy` call links the buyer's signer key to the purchase. Only
  the payment amount/recipient can be hidden (Sapient stealth payment),
  not the act of calling `buy`.
- Collectibles and Soon are only minted after a real `check_in` on the
  ticket NFT itself. A ticket that was never scanned at the door gets
  no collectible, and no function mints one freely.
- XP is only awarded inside `check_in`. There is no function that awards
  XP on its own, so the leaderboard cannot be farmed without attending.
- Streaks and XP are stored per ticket inside this one event component.
  A streak across several events is not stored on-chain here; the app
  reads XP from every event component and builds the cross-event streak
  itself. Do not claim a cross-event on-chain streak from this template.
- A split buy covers one ticket, split among its payers; the ticket goes
  to the split leader (first payer). Shares are refunded only after the
  split expiry, and only if the split never completed.
- Early organiser withdrawals are capped at the organiser's bps share of
  revenue held at the time of the withdrawal. They reduce what `settle`
  later pays out; they do not create new money.

## Build and test

```sh
cargo test
cargo build --target wasm32-unknown-unknown --release
# WASM: target/wasm32-unknown-unknown/release/doorlist_template.wasm
```

Test results (2026-11-23): **18 engine tests pass, 0 fail** — the
original 11 (exact payment, overpayment change, underpay panic,
sold-out panic, bad split panic on create, check-in + double check-in,
claim_ticket holder proof, refund, resale over face rejected, resale at
face value, non-owner settle rejected + owner settle 80/20) plus 7 new:
collectible only after a real check-in and only once, Soon once per
ticket holder, early organiser withdraw capped at the organiser's
share + non-owner rejected, split buy mints only when every share is
paid, split buy refunds all shares after expiry, check-in awards 100
XP + leaderboard ranks holders, event board read + plain ticket
transfer to a new holder who can then check in.

WASM size: **278,335 bytes (271.8 KiB)**. Under the 1 MiB hard cap, above
the 96 KiB quadratic-fee threshold, so publishing costs a size premium
(≈ 3–4 TARI by the official table: 256 KiB ≈ 3.6 TARI, 512 KiB ≈ 14
TARI). The wallet daemon runs `wasm-opt` before publishing, which
usually shrinks it further.

## Publish (NOT done yet)

1. Install/start the wallet daemon: `tari_ootle_walletd --network
   esmeralda` (testnet first) or `--network mainnet`, web UI at
   http://localhost:5100. Fund a fee account with TTARI (Esmeralda) /
   TARI (mainnet).
2. In the wallet UI: Publish Template, upload the release WASM, Estimate
   Fee, Publish Template. Record the template address, the component
   address from `create_event`, and the publish transaction hash.
3. Drive it end to end with Sapient on Esmeralda, read state via the
   public Esmeralda indexer, then repeat on mainnet.
4. Still needed before any publish: a Tari payment address for the
   submission, and a decision on the first real event to run.

No template address or transaction hash exists yet — nothing has been
published to Esmeralda or mainnet, and no transaction has been submitted.
