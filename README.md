# Doorlist

Private, mobile first event tickets on Tari Ootle. Real tickets are ticket NFTs bought with real TARI through Sapient. At the door, one check in call proves the holder owns the ticket and that it is still valid, then mints a proof of attendance collectible. A second scan of the same code is refused.

Doorlist is an entry for the Tari November Build Contest.

Live app: https://doorlist-0zzy.onrender.com
Code: https://github.com/HeIsRav3n/doorlist
Licence: MIT

## Live demo and proof

The demo is proven end to end on Esmeralda, Tari testnet. Nothing below is a plan or a simulation. Each value was read back from the live Esmeralda indexer or from the live app.

Demo event: "Doorlist Live Demo - First Door", Sun 29 Nov 2026 2pm PST / 4pm CST, online, 10 tickets at 10 TARI.

| Item | Value |
|---|---|
| Template | `template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee` |
| Publish transaction | `4b5a5e44135458ed0b1439280d99be9f32d9409a4e1024f9be700b2d6dc66029` |
| Publish fee | 3,085,988 uT (3.086 TARI) |
| Publish epoch | 13380, finalized 2026-11-24 17:18:59 UTC, outcome Commit |
| Demo event component | `component_30756c5a9314307b9ad3a916e879fe88197b69d31f90ca5a7d09d844671b87b1` |
| First on chain buy | `f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5` |
| Buy | 1 ticket, full 10 TARI, fee 6,840 uT, finalized 2026-11-29 13:27:26 UTC, outcome Commit |
| Door check in | Door code `DL3RYP1WZT`, scan Valid, proof of attendance collectible minted, demo checked in 1 |

Verify it yourself:

- Template: https://ootle-indexer-a.tari.com/templates/f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee
- Demo event component: https://ootle-indexer-a.tari.com/substates/component_30756c5a9314307b9ad3a916e879fe88197b69d31f90ca5a7d09d844671b87b1
- Buy transaction: https://testnet-explorer.tari.mw/tx/f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5

Mainnet is not published. This entry runs on Esmeralda. There are no mainnet addresses in this file.

## Features

- Ticket NFTs bought with real TARI through Sapient
- QR door check in with a proof of attendance collectible minted only after a valid door scan
- Walletless claim tickets, so a friend without a wallet can still claim a ticket
- Capped resale through component escrow, never above face value
- Refunds from the template: the ticket is burned and the vault pays the buyer back in one call
- Organiser and venue settle split in basis points
- Group split buy, all or nothing, for one ticket
- Price lock at purchase
- Friends by handle or QR
- Holders only group chats, one per event
- Live map with event pins
- Avatars, including photo upload
- DeFi hub with the real revenue vault
- NFTs and collectibles view
- Gaming: 100 XP per real door check in only, streaks, quests, leaderboard
- Soon, Tari turtle mascot, lives in the app

## How it works

### Join

Join with email or join with a Tari wallet. Email join sends a verification code to the inbox. Wallet join links a Sapient wallet to the account. Sign in takes a user tag and a PIN. Login is required before the app opens.

### Buy

Pick an event on Discover and buy a ticket. The buy box shows the full price and what kind of ticket it is.

- A buy on Tari pays the full face price. On chain buys pay the full 10 TARI for the demo event. The 25% wallet discount does not apply to a ticket bought on Tari.
- A linked Tari wallet pays 25% less on an app ticket.
- A buy with no wallet linked stops and asks first: connect the wallet and buy on Tari, or buy an app ticket instead. It never issues an app ticket silently.
- The ticket is issued only after the wallet returns a transaction id. A failed payment issues nothing.
- The ticket QR encodes `DOORLIST:TICKET:<code>`. The code is also printed under the QR for typed entry.

### Door check in

The organiser opens the Organiser tab, picks the event, and scans the ticket QR with the camera. The scan checks the code against the tickets saved for that event.

- Valid: the ticket is marked checked in and the proof of attendance collectible is minted.
- Already used: a second scan of the same code is refused and the holder name is shown.
- Invalid: no live ticket with that code exists for that event.
- Offline mode queues a scan on the device and checks it against the saved tickets when signal returns.

