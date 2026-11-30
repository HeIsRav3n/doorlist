# Doorlist — Tari November Build Contest submission draft

Status: DRAFT ONLY. Do not post anything yet.
Post only AFTER every placeholder below is filled with a real verified value, the repo is public, and the announcement is published.

Last updated: 2026-11-29 ~16:00 CST / 22:00 UTC. Test counts now web 226/226, Muse app 77/77 client + 74/74 server (v62, gate fixes ported). Door check-in proven (checkedIn 1, DL3RYP1WZT Valid, collectible minted). README rewritten and pushed, commit 42bfafd2. Security fixes done and live (web 5 batches on main through 52949228, gate fixes 685815c3 + 2084fd5d, head now 2084fd5d). Promo video ready, v2.1, 86 seconds, 1920x1080, 10.7 MB, at workspace/doorlist-video/doorlist-promo.mp4 — post it as the announcement. Repo re-checked still private 2026-11-29 16:00 CST (signed-out fetch returns 404). Live site re-checked warm 2026-11-29 16:00 CST: /healthz {"ok":true}. Mainnet settled OUT — its lines are removed from the posted reply below, do not re-add them. Live app link corrected: the public live app is now **https://doorlist-0zzy.onrender.com** (Render, free plan, Ohio, head 2084fd5d, bundle index-C6k9C96l.js, verified live 2026-11-29 ~16:00 CST: /healthz {"ok":true}). The Netlify site https://doorlist-18kn.netlify.app/ is on an OLD build (credits exhausted 2026-11-24, deploys Skipped, reset Dec 24, 2026 — after the deadline) — do not use it as the app link. The Muse app copy has NO public link (server-backed artifacts cannot be shared by link) — do not list it.
Email: Brevo, sender Doorlist <officialdoorlist@gmail.com> (Verified in Brevo), v3 API key "doorlist-render" on Render, 300 emails/day free. Live email code delivery verified in a real inbox. (Superseded: the earlier Resend and Gmail SMTP notes are removed — Resend cannot send from officialdoorlist@gmail.com without a verified domain and remains only as an unused fallback in code; no Gmail App Password was ever created.)
Tests 2026-11-29: web port **226/226**, Muse app **77/77 client + 74/74 server** (v62 gate-fix port), template engine **18/18** (published v2). Internal security audit done 2026-11-25 (app/SECURITY_AUDIT.md, commit eecbd778 — session tokens, scrypt PINs, ticket isolation, rate limits, race fixes; this is an INTERNAL audit, NOT a third-party audit). External monitoring live 2026-11-25: UptimeRobot free, 5-minute checks on https://doorlist-0zzy.onrender.com/healthz and https://doorlist-0zzy.onrender.com, both Up, alerts to ravnnft@gmail.com.
PUBLISHED ON ESMERALDA 2026-11-24, verified live on the Esmeralda indexer: template address template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee, publish tx 4b5a5e44135458ed0b1439280d99be9f32d9409a4e1024f9be700b2d6dc66029, fee 3,085,988 uT (3.086 tTARI), epoch 13380, finalized 2026-11-24 17:18:59 UTC, outcome Commit, author public key 78f62bc6b868b4c7f1b5e4b0449baa533cb03132cf4f23c2dd05dcaa6d18cc4f, publisher account Doorlist 1 component_2edfe56c50c88c25e8aa82751c246401a722cba76e46760ab8a182bddd50c984, Esmeralda address otl_esm_10rmzh34cdz6v0ud4ujcyfxa22v7tqvfjea8j8skaqhw25mgce384q329rx85tly73l4vawv74m9zkw9edpd6p7lsdp43v74lq6eawtsmsjwcq, balance after publish 496.914012 tTARI. Indexer: https://ootle-indexer-a.tari.com/templates/f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee — template name Doorlist, functions create_event, buy, claim_ticket, list_resale, buy_resale, check_in, mint_collectible, mint_soon_collectible, withdraw_organiser_early, create_split_buy, pay_split_share, refund_split, ticket_transfer, refund, cancel, settle, is_valid, event_info, event_board, record_checkin_streak, xp_for, streak_for, leaderboard, ticket_resource, collectible_resources, stats. Wired into Doorlist tari_config (network esmeralda, templateAddress set).
ON-CHAIN EVENT CREATED ON ESMERALDA 2026-11-25 ~08:08 CST, verified live on the Esmeralda indexer 2026-11-25 14:36 UTC (HTTP 200, version 0, state up, Doorlist functions in substate): component address **component_8efa87085e3d61a468b5dc96ea79edfde7e0f3379dfbb859b0fba3bfe7e35cde**, saved in tari_config. The create-event tx hash was NOT captured (the user did not send it, and the app saves only the component address) — it stays a placeholder, do not invent one. The on-chain create was unblocked by two fixes on 2026-11-25: commit 2dae176b (CallFunction must be { address: bare 64-hex, function, args } with each arg a CBOR Literal) and commit 20740955 (server dryRunCreateEvent pre-flight, wallet dry run capped 45s, "Continue anyway" path when the wallet cannot reach the indexer).
FRESH DEMO EVENT 2026-11-29 ~07:10 CST: the first demo event's sale had ended before the demo (sale_end 13490, buy attempt 2026-11-29 ~06:46 CST failed "Sale has ended", tx 156f7d2232df05a0918c5211e6c0c7fb8826384b3696215962875a55b7f6eac7, fee 2644 uT, no ticket). A fresh demo event was put on Tari from Live ("Put a fresh demo event on Tari", short window saleEnd live+12, event live+14): component **component_30756c5a9314307b9ad3a916e879fe88197b69d31f90ca5a7d09d844671b87b1**, verified on the Esmeralda indexer (HTTP 200, state up, event name "Doorlist Live Demo - First Door", epoch 13498). Its create tx hash was shown only truncated in the app, 5aa705a52a…77012f — full hash NOT captured, do not invent it. This fresh component replaces component_8efa…e35cde in tari_config.
ON-CHAIN TICKET SALES: **1 real on-chain sale, 2026-11-29 ~07:28 CST.** Ticket issued, door code DL3RYP1WZT, full 10 TARI, paid on Tari from the fresh event. Buy tx **f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5**, verified on the Esmeralda indexer: outcome Commit, fee 6,840 uT, finalized 2026-11-29 13:27:26 UTC, instructions withdraw → PutLast 0 → buy → PutLast 1 → deposit workspace {id: 1, offset: 0} (the ticket deposit fix, web commits d9405458 + 576cad4c, Muse v59). Demo sold 5 → 6, tickets 6 → 7, revenue 50 → 60 TARI. The other 5 demo tickets sold are APP RECORDS, not on-chain tickets — do not present them as on-chain sales. DOOR CHECK-IN DONE 2026-11-29 ~07:57 CST: DL3RYP1WZT re-scanned in Organiser door mode after the scan fix, "Valid. Welcome in, 1. Proof of attendance collectible minted." Verified live: demo checkedIn 0 → 1, sold 6, revenue 60 TARI, epoch 39709. Full demo flow proven end to end: buy on Tari → QR check-in → collectible. (The greeting showed account id "1" instead of holder name RAV3N; fix DONE web ~08:05 CST and Muse artifact port DONE, both live — server uses the signed-in member's displayName, migration backfills the numeric name.)
MAINNET SETTLED OUT 2026-11-29: the last safe burn morning passed Fri Nov 28 with no burn started and no mainnet publish. All [MAINNET …] placeholders are REMOVED from the posted reply — do not fill them, do not re-add the lines. The rest of this section is kept as record only. MAINNET, verified 2026-11-25 14:36 UTC: mainnet indexer live (https://indexer-a.ootle.tari.com, version 0.56.0, epoch 39432). The Esmeralda template is NOT on mainnet (indexer returns 404, "Substate template_f591690c… not found"). NO mainnet template address, NO mainnet publish tx, NO mainnet component — burn NOT started, mainnet publish NOT done. Mainnet funding state: mainnet Doorlist wallet-daemon account component_e52d45b7672e30084898a3c81265eb45140d153a2005b3e6848d4c8deb65be3a, address otl_1a247d7hmznhculz87grzj8cntyt072f98ccv4tup664u4wwr8cydf7kh6z3s63uu02t0ynv9h8suqdafjywekwty7lfzy74p90q4u2c3n673e, Balance 0 as of 2026-11-24 morning (user screenshot). Universe mainnet wallet 0 XTM (user screenshot 2026-11-24 ~03:06 PST). Sapient wallet otl_1jf3… balance never verified. No mainnet XTM/TARI balance has been verified anywhere, and no mainnet L1 address has been given by the user (only a testnet L1 address f29tK13L… was given for the Esmeralda faucet). The mainnet publish fee will be roughly 3-4 TARI for the 278,335-byte WASM (Esmeralda cost 3,085,988 uT), plus create_event and test-buy fees — fund at least 10-20 XTM/TARI to be safe. An L1 burn claim needs ~780 base-layer confirmations, ~26 hours (thread 521 #18, Kylne700). A burn started Wed 25 Nov ~08:36 CST / 14:36 UTC becomes claimable ~Thu 26 Nov ~10:36 CST / 16:36 UTC, leaving room to publish, create the event, and run the 29 Nov demo before the 1 Dec 00:00 UTC deadline. A burn started after Fri 28 Nov leaves no safe margin — do not start one then. The burn cannot be started from here: it needs the user's own Universe wallet / seed / PIN and real mainnet XTM, which Muse does not hold and will not invent. See MAINNET_CHECKLIST.md for the exact steps, owner of each step, and deadline math.
Repo: HeIsRav3n/doorlist is still PRIVATE (verified 2026-11-24; re-checked 2026-11-29 16:00 CST, still private). Head is now 2084fd5d (gate fixes + security fixes live). Template v2 commit is still 22a1dd5f3bc2d0169c4bca7a82c3de75762c920e. Vercel import is DEAD, not pending: signed in as iamrav3n, every scope selector lists only the Overdue team rav3ns-projects-8355849a, $40 invoice unpaid, no personal destination exists. Netlify is superseded by Render (see app link above).

Contest: Tari November Build Contest, MVP
Thread: https://community.tari.com/t/november-build-contest-thread-mvp/520
Deadline: 1 Dec 2026 00:00 UTC (Sun 30 Nov 2026 4pm PST)
Prizes: 1,000,000 / 500,000 / 250,000 XTM
Judged by: Tari Council
Licence: MIT

## Before posting checklist

1. Fill in the Esmeralda template address and publish transaction hash. DONE (above).
2. Fill in the Esmeralda component address. DONE — fresh component component_30756c5a9314307b9ad3a916e879fe88197b69d31f90ca5a7d09d844671b87b1, verified on the Esmeralda indexer 2026-11-29 (replaces component_8efa…e35cde, whose sale had ended).
3. Fill in the Esmeralda create-event tx hash. OPEN for the fresh event — shown only truncated, 5aa705a52a…77012f, do not invent the full hash.
4. Complete at least one real on-chain ticket buy (Esmeralda now, mainnet if published) and fill in its tx hash. DONE — 1 on-chain sale, tx f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5, outcome Commit, fee 6,840 uT, finalized 2026-11-29 13:27:26 UTC.
5. Mainnet lines: REMOVED — mainnet settled out (last safe burn morning passed Fri Nov 28, no burn, no publish). Delete the mainnet lines from the posted reply instead of filling them; see the MAINNET note in the header.
6. Fill in the Doorlist app link with the real public link. DONE — https://doorlist-0zzy.onrender.com (Render, verified live 2026-11-25 14:36 UTC).
7. Make the code repo public, or confirm the judges can see it. OPEN — repo https://github.com/HeIsRav3n/doorlist is currently private, re-checked 2026-11-29 14:58 UTC (signed-out fetch returns 404). A private repo link will not let the Tari Council review the code. User click only: Settings → General → Danger Zone → Change visibility → Change to public.
8. Publish the Bluesky or Reddit or Medium announcement first, then paste its link into the thread reply. OPEN — X alone does not count. The announcement video is ready: workspace/doorlist-video/doorlist-promo.mp4, v2.1, 86 seconds, 1920x1080, 10.7 MB, one voice, real proof on screen, email verification scene included.
9. Keep all contest details OUT of the Doorlist app itself. The app stays plain, no pitch, no contest copy.

## Placeholders left in this draft

- [APP LINK] — https://doorlist-0zzy.onrender.com — VERIFIED live and public 2026-11-25 14:36 UTC, GET 200, /healthz {"ok":true}, getHealth ok. (Netlify https://doorlist-18kn.netlify.app/ is on an old build — superseded, do not use.)
- [ESMERALDA TEMPLATE ADDRESS] — template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee — VERIFIED 2026-11-24 on the Esmeralda indexer.
- [ESMERALDA PUBLISH TX HASH] — 4b5a5e44135458ed0b1439280d99be9f32d9409a4e1024f9be700b2d6dc66029 — VERIFIED 2026-11-24, outcome Commit, fee 3,085,988 uT, epoch 13380, finalized 2026-11-24 17:18:59 UTC.
- [ESMERALDA COMPONENT ADDRESS] — component_30756c5a9314307b9ad3a916e879fe88197b69d31f90ca5a7d09d844671b87b1 — VERIFIED 2026-11-29 on the Esmeralda indexer (HTTP 200, state up). Fresh event, replaces component_8efa87085e3d61a468b5dc96ea79edfde7e0f3379dfbb859b0fba3bfe7e35cde (sale ended 13490).
- [ESMERALDA CREATE EVENT TX HASH] — fresh event: shown only truncated, 5aa705a52a…77012f. Do not invent the full hash.
- [ON-CHAIN BUY TX HASH] — f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5 — VERIFIED 2026-11-29, outcome Commit, fee 6,840 uT, finalized 13:27:26 UTC. 1 on-chain sale; the other 5 demo tickets are app records, not on-chain.
- [MAINNET TEMPLATE ADDRESS] — REMOVED. Mainnet settled out 2026-11-29, do not fill.
- [MAINNET PUBLISH TX HASH] — REMOVED, see above.
- [MAINNET COMPONENT ADDRESS] — REMOVED, see above.
- [ANNOUNCEMENT LINK] — DONE: https://www.youtube.com/watch?v=cOqPdUHpz0k (YouTube, RAV3Ñ NFT channel, published 2026-11-29 ~16:14 CST, Public, verified on the watch page).

Nothing else in this draft is invented. The template IS published on Esmeralda (address and tx hash above, verified on the indexer 2026-11-24); the on-chain demo event component IS created on Esmeralda (address above, verified on the indexer 2026-11-25); the 500 tXTM burn claimed and 500 tTARI was sent to the Doorlist 1 Esmeralda wallet, leaving 496.914012 tTARI after the 3.086 tTARI publish fee. Still outstanding before posting: the Esmeralda create-event tx hash (unknown), the repo made public, the announcement link. Mainnet is settled out and its lines are removed from the posted reply. Email works on Render via Brevo (verified in a real inbox). Turso is wired live on Render.

## Mainnet funding — exact next steps (SETTLED OUT 2026-11-29 — kept as record only, do not act on it)

Mainnet is BLOCKED by 0 funds. No mainnet XTM/TARI has been verified in any wallet the user has shown: Universe mainnet 0 XTM, wallet-daemon mainnet Doorlist account Balance 0, Sapient wallet otl_1jf3… balance never verified. Muse holds no seed, no PIN, and no mainnet L1 address, so the burn cannot be started from here. Full step-by-step with owners, status and deadlines: see MAINNET_CHECKLIST.md in this same folder.

Cheapest real way to get mainnet TARI, in order:
1. Check first whether the user already holds mainnet XTM/TARI somewhere not yet shown: Sapient wallet otl_1jf3uwhsklxg7dck47z92guwjfey7llmfttunwwea08l8tlepcggu4xfxmtl5uj7g309m68yw7kwfkwaa5eglhadhhmrry6q4nfmas4qa85kf8 (balance never verified — open Sapient on mainnet and read the balance), and the Tari payment address 129izhTa1tpEdV96GHuLpyD4zCLDW8muaRNrg6WejJPqTqSH8zgAoZQda5wToWwr5eKoWaPLyKMVQAKZwv7BhMxeGX5. If either holds ≥10-20 XTM, use that — no purchase needed.
2. If neither holds funds: buy mainnet XTM on an exchange that lists Tari (XTM) and withdraw it to the user's mainnet Tari L1 address, or ask in the Tari community / Discord for a small amount (~20 XTM) to the mainnet Doorlist Ootle address otl_1a247d7hmznhculz87grzj8cntyt072f98ccv4tup664u4wwr8cydf7kh6z3s63uu02t0ynv9h8suqdafjywekwty7lfzy74p90q4u2c3n673e, explaining it is the publish fee for a contest entry. There is no mainnet faucet verified in the research — do not assume one exists.
3. Burn (user taps, in Tari Universe on MAINNET — same flow as the Esmeralda burn on 2026-11-24, which took ~3-4 hours for 105 confirmations): open Universe, switch to Mainnet, open Burn to Ootle, select "My Ootle account", amount 20 XTM (covers the ~3-4 TARI publish fee plus create_event and a test buy, with margin; minimum needed is ~5 XTM), tick the warning checkbox, tap Review burn and confirm. Then wait ~780 base-layer confirmations, ~26 hours at 2-minute blocks. A burn started Wed 25 Nov ~08:36 CST / 14:36 UTC is claimable ~Thu 26 Nov ~10:36 CST / 16:36 UTC. Burns made from that wallet claim automatically in Universe — do not paste a proof unless Universe asks for one.
4. After the claim lands in Universe (revealed or private TARI), send it to the mainnet Doorlist Ootle account in the wallet daemon: address otl_1a247d7hmznhculz87grzj8cntyt072f98ccv4tup664u4wwr8cydf7kh6z3s63uu02t0ynv9h8suqdafjywekwty7lfzy74p90q4u2c3n673e, account component_e52d45b7672e30084898a3c81265eb45140d153a2005b3e6848d4c8deb65be3a. Confirm the daemon is running with --network mainnet (NOT esmeralda) before sending, and confirm the balance shows in the daemon UI at localhost:5100.
5. Publish on mainnet from the daemon (Publish Template, upload doorlist_template.wasm 278,335 bytes SHA a8900d0029a7663a19cac78d7ee324e9317bf21196c2207b4b0ddbb9e6980f4f — hash re-verified 2026-11-25 14:36 UTC on both local copies — Estimate Fee — expect ~3-4 TARI, stop if it is far higher), record the mainnet template address + publish tx hash, verify on https://indexer-a.ootle.tari.com/templates/<64-hex>, then create the demo event component on mainnet and record its address + tx. Only then fill in the [MAINNET …] placeholders above. Mainnet epoch math for the demo event: see MAINNET_CHECKLIST.md (mainnet epoch ~20 min, measured from verified indexer reads; event epoch ≈ 39741 ± 2 for the 29 Nov 22:00 UTC demo — recompute from the live epoch at create time, do not hard-code).
Deadline check: burn Wed 25 Nov morning → claim Thu 26 Nov morning → publish Thu/Fri → demo Sun 29 Nov → submit by Sun 30 Nov 4pm PST. A burn started after Fri 28 Nov cannot claim in time for a safe publish + demo + submit — do not start one then.

---

## 1. Thread 520 reply

Copy the text below into one reply to https://community.tari.com/t/november-build-contest-thread-mvp/520

---

Doorlist — private, mobile first event tickets on Tari Ootle

Doorlist sells real event tickets as ticket NFTs on Tari Ootle. A ticket holder walks up to the door, shows a QR code, and one check in call proves they hold the ticket and that it is still valid, then mints a proof of attendance collectible. No paper list, no screenshot of a ticket, no double entry.

What it does: ticket NFTs bought with real TARI through Sapient; walletless claim tickets so a friend without a wallet can still claim; QR door check in with a proof of attendance collectible minted only after a valid door scan (a second scan is refused); capped resale through component escrow, never above face value; refunds from the template, burning the ticket and paying back from the vault in one call; organiser and venue settle split in basis points; group split buy, all or nothing; price lock at purchase; friends by handle or QR, holders-only per-event group chats, live map, avatars, DeFi hub, NFTs and collectibles, gaming XP (100 XP per real door check in only), streaks, quests and leaderboard. Soon, Tari's turtle mascot, lives in the app.

Code: https://github.com/HeIsRav3n/doorlist (MIT licence)
App: https://doorlist-0zzy.onrender.com
Template v2, commit 22a1dd5f, 18 of 18 engine tests passing, web app 226 of 226 tests passing, Muse app 77/77 client + 74/74 server. Internal security audit done 2026-11-25 (app/SECURITY_AUDIT.md — internal, not third-party). External monitoring: UptimeRobot free, 5-minute checks on the app and its health endpoint, both Up.
WASM: 278,335 bytes. SHA256: a8900d0029a7663a19cac78d7ee324e9317bf21196c2207b4b0ddbb9e6980f4f
Built with tari_template_lib 0.41.0 and tari_template_test_tooling 0.54.0.
Esmeralda template address: template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee
Esmeralda publish transaction: 4b5a5e44135458ed0b1439280d99be9f32d9409a4e1024f9be700b2d6dc66029 (fee 3,085,988 uT, epoch 13380, finalized 2026-11-24 17:18:59 UTC, outcome Commit)
Esmeralda demo component address: component_30756c5a9314307b9ad3a916e879fe88197b69d31f90ca5a7d09d844671b87b1
On-chain demo buy transaction: f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5 (1 ticket, full 10 TARI, outcome Commit, fee 6,840 uT, finalized 2026-11-29 13:27:26 UTC)

Live demo, proven end to end 29 Nov 2026: "Doorlist Live Demo - First Door", Sun 29 Nov 2pm PST / 4pm CST, online, 10 tickets at 10 TARI on-chain (full face price; the 25% wallet discount applies to app tickets, not on-chain Tari buys). Buy on Tari, QR door check in, proof of attendance collectible minted — demo checkedIn 1, door code DL3RYP1WZT, Valid.

Announcement: https://www.youtube.com/watch?v=cOqPdUHpz0k — published 2026-11-29 ~16:14 CST on the RAV3Ñ NFT channel (ravnnft@gmail.com), Public, title "Doorlist — private, mobile first event tickets on Tari Ootle", clean caption, no hyphens. Verified live on the public watch page (title + exact description).

Tari payment address: 129izhTa1tpEdV96GHuLpyD4zCLDW8muaRNrg6WejJPqTqSH8zgAoZQda5wToWwr5eKoWaPLyKMVQAKZwv7BhMxeGX5

---

## 2. Bluesky post version

Bluesky posts are short, 300 characters each, so post this as a thread. Post it first, then paste the link of the first post into the thread reply above as [ANNOUNCEMENT LINK]. Do not use X alone. X does not count for this contest.

Post 1:
Doorlist is live: private, mobile first event tickets on Tari Ootle. Real ticket NFTs, QR door check in, capped resale, refunds, and a proof of attendance collectible after a valid scan.

Post 2:
Buy with real TARI through Sapient. On-chain buys pay the full face price; a linked wallet pays 25 percent less on app tickets. Friends, holders-only event chats, maps, avatars, a DeFi hub and gaming XP for real door check ins.

Post 3:
Template v2, 18/18 engine tests, web app 226/226, Muse app 77/77 + 74/74. Demo done: 1 on-chain buy, QR check-in, collectible minted. Code: https://github.com/HeIsRav3n/doorlist App: https://doorlist-0zzy.onrender.com

---

## 3. Reddit / Medium version

Use this as a Reddit post, or as a Medium article, then paste its link into the thread reply above as [ANNOUNCEMENT LINK]. Do not use X alone. X does not count for this contest.

Title: Doorlist — private, mobile first event tickets on Tari Ootle

Doorlist is a private, mobile first event ticket app built on Tari Ootle. It sells real event tickets as ticket NFTs, paid for with real TARI through Sapient, and it proves a ticket at the door with one QR scan.

The problem it solves is simple. A ticket is easy to copy, hard to prove, and easy to resell above face value. Doorlist fixes all three on chain. A ticket is an NFT minted on buy. The door check in call proves the holder owns the ticket and that it is still valid, in one call, and then mints a proof of attendance collectible. A second scan of the same code is refused. Resale runs through component escrow and is capped at face value, so a ticket can never be sold above what it cost. Refunds burn the ticket and pay back from the vault in one call.

Buying is flexible. On-chain Tari buys pay the full face price; a linked Tari wallet pays 25 percent less on app tickets, enforced by the app server. A friend without a wallet can still claim a ticket through a walletless claim ticket. The price is locked at purchase, with the fiat value shown alongside the TARI price. A group can split a buy together, all or nothing, with a refund if the group does not fill before expiry.

Organisers get a real settle split. The organiser and venue shares are set in basis points and paid from the vault on settle, with the remainder going to the last party so no dust is left behind.

Around the tickets there is a social layer: friends by handle or QR, holders only group chats per event, a live map with event pins, avatars, a DeFi hub with the real revenue vault, an NFTs and collectibles view, and gaming with XP, 100 XP per real door check in only, streaks, quests and a leaderboard. Soon, Tari's turtle mascot, lives in the app.

The template is version 2, commit 22a1dd5f, with 18 of 18 engine tests passing, web app 226 of 226 tests passing, Muse app 77/77 client + 74/74 server. The WASM is 278,335 bytes, SHA-256 a8900d0029a7663a19cac78d7ee324e9317bf21196c2207b4b0ddbb9e6980f4f. It is built with tari_template_lib 0.41.0 and tari_template_test_tooling 0.54.0. Email signup is proven end to end: the branded verification email (Doorlist logo and Soon, sent by Brevo from officialdoorlist@gmail.com) was received in a real inbox and the code verified in Doorlist. The live app is on Render at https://doorlist-0zzy.onrender.com, monitored by UptimeRobot every 5 minutes.

Esmeralda template address: template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee
Esmeralda publish transaction: 4b5a5e44135458ed0b1439280d99be9f32d9409a4e1024f9be700b2d6dc66029 (fee 3,085,988 uT, epoch 13380, finalized 2026-11-24 17:18:59 UTC, outcome Commit)
Esmeralda component address: component_30756c5a9314307b9ad3a916e879fe88197b69d31f90ca5a7d09d844671b87b1 (fresh demo event, verified on the Esmeralda indexer 2026-11-29)
Esmeralda on-chain buy transaction: f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5 (1 ticket, full 10 TARI, outcome Commit, fee 6,840 uT, finalized 2026-11-29 13:27:26 UTC)

The live demo event is "Doorlist Live Demo - First Door", Sun 29 Nov 2026 2pm PST / 4pm CST, online, 10 tickets at 10 TARI on-chain (full face price; the 25% wallet discount applies to app tickets, not on-chain Tari buys). Buy on Tari, QR door check in, proof of attendance collectible minted — demo checkedIn 1, door code DL3RYP1WZT, Valid.

Code (MIT licence): https://github.com/HeIsRav3n/doorlist
App: https://doorlist-0zzy.onrender.com
Tari payment address: 129izhTa1tpEdV96GHuLpyD4zCLDW8muaRNrg6WejJPqTqSH8zgAoZQda5wToWwr5eKoWaPLyKMVQAKZwv7BhMxeGX5

---

## Notes for the poster

- Post the Bluesky thread or the Reddit or Medium piece first. The thread 520 reply needs its link.
- Do not post the thread reply until the Esmeralda template is published and the addresses and transaction hashes are real and verified on the Esmeralda indexer.
- If mainnet is not published before the deadline, delete the mainnet lines from the thread reply instead of leaving placeholders in the posted text. Mainnet is settled out as of 2026-11-29, and the lines are already removed from the reply above.
- The repo must be public before posting. Check https://github.com/HeIsRav3n/doorlist in a signed out browser first. Re-checked 2026-11-29 16:00 CST: still private (signed-out fetch returns 404). How to flip it: on github.com open HeIsRav3n/doorlist > Settings > General > Danger Zone > Change visibility > Change to public, and confirm. The Muse GitHub App MCP has no update-repository tool (tool list checked 2026-11-24: create_repository, fork_repository, search, list only), so Muse cannot flip it from here; the user must click it on github.com, or run the GitHub REST API PATCH /repos/HeIsRav3n/doorlist with {"private": false} using a personal access token, which Muse does not hold.
- The demo event is Sun 29 Nov 2026 2pm PST. The contest closes 1 Dec 2026 00:00 UTC, so the submission can still be posted after the demo runs, with real demo evidence added if it is available.
