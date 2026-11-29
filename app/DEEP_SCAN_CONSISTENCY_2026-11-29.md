# Doorlist deep scan — consistency check, from scratch
Date: 2026-11-29 ~15:30 UTC (09:30 CST). Checked by running the suites, reading the files, querying the Esmeralda indexer and the live site, and reading GitHub main through the connector. Nothing was pushed or edited except this report.

## Verdict in one line
Core claims are true. Web 190/190 and template 18/18 were re-run and pass. Template, WASM, publish tx, fresh component, buy tx, door code and checkedIn all verify against the indexer or the live site. The mismatches are all in the paperwork around the edges: the submission draft on GitHub is 4 days stale (local copy never pushed), the draft header and MAINNET_CHECKLIST carry old head/bundle/test numbers, the checklist still prices a mainnet on-chain buy at 7.5 TARI, and the README licence line points at files that do not exist.

## 1. Test counts — VERIFIED by running
| Claim | Source | Result |
|---|---|---|
| Template 18/18 | `cargo test` in `~/workspace/doorlist-template` | PASS — `18 passed; 0 failed` (45s) |
| Web 190/190 | `npm test` in `~/workspace/doorlist-vercel` | PASS — `12 test files, 190 passed` |
| Muse app 76/76 client + 74/74 server | README + draft | NOT independently verifiable here — the Muse app has no local copy; counts come from the builder's report only |

## 2. Template, publish, WASM — VERIFIED
| Claim | Source | Result |
|---|---|---|
| `tari_template_lib =0.41.0`, `tari_template_test_tooling =0.54.0` | `Cargo.toml` lines 8, 12 (local) and GitHub `Cargo.toml` (SHA bddc4d7c…) | Match |
| WASM 278,335 bytes | `target/wasm32-unknown-unknown/release/doorlist_template.wasm` | Exact: 278335 bytes |
| SHA256 `a8900d0029a7663a19cac78d7ee324e9317bf21196c2207b4b0ddbb9e6980f4f` | `sha256sum` of the same file | Exact match |
| Template `template_f591690c…fe2dee` | Esmeralda indexer `GET /templates/f591690c…` | Returns `{"name":"Doorlist", …}` with all claimed functions (create_event, buy, check_in, mint_collectible, …) |
| Publish tx `4b5a5e44…c66029` | Esmeralda indexer | Receipt exists (`GET /transaction-receipts/<hash>` 200); testnet explorer page for the tx returns 200. NOTE: `GET /transactions/<hash>` on the indexer returns `{"error":"Transaction … is not known to this indexer"}` — the receipt endpoint is the one that knows it. Fee 3,085,988 uT, epoch 13380, finalized 2026-11-24 17:18:59 UTC, outcome Commit were verified 2026-11-24 and were NOT re-derived from the receipt in this pass (receipt is base64 CBOR, not decoded here). |
| Template v2 commit `22a1dd5f3bc2d0169c4bca7a82c3de75762c920e` | GitHub `list_commits` with that SHA | Exists; message: "Doorlist template v2: NFTs, DeFi split buy and early withdraw, gaming XP streaks and leaderboard, Tests 18/18, wasm 278335 bytes", 2026-11-23 |

## 3. Fresh component, buy, door check-in — VERIFIED
| Claim | Source | Result |
|---|---|---|
| Fresh component `component_30756c…b87b1` | Esmeralda indexer `GET /substates/component_30756c…` | HTTP 200, `state.up`, `verified` present |
| Old component `component_8efa87…e35cde` | Same endpoint | Still returns 200 (superseded, not deleted — expected) |
| Buy tx `f9394969…6093a5` | Indexer `GET /transactions/<hash>` | Returns the tx: network 38, instructions withdraw → PutLast 0 → buy on `component_30756c…` → PutLast 1 → deposit. Testnet explorer page: fee 0.00684 tTARI (= 6,840 uT), finalized Nov 29 2026 5:27:26 AM, outcome Commit, `total_fees_paid: 6840` |
| Door code DL3RYP1WZT, checkedIn 1, sold 6 | Live site `POST /api/actions {"action":"listEvents"}` 2026-11-29 15:25 UTC | Demo event id 1: `sold: 6, checkedIn: 1`, startsAt `2026-11-29T22:00:00.000Z`, timezone `America/Los_Angeles`. Revenue is `null` in this endpoint, so "revenue 60 TARI" was NOT re-verified in this pass (it was verified live 2026-11-29 ~07:57 CST). |
| Rooftop Sessions Vol. 1 | Same `listEvents` call | Event id 2, sold 0, startsAt `2026-12-07T00:00:00.000Z`, timezone still `WAT` (the open timezone question is still unanswered; nothing was changed) |