The door greeting uses the signed in member name for the ticket, so a holder is greeted by name, not by an account number.

## Repo layout

| Path | What it holds |
|---|---|
| `Cargo.toml`, `src/`, `tests/` | The Doorlist Ootle template (Rust) |
| `app/` | The Doorlist web app (TypeScript, Vite, React) |
| `app/server/` | Server actions, dispatch, database access |
| `app/client/src/` | App screens and components |
| `app/drizzle/` | Database migrations 0001 to 0018 |
| `app/SECURITY_AUDIT.md` | Internal security audit, 2026-11-25 |
| `app/DEPLOY_STATUS.md` | Deploy log, newest first |
| `PUBLISH.md` | Template publish runbook |
| `MAINNET_CHECKLIST.md` | Mainnet steps, kept as record only |
| `CONTEST_SUBMISSION_DRAFT.md` | Contest reply draft, not posted from here |

## The template

Pinned stack: `tari_template_lib =0.41.0`, `tari_template_test_tooling =0.54.0`.

WASM: 278,335 bytes, SHA256 `a8900d0029a7663a19cac78d7ee324e9317bf21196c2207b4b0ddbb9e6980f4f`. Under the 1 MiB hard cap, above the 96 KiB fee threshold, so publishing costs a size premium.

### Functions

| Function | What it does |
|---|---|
| `create_event` | Creates the event component, the locked mint ticket NFT resource, and an empty TARI revenue vault. The organiser and venue split must add to 10000 basis points. |
| `buy` | Exact price buy. Returns the ticket NFT and the change. Refuses underpayment, a closed sale window, a cancelled event, or a sold out event. |
| `claim_ticket` | Walletless claim check: proves the presenter holds the ticket NFT for this event and the ticket is live. |
| `list_resale` | Lists a ticket in component escrow, capped at face value. Refuses any ask above face value. |
| `buy_resale` | Buys an escrow listed ticket. The seller is paid and the NFT goes to the buyer. |
| `check_in` | Door check in. The proof must be of this event ticket NFT and contain this ticket id. Marks the NFT used. A second check in is refused. The door opens at the event epoch. |
| `mint_collectible` | Mints the proof of attendance collectible for a ticket that has really been checked in. One per ticket. |
| `mint_soon_collectible` | Mints the limited edition Soon collectible, same proof and check in rule, once per ticket holder. |
| `withdraw_organiser_early` | Owner only, before settle. Withdraws part of the revenue early, capped at the organiser share of the revenue held at the time. |
| `create_split_buy` | Creates an all or nothing group split buy for one ticket. The share price times the shares must equal the ticket price exactly. |
| `pay_split_share` | Pays one share, returns change. When the last share lands, the ticket mints to the split leader. |
| `refund_split` | After the split expiry, when it never completed, refunds every payer from the split escrow. |
| `refund` | Burns the ticket NFT and pays face value from the revenue vault to the buyer, in one call. |
| `cancel` | Owner only. Cancels the event. Refunds open to every holder. |
| `settle` | Owner only, after the event starts. Pays organiser and venue by basis points, dust to the venue. The revenue vault ends empty. |
| `ticket_transfer` | Plain transfer of a ticket NFT to another account. No payment is taken and no price is checked. |
| `is_valid`, `event_info`, `event_board`, `ticket_resource`, `collectible_resources`, `stats` | Read only getters. |
| `leaderboard`, `xp_for`, `streak_for`, `record_checkin_streak` | Gaming reads. XP is 100 per real check in. |

Access rules are deny all by default. `cancel`, `settle`, and `withdraw_organiser_early` are owner only. The rest are open, with every real check inside the method.

### Honest limits

- The 25% wallet discount is enforced in the app server, not in this template. The on chain price is the exact price quoted.
- Resale at or below face value is enforceable only through this component escrow. A plain NFT transfer between wallets bypasses any cap. `ticket_transfer` is that plain transfer, on purpose, with no price check and no payment. Use it for gifts and genuine transfers, not for capped resale.
- A public `buy` call links the buyer signer key to the purchase. Only the payment amount and recipient can be hidden, with a Sapient stealth payment, not the act of calling `buy`.
- Collectibles and Soon are minted only after a real `check_in` on the ticket NFT itself. A ticket that was never scanned at the door gets no collectible.
- XP is awarded only inside `check_in`. There is no function that awards XP on its own, so the leaderboard cannot be farmed without attending.
- Streaks and XP are stored per ticket inside one event component. A streak across several events is not stored on chain here. The app reads XP from every event component and builds the cross event streak itself.

