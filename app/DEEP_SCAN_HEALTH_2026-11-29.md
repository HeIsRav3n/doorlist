# Doorlist Deep Scan — Live Health Check

Checked live on **Sat 2026-11-29, 15:23–15:25 UTC** (09:23–09:25 CST). Every value below was observed in this run. Nothing is carried over from earlier checks. Where a check could not be run, that is stated.

## 1. Live site — https://doorlist-0zzy.onrender.com

| Check | Observed |
|---|---|
| GET / | HTTP 200, 0.60 s, 10,236 bytes |
| GET /healthz | HTTP 200, 0.54 s, body `{"ok":true}` |
| Live bundle | `assets/index-D658HqFh.js` (622,837 bytes, HTTP 200, 1.29 s) and `assets/index-D2LSZH2N.css` |
| Bundle match | Yes. `index-D658HqFh.js` is the expected bundle after the holder-name fix, which was server-only, so no bundle change was expected. |
| getHealth (POST /api/actions, 15:24:08 UTC) | `database: ok`, accounts **1**, events **2**, tickets **7**, referenceEvents **15**, indexerOk **true**, indexerVersion **0.57.0**, mainnet epoch **39713** |
| Response headers | `x-content-type-options: nosniff`, `x-frame-options: SAMEORIGIN`, `referrer-policy: strict-origin-when-cross-origin`, `permissions-policy: camera=(self), microphone=(), geolocation=(self)`, `cache-control: no-cache`. Served via Cloudflare in front of Render (`x-render-origin-server: Render`). |
| GET /api/actions | HTTP 405 `{"ok":false,"error":"Method not allowed"}` — correct, actions are POST only. |
| Secrets in served bundle | None found. No Brevo key, Turso URL, or token-like strings in the client bundle. |

## 2. Render

Not checked from the dashboard: no Render credentials or API key are available in this session, and none were requested. What the live site proves: the service is up, answers in ~0.5 s (warm, not a cold start), and serves the expected bundle. Last deploy commit and time could not be verified from the dashboard in this run.

## 3. Esmeralda indexer — https://ootle-indexer-a.tari.com

| Check | Observed |
|---|---|
| /health | `status: ok`, `version: 0.57.0`, `current_epoch: 13500`, `db_ok: true`, `epoch_manager_ok: true`, `network_ok: true` |
| /info | `version: 0.57.0`, `network: esmeralda`, `network_byte: 38`, `current_epoch: 13500` |
| Template `template_f59169…` | Present. GET /templates/f591690c… returns the Doorlist template (name `Doorlist`, functions `create_event`, `buy`, `claim_ticket`, `list_resale`, `check_in`, `mint_collectible`, `refund`, `stats`, and more). |
| Fresh demo component `component_30756c…` | Present, `verified: true`, state version 1, anchor epoch 13500. Full CBOR state decoded in this run: event name **"Doorlist Live Demo - First Door"**, price **10,000,000 µT (10 TARI)**, capacity **10**, sale_start_epoch **13498**, sale_end_epoch **13510**, event_epoch **13512**, refund_deadline_epoch **13511**, organiser_bps **8000**, venue_bps **2000**. |
| First on-chain buy tx `f9394969…` | Re-verified. Outcome **Commit**, total fees paid **6,840 µT**, finalized **2026-11-29 13:27:26 UTC**, created 13:27:16 UTC. Instructions on the tx itself: withdraw → PutLast 0 → buy on component_30756c… → PutLast 1 → deposit workspace {id: 1, offset: 0}. |

## 4. Mainnet indexer — https://indexer-a.ootle.tari.com

| Check | Observed |
|---|---|
| /info | `version: 0.57.0`, `network: mainnet`, `current_epoch: 39713` |
| Template lookup | HTTP 404: `{"error":"Template with address f591690c… not found"}` — confirmed, the template is still **not** on mainnet, as expected. |