## 4. Live bundle vs latest commit — VERIFIED, current
- Live site `GET /` serves `index-D658HqFh.js`; local `~/workspace/doorlist-vercel/dist/index.html` serves the same bundle. It comes from the door-scan fix commits (`2ed3e0e9` / `a7b7ab12`, 2026-11-29 13:41 UTC), the last commits that changed client files.
- Commits after that on main are server-only or docs, so the bundle legitimately did not change: holder-name fix (`757e2441` / `4a6d9203`, 14:01–14:02 UTC, server + migration 0018) and README rewrite (`42bfafd2`, 14:18 UTC).
- Live health at 2026-11-29 15:25 UTC: `GET /healthz {"ok":true}`; `getHealth` returned accounts 1, events 2, tickets 7, referenceEvents 15, indexer 0.57.0, mainnet epoch 39713. (Note: `getHealth` checks the MAINNET indexer, not Esmeralda.)

## 5. Repo state — VERIFIED
- GitHub main head: `42bfafd269505a6fda5de3f186458f9226cef70c` — "Rewrite README: professional, verified, no stale claims", 2026-11-29 14:18:59 UTC. README on GitHub is the rewritten one (SHA `31f46591c39a23e847394795f3339fd3b6875ae1`, matches the local `~/workspace/doorlist-template/README.md`).
- Repo still private: signed-out `GET https://github.com/HeIsRav3n/doorlist` returns 404 (re-checked this pass, ~15:30 UTC).
- Local `~/workspace/doorlist-vercel` and `~/workspace/doorlist-template` are NOT git repos, so no local HEAD comparison is possible. Push sync records show the last web pushes were `757e2441` / `4a6d9203` and the last template-folder push was `88b444ec` (2026-11-25) for the draft + checklist, plus `42bfafd2` for the README.
- Observation, not a mismatch: main has paired duplicate commits with identical messages minutes apart (`2ed3e0e9`/`a7b7ab12`, `d9405458`/`576cad4c`, `757e2441`/`4a6d9203`) — the two-copy push pattern. Harmless.

## 6. Stale claims hunt — MISMATCHES FOUND
### Mismatch A — the submission draft on GitHub is 4 days stale (HIGH)
- GitHub `CONTEST_SUBMISSION_DRAFT.md` (SHA `179490fc…`) is headed "Last updated: 2026-11-25 ~08:36 CST / 14:36 UTC". The local draft was updated 2026-11-29 14:58 UTC with the on-chain sale, the door check-in, test counts 190/190 and 76/76 + 74/74, the README commit and the promo video — none of that was ever pushed (last template-folder push `88b444ec`, 2026-11-25).
- Consequence: if the repo goes public as-is, judges reading the draft on GitHub see the Nov 25 version with no sale proof and no check-in proof.

### Mismatch B — the LOCAL draft header still carries Nov 25 values (MEDIUM)
In `~/workspace/doorlist-template/CONTEST_SUBMISSION_DRAFT.md`:
- Line 6: "commit 01db784, bundle index-Dk3f3LC-.js, verified live 2026-11-25 14:36 UTC … tickets 5, referenceEvents 15, indexer 0.56.0, mainnet epoch 39432". Correct today: head `42bfafd2`, bundle `index-D658HqFh.js`, tickets 7, indexer 0.57.0, mainnet epoch 39713 (checked 15:25 UTC).
- Line 14: "Head is now 01db784 (layman pass, Render live)". Correct: head is `42bfafd2`. This line contradicts the same file's line 6, which already records the README push as commit `42bfafd2`.
- The `186/186` and `70/70` mentions in the draft are only inside the "after the 186/186 and v60 counts in the earlier draft" parenthetical — historical, not a live claim. The posted reply in the draft itself uses 190/190 and 76/76 + 74/74. Correct.