### Build and test the template

```sh
cargo test
cargo build --target wasm32-unknown-unknown --release
# WASM: target/wasm32-unknown-unknown/release/doorlist_template.wasm
```

Template engine tests: **18 of 18 pass, 0 fail**, through the real Ootle engine. Publish from the wallet daemon web UI at `http://localhost:5100`, following `PUBLISH.md`. Never publish a WASM whose hash you have not just checked.

## The app

TypeScript, Vite, React, Drizzle, Turso, Brevo email, plain Node server. The live app runs on Render, free plan, region Ohio. The client posts to the relative path `/api/actions`. An older Netlify deploy exists, but its build credits are used up, so it serves an old build and is not the live link.

### Run it locally

```sh
cd app
npm install
cp .env.example .env
npm run migrate
npm run seed
npm run dev
```

`npm run migrate` applies the migrations in `app/drizzle/`. `npm run seed` seeds the demo event and the reference events. Omit `TURSO_DATABASE_URL` to use the local file database instead of Turso.

Other commands, all run from `app/`:

```sh
npm test        # web app tests, 190 of 190
npm run typecheck
npm run build
npm run build:server
node dist-server/render-server.mjs   # serves the built client, /api/actions, and /healthz
```

### Environment variables

| Variable | What it is |
|---|---|
| `TURSO_DATABASE_URL` | Turso database URL. Omit it for the local file database. |
| `TURSO_AUTH_TOKEN` | Turso auth token, read and write. |
| `BREVO_API_KEY` | Brevo v3 API key. Brevo is the live email path. |
| `EMAIL_FROM` | Sender address, `officialdoorlist@gmail.com`. |
| `EMAIL_IMAGE_BASE_URL` | Base URL for the logo and Soon images in Brevo email. Set it to the live site URL. |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Gmail SMTP fallback. Render blocks outbound SMTP ports, so this does not work on Render. |
| `RESEND_API_KEY` | Resend fallback. Its free test sender can mail only the Resend account owner's own address. |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob for avatar uploads. Omit it to store uploaded photos as data URLs in the profile row. |

Never commit a secret. Values live in the host dashboard only.

### Deploy

Render, root directory `app`, free plan. Build command: `npm install && npm run migrate && npm run seed && npm run build && npm run build:server`. Start command: `node dist-server/render-server.mjs`. Health check: `/healthz`. The free service sleeps after 15 minutes idle and takes about a minute to wake, so warm the URL up before a demo.

## Security

Internal security audit done 2026-11-25, in `app/SECURITY_AUDIT.md`. It is an internal audit, not a third party audit. It found and fixed session auth, scrypt PINs with lockout, ticket isolation, rate limits on email codes, discount binding to the signed in account, and race fixes on buy, claim, and check in. The template review found no template flaw and changed no template code.

External monitoring is live: UptimeRobot free, 5 minute checks on the app home page and on `/healthz`, both Up, alerts to the owner.

## Status and roadmap

Done:

- Template published on Esmeralda and verified on the indexer
- Demo event created on chain, with a fresh event after the first sale window closed
- First real on chain ticket sale, full 10 TARI, outcome Commit
- QR door check in proven live, proof of attendance collectible minted
- Internal security audit and external monitoring live
- App tests 190 of 190, template tests 18 of 18, Muse app copy 76 of 76 client and 74 of 74 server

Still to do:

- Make the repo public before the contest reply goes out
- Publish the announcement and post the contest reply, deadline 1 Dec 2026 00:00 UTC
- Mainnet publish, when funding exists. It is out of scope before the deadline: no mainnet XTM or TARI balance has been verified anywhere, and the last safe burn start passed on Fri 28 Nov 2026. See `MAINNET_CHECKLIST.md`.

## Licence

MIT. See the licence header in the repo or the MIT licence text in the contest submission draft.
