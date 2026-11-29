# Doorlist — Mainnet readiness checklist (Tari November Build Contest)

Status: SETTLED OUT 2026-11-29. Mainnet is NOT published and will not be before the deadline: the last safe burn morning passed Fri 28 Nov with no burn started and no mainnet funds verified anywhere. Nothing in this file posts, submits, publishes, or burns anything. Kept as a record and a restart guide only — do not act on it before the contest deadline.
Last verified: 2026-11-29 15:25 UTC. Mainnet indexer live, version 0.57.0, epoch 39713; the Esmeralda template is still NOT on mainnet (404).
Esmeralda is done (template published, on-chain demo event created, component verified, first on-chain sale done 2026-11-29, tx f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5). Mainnet was the gap between Doorlist and #1; it is settled out for this contest.

## Deadlines (fixed)

- Demo: **Sun 29 Nov 2026, 2pm PST** (22:00 UTC) — "Doorlist Live Demo - First Door", online, 10 tickets at 10 TARI on-chain (full face price; 7.5 TARI is the app-ticket wallet price only, never an on-chain price).
- Submission deadline: **1 Dec 2026 00:00 UTC = Sun 30 Nov 2026, 4pm PST**. One reply to thread 520, after the announcement is published and the repo is public.
- Burn claim time: **~26 hours** (~780 base-layer confirmations at ~2-minute blocks, thread 521 #18).
- Publish fee: **~3–4 TARI** (Esmeralda cost 3,085,988 uT for the same 278,335-byte WASM), plus create_event and test-buy fees. Fund **20 XTM** to be safe (minimum ~5 XTM).

## Deadline math

| Step | If started | Lands |
|---|---|---|
| Burn 20 XTM (user tap) | Wed 25 Nov ~09:00 CST | Claimable Thu 26 Nov ~11:00 CST |
| Publish template on mainnet | Thu 26 / Fri 27 Nov | Same day |
| Create demo event component on mainnet | Fri 27 / Sat 28 Nov | Same day |
| Buy 1 ticket on mainnet | Sat 28 / Sun 29 Nov | Same day |
| Demo | Sun 29 Nov 2pm PST | — |
| Submit to thread 520 | Sun 30 Nov, before 4pm PST | — |

Hard cutoff: a burn started **Fri 28 Nov morning** is the last one with a safe margin (claims Sat 29 Nov morning, publish + create + demo same day, submit Sun). A burn started **Sat 29 Nov morning** claims Sun 30 Nov ~10:00 CST, leaving ~6 hours to publish, create, and submit with zero room for a failed publish — do not rely on it. A burn started after Sat 29 Nov cannot claim before the deadline.

## Mainnet epoch math (verified, recompute at create time — do not hard-code)

Measured from verified mainnet indexer reads:
- Epoch 39381 at 2026-11-24 21:22 UTC.
- Epoch 39432 at 2026-11-25 14:36 UTC.
- Delta: 51 epochs in 1,034 minutes = **~20.3 min/epoch**. A second, approximate anchor (epoch 39400 ~2026-11-25 03:16 UTC, user screenshot) gives ~18.6 min/epoch. Planning figure: **~20 min/epoch** (range 18.6–20.3).

Demo is 2026-11-29 22:00 UTC. From 2026-11-25 14:36 UTC that is 6,224 minutes away:
- 6,224 / 20.3 ≈ 307 epochs → event_epoch ≈ **39739**
- 6,224 / 20.0 ≈ 311 epochs → event_epoch ≈ **39743**
- Planning value: event_epoch ≈ **39741 ± 2**

Sale window, mirroring the Esmeralda event (sale_start = current epoch at create, sale_end = event − 16, refund_deadline = event − 6):
- sale_start_epoch = current mainnet epoch at create time (read live, do not guess)
- sale_end_epoch ≈ **39725 ± 2** (event − 16)
- refund_deadline_epoch ≈ **39735 ± 2** (event − 6)
- event_epoch ≈ **39741 ± 2**

Recompute at create time: `event_epoch = current_epoch + ceil(minutes_until_2026-11-29_22:00_UTC / 20.3)`, then sale_end = event − 16, refund = event − 6. The app's create flow already reads the live epoch for sale_start — use the same live read for the mainnet create.
For comparison, Esmeralda runs ~59 min/epoch: the Esmeralda event epoch 13506 was 126 epochs after the publish epoch 13380. Mainnet epochs are ~3x faster, so the same wall-clock gaps need ~3x more epochs.

## WASM (verified 2026-11-25 14:36 UTC)

- File: `doorlist_template.wasm` (also at `target/wasm32-unknown-unknown/release/doorlist_template.wasm`)
- Size: **278,335 bytes** (both copies identical)
- SHA-256: **a8900d0029a7663a19cac78d7ee324e9317bf21196c2207b4b0ddbb9e6980f4f** (both copies identical — no mismatch)
- Built with tari_template_lib 0.41.0 + tari_template_test_tooling 0.54.0, template v2, commit 22a1dd5f, engine tests 18/18.

## Checklist

### 1. Check balances — USER — BLOCKED (never verified)
- [ ] Open Sapient on **mainnet** and read the balance of wallet otl_1jf3uwhsklxg7dck47z92guwjfey7llmfttunwwea08l8tlepcggu4xfxmtl5uj7g309m68yw7kwfkwaa5eglhadhhmrry6q4nfmas4qa85kf8.
- [ ] Check the Tari payment address 129izhTa1tpEdV96GHuLpyD4zCLDW8muaRNrg6WejJPqTqSH8zgAoZQda5wToWwr5eKoWaPLyKMVQAKZwv7BhMxeGX5 for mainnet XTM/TARI.
- If either holds ≥10–20 XTM, skip step 2. If both are empty, do step 2.
- Known so far: Universe mainnet wallet 0 XTM (2026-11-24 screenshot); mainnet Doorlist daemon account Balance 0 (2026-11-24 screenshot). No mainnet L1 address has been given by the user (only testnet L1 f29tK13L… for the Esmeralda faucet).

### 2. Obtain ~20 XTM if empty — USER — BLOCKED (depends on step 1)
- [ ] Buy mainnet XTM on an exchange that lists Tari (XTM) and withdraw to the user's mainnet Tari L1 address, OR ask in the Tari community / Discord for ~20 XTM to the mainnet Doorlist Ootle address otl_1a247d7hmznhculz87grzj8cntyt072f98ccv4tup664u4wwr8cydf7kh6z3s63uu02t0ynv9h8suqdafjywekwty7lfzy74p90q4u2c3n673e, explaining it is the publish fee for a contest entry.
- No mainnet faucet was verified in the research — do not assume one exists.

### 3. Burn 20 XTM in Universe on MAINNET — USER — BLOCKED (needs step 1/2, and the user's own Universe wallet / seed / PIN; Muse cannot do this)
- [ ] Open Tari Universe, switch to **Mainnet** (not testnet).
- [ ] Open Burn to Ootle, select "My Ootle account", amount **20 XTM**, tick the warning checkbox, tap Review burn and confirm.
- [ ] Record the burn time. Claimable ~26 hours later (~780 confirmations). Burns from that wallet claim automatically in Universe — do not paste a proof unless Universe asks for one.
- Deadline: start by **Wed 25 Nov** for a comfortable run; **Fri 28 Nov morning** is the last safe start (see deadline math above).

### 4. Send claimed TARI to the mainnet Doorlist daemon account — USER — BLOCKED (needs step 3)
- [ ] After the claim lands in Universe (revealed or private TARI), send it to the mainnet Doorlist Ootle account: **otl_1a247d7hmznhculz87grzj8cntyt072f98ccv4tup664u4wwr8cydf7kh6z3s63uu02t0ynv9h8suqdafjywekwty7lfzy74p90q4u2c3n673e**, account component_e52d45b7672e30084898a3c81265eb45140d153a2005b3e6848d4c8deb65be3a.
- [ ] Confirm the wallet daemon is running with `--network mainnet` (NOT esmeralda) before sending, and confirm the balance shows in the daemon UI at localhost:5100.

### 5. Publish the template on mainnet — USER (daemon UI) — BLOCKED (needs step 4)
- [ ] In the daemon Publish Template dialog (localhost:5100, mainnet), upload `doorlist_template.wasm` (278,335 bytes, SHA-256 a8900d0029a7663a19cac78d7ee324e9317bf21196c2207b4b0ddbb9e6980f4f — re-check the hash before uploading).
- [ ] Tap Estimate Fee first — expect **~3–4 TARI**. Stop if it is far higher and report it.
- [ ] Publish, then record the **mainnet template address + publish tx hash**.
- [ ] Verify on the mainnet indexer: https://indexer-a.ootle.tari.com/templates/<64-hex> must return the Doorlist template (currently returns 404 for the Esmeralda address — that is expected until this step is done).

### 6. Create the demo event component on mainnet — USER (app + Sapient) — BLOCKED (needs step 5)
- [ ] Switch the app's Tari config to mainnet and set the mainnet template address (agent can do this via savetariconfig once the address is known — all config fields required, fetch gettariconfig first and resend the full set).
- [ ] In Doorlist, Live tab, connect Sapient on **mainnet**, tap "Put the demo event on Tari", approve in Sapient.
- [ ] Record the **mainnet component address + create-event tx hash**. Epochs: recompute from the live mainnet epoch at create time (see epoch math above; planning values event ≈ 39741 ± 2, sale_end ≈ 39725 ± 2, refund ≈ 39735 ± 2).
- [ ] Verify the component on the mainnet indexer (HTTP 200, state up, Doorlist functions in substate), then save it into tari_config.

### 7. Buy 1 ticket on mainnet — USER (app + Sapient) — BLOCKED (needs step 6)
- [ ] With the wallet connected on mainnet, buy **1 ticket** on the demo event (full 10 TARI face price; on-chain buys never pay the 7.5 TARI app-ticket wallet price), approve in Sapient.
- [ ] Record the **buy tx hash**. Verify on the mainnet indexer. This would be the first on-chain sale on mainnet — the first real on-chain sale anywhere already happened on Esmeralda 2026-11-29 (tx f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5, full 10 TARI, outcome Commit).
- Note: on Esmeralda the same flow is already built (CBOR Literal instructions, commit 2dae176b; server pre-flight + continue-anyway, commit 20740955). The mainnet buy uses the same code path with the network switched.

### 8. Make the repo public — USER CLICK ONLY — OPEN
- [ ] On github.com: HeIsRav3n/doorlist → Settings → General → Danger Zone → Change visibility → Change to public. Verify in a signed-out browser.
- Muse cannot do this: the GitHub App has no update-repository tool, and no personal access token is held. Do not post the submission while the repo is private — judges cannot review the code.

### 9. Publish the announcement — USER / AGENT (draft ready, posting needs user go-ahead) — OPEN
- [ ] Publish the announcement first, on **Bluesky, Reddit, Medium, or YouTube** (X alone does NOT count for this contest). Drafts are in CONTEST_SUBMISSION_DRAFT.md (§2 Bluesky thread, §3 Reddit/Medium).
- [ ] Record the **[ANNOUNCEMENT LINK]**.

### 10. Post the submission to thread 520 — USER GO-AHEAD, AGENT PREPARES — OPEN
- [ ] Fill every placeholder in CONTEST_SUBMISSION_DRAFT.md with verified values only (mainnet template/publish/component, on-chain buy tx hash, announcement link, app link https://doorlist-0zzy.onrender.com).
- [ ] If mainnet is NOT published before the deadline, delete the mainnet lines from the reply instead of leaving placeholders in the posted text.
- [ ] Post **one reply** to https://community.tari.com/t/november-build-contest-thread-mvp/520 with: code link (https://github.com/HeIsRav3n/doorlist, MIT), app link, description, Tari payment address 129izhTa1tpEdV96GHuLpyD4zCLDW8muaRNrg6WejJPqTqSH8zgAoZQda5wToWwr5eKoWaPLyKMVQAKZwv7BhMxeGX5, announcement link.
- [ ] Deadline: **Sun 30 Nov 2026, 4pm PST (1 Dec 00:00 UTC)**. The demo runs Sun 29 Nov 2pm PST — add real demo evidence (tx links, video) to the submission if available.

## What is already done (Esmeralda + app — the #1 foundation)

- [x] Template published on Esmeralda: template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee, tx 4b5a5e44135458ed0b1439280d99be9f32d9409a4e1024f9be700b2d6dc66029, fee 3,085,988 uT, epoch 13380.
- [x] On-chain demo event on Esmeralda: component_8efa87085e3d61a468b5dc96ea79edfde7e0f3379dfbb859b0fba3bfe7e35cde, verified on indexer (HTTP 200, state up). Create-event tx hash UNKNOWN — do not invent. SUPERSEDED 2026-11-29 by the fresh demo event component_30756c5a9314307b9ad3a916e879fe88197b69d31f90ca5a7d09d844671b87b1 (sale on the old event had ended, epoch 13490).
- [x] Live app on Render: https://doorlist-0zzy.onrender.com (head 42bfafd2, bundle index-D658HqFh.js), Turso wired, Brevo email verified in a real inbox.
- [x] Tests: web port 190/190, Muse app 76/76 client + 74/74 server, template engine 18/18. Internal security audit done 2026-11-25 (app/SECURITY_AUDIT.md — internal, NOT third-party). UptimeRobot free monitoring, 5-min checks, both Up.
- [x] Layman pass done in both copies (Muse v48, Render commit 01db784): Discover and Live in plain words.
- [x] On-chain ticket sales: 1 real on-chain sale on Esmeralda, 2026-11-29, tx f9394969d1ecb8e70ece3c03d1d18c716c93b1cbd4521004616225c1886093a5, full 10 TARI, door code DL3RYP1WZT, door scan Valid, collectible minted, checkedIn 1. The other 5 demo tickets sold are app records, not on-chain — do not present them as on-chain sales.

## What would still block #1 even with mainnet done

- Repo private at posting time (judges cannot review code).
- No announcement on an accepted platform (X alone does not count).
- No real on-chain sale with a public tx receipt (the demo must actually sell at least one ticket on chain and be filmed/documented).
- First-to-Launch bonus is already closed (cutoff 21 Nov 2026 11:11:11 UTC) — only the main MVP prizes (1M / 500k / 250k XTM) are still open.