### Mismatch C — MAINNET_CHECKLIST still prices an on-chain buy at 7.5 TARI (HIGH)
`~/workspace/doorlist-template/MAINNET_CHECKLIST.md` (local = GitHub, SHA `1f529f07…`, last verified 2026-11-25):
- Line 90: "buy **1 ticket** on the demo event (7.5 TARI wallet price)". WRONG under the current rule: on-chain buys pay the full face price, 10 TARI; 7.5 TARI is the app-ticket wallet price only. The same error pattern is what the README/draft were corrected for.
- Line 9: "10 tickets at 10 TARI / 7.5 wallet" — ambiguous in a mainnet checklist; the "/ 7.5 wallet" reads as if the on-chain price could be 7.5.
- Line 91: "This is the first real on-chain sale". WRONG now — the first real on-chain sale already happened on Esmeralda 2026-11-29 (tx `f9394969…`).
- Line 111: old component `component_8efa87…e35cde` ticked `[x]` done. It is superseded; the current component is `component_30756c…b87b1`.
- Line 112: "commit 01db784, bundle index-Dk3f3LC-.js" — stale (see B).
- Line 5: "Mainnet is the gap between Doorlist and #1: 12 November entries are live on mainnet; Doorlist is not." Outdated framing — mainnet is settled out per the draft; the checklist has no settled-out header.
- No mainnet-as-published claim anywhere in the file; the checklist is correctly a preparation-only record. The errors are the price, the "first sale" line, and the stale component/bundle/head.

### Mismatch D — README licence line points at files that do not exist (LOW)
`README.md` (repo root, commit `42bfafd2`): "Licence: MIT. See the licence header in the repo or the MIT licence text in the contest submission draft."
- No `LICENSE` file exists in the repo (`get_file_contents LICENSE` fails).
- No `license`/`licence` field in `Cargo.toml`.
- No MIT licence text in `CONTEST_SUBMISSION_DRAFT.md` (3 mentions of "MIT", zero occurrences of the MIT text "Permission is hereby granted").
- Fix: add a real `LICENSE` file (MIT) to the repo, or change the line to just "Licence: MIT".

### Minor inconsistencies (LOW)
- `app/render.yaml` comment says the Brevo v3 key is named `doorlist` (created Nov 24); the draft and README say the key is named `doorlist-render`. One of the two names is wrong; the key itself was not checked.
- Video script `~/workspace/doorlist-video/script.md` header says "Length: about 65 seconds" but the rendered video is 72.53 seconds (verified by ffprobe in the build report). Otherwise the script is clean: no 186/186, no 70/70, no 7.5 TARI, no mainnet claim, no old component.
- README and draft correctly state Netlify as superseded/old-build, never as the live link. No "7.5 TARI as on-chain price" in README, draft, or video script. No old bundle name in README. No old component presented as current in README or draft (both name the fresh component; the old one appears only as superseded history).

## 7. Open placeholders in the draft
1. `[ANNOUNCEMENT LINK]` — still empty. Promo video is ready (`~/workspace/doorlist-video/doorlist-promo.mp4`, 72s, 1920x1080, 6 MB) but not posted anywhere yet. X alone does not count.
2. Fresh create-event tx hash — known only truncated: `5aa705a52a…77012f`. Full hash NOT captured; do not invent it. (The reply text omits it, which is the correct handling.)
3. Repo public — still private (404 signed-out, re-checked this pass). User click only.
4. Thread 520 reply — not posted. Blocked on 1 and 3.
5. `[MAINNET …]` placeholders — REMOVED by decision (mainnet settled out 2026-11-29); not open, do not re-add.
6. Old create-event tx hash (component `8efa87…`) — also never captured; moot, superseded by the fresh event.
7. Rooftop Sessions Vol. 1 timezone — still `WAT` in the live data; the question (is 7pm Vegas local?) is unanswered. Not a contest blocker, but the event row is wrong until confirmed.

## What to fix, in order
1. Push the local draft (and, while at it, fix its header lines 6 and 14) so GitHub matches what will actually be posted.
2. Fix MAINNET_CHECKLIST line 90 (10 TARI, not 7.5), line 91 ("first sale" already happened on Esmeralda), line 111 (fresh component), line 112 (head/bundle), and add a settled-out header matching the draft.
3. Add a real `LICENSE` (MIT) file, or fix the README licence line.
4. Fix the video script length line (72 seconds, not "about 65").
5. Then the user steps: repo public → post announcement (video) → post thread 520 reply, by Sun 30 Nov 4pm PST / Mon 1 Dec 00:00 UTC.

## Limits of this pass
- Muse app test counts (76/76 + 74/74) not independently re-run — no local copy exists.
- Publish tx fee/epoch/finalized time not re-derived from the receipt CBOR — receipt exists and explorer returns 200; the values rest on the 2026-11-24 verification.
- Live site visible copy (home page text, Discover, demo card) not checked — this subagent has no live browser; only `/`, `/healthz`, `getHealth`, and `listEvents` were read. A browser check of the rendered pages is still open.
- "Revenue 60 TARI" not re-verified — `listEvents` returns revenue `null`; the value rests on the 2026-11-29 ~07:57 CST live check.