## 5. UptimeRobot

Not checked. No UptimeRobot credentials or API key are available in this session. The two monitors (healthz and home) were reported Up at setup on 2026-11-25, but that is an old claim, not a live check. Do not treat it as current.

## 6. Demo readiness — "Doorlist Live Demo - First Door", Sun 29 Nov 2pm PST / 4pm CST, startsAt 2026-11-29T22:00:00Z

Live event data (listEvents, 15:24 UTC): status **live**, timezone America/Los_Angeles, capacity 10, **sold 6**, **checkedIn 1**, revenue **60 TARI**, 4 tickets left. The 1 checkedIn is the proven door scan of DL3RYP1WZT.

- Sale window: open at check time. Esmeralda epoch 13500, sale_end_epoch 13510 — 10 epochs of headroom.
- Watch item: Esmeralda epoch length is variable in the observed data (13497 → 13498 in ~24 min, then 13498 → 13500 in ~134 min). At the fast end of that range the sale window could close before the 22:00 UTC demo start; at the slow end it stays open well past it. The template rejects buys after sale_end (proven by the 29 Nov "Sale has ended" failure), so on-chain buys at demo time are not guaranteed.
- Mitigation, already in place: the demo's core flow does not depend on a fresh on-chain buy. The buy, the QR door check-in, and the collectible are already proven end to end, and the door check-in path is the app ledger (checkedIn 1 live in the database), not the on-chain `check_in` call, which also requires epoch ≥ 13512. App tickets (5 of the 6 sold are app records) are unaffected by the on-chain sale window.
- Action: re-check the Esmeralda epoch at ~20:00 UTC. If it is ≥ 13510, do not promise a live on-chain buy during the demo; demo the already proven flow instead.

## 7. Email path — Brevo

No test email was sent. Observable behaviour from the live bundle: the login gate presents **"Join with Email"** (4 occurrences in the served JS) with **"email verification"** and **"verification code"** flows, so the email signup path is present in the deployed app. Whether Brevo accepts a send right now was not tested, by design.

## 8. Security and code checks run in this scan

- Local web test suite (`npm test`, 15:25 UTC): **190 passed / 190**, 12 test files, 8.34 s. Includes the 2026-11-25 internal security audit tests (scrypt PIN hashing, ticket isolation — listMyTickets shows only the caller's own tickets).
- Served bundle contains no secrets (see section 1).
- Security headers present (see section 1).
- Known open items, unchanged by this scan: the internal audit is internal only, never a third-party audit; the Rooftop Sessions Vol. 1 event still carries timezone `"WAT"` (unanswered question, no change made); the repo is still private (verified separately, signed-out fetch 404); mainnet is not published.
- Not run in this scan: template Rust tests (needs the Tari toolchain), the Muse artifact copy's tests, UptimeRobot, Render dashboard.

## Verdict

| System | Status |
|---|---|
| Live site (Render) | UP — 200, ~0.5 s, expected bundle, DB ok |
| Esmeralda indexer | UP — v0.57.0, epoch 13500, template and demo component present and verified |
| Mainnet indexer | UP — v0.57.0, epoch 39713, template correctly absent (404) |
| On-chain buy proof | VERIFIED — tx f9394969…, Commit, 6,840 µT, 2026-11-29 13:27:26 UTC |
| Demo event data | LIVE — sold 6/10, checkedIn 1, revenue 60 TARI |
| Email signup path | PRESENT in deployed bundle, send not tested |
| Tests | PASS — 190/190 |
| UptimeRobot | NOT CHECKED — no credentials in this session |
| Render dashboard | NOT CHECKED — no credentials in this session |

One watch item before the 2pm PST demo: re-check the Esmeralda epoch at ~20:00 UTC. If it has reached 13510, the on-chain sale window is closed and the demo should show the already proven buy/check-in/collectible flow rather than a fresh on-chain buy. Everything else is healthy.
