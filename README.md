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

Access rules: deny-all by default; `buy`, `claim_ticket`, `list_resale`,
`buy_resale`, `check_in`, `refund`, `is_valid`, `event_info`,
`ticket_resource`, `stats` are `allow_all` (all real checks are in-method).
`cancel` and `settle` are owner-only (`OwnedBySigner`). Rules updater is
locked.

## Design decisions (honest limits)

- The 25% Tari-wallet discount is enforced in the Doorlist app server,
  NOT in this template. The on-chain price is the exact price quoted.
- Resale at or below face value is enforceable ONLY through this
  component's escrow. A plain NFT transfer between wallets bypasses any
  cap; the app must say so.
- A public `buy` call links the buyer's signer key to the purchase. Only
  the payment amount/recipient can be hidden (Sapient stealth payment),
  not the act of calling `buy`.

## Build and test

```sh
cargo test
cargo build --target wasm32-unknown-unknown --release
# WASM: target/wasm32-unknown-unknown/release/doorlist_template.wasm
```

Test results (2026-11-23): **11 engine tests pass, 0 fail** — exact
payment, overpayment change, underpay panic, sold-out panic, bad split
panic on create, check-in + double check-in, claim_ticket holder proof,
refund, resale over face rejected, resale at face value, non-owner
settle rejected + owner settle 80/20.

WASM size: **219,006 bytes (213.9 KiB)**. Under the 1 MiB hard cap, above
the 96 KiB quadratic-fee threshold, so publishing costs a size premium
(≈ 2–3 TARI by the official table: 128 KiB ≈ 0.87 TARI, 256 KiB ≈ 3.6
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
