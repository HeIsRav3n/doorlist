# Doorlist Security Audit — 2026-11-25

**This is an internal audit, done by the Doorlist build agent. It is NOT a formal
independent audit by a third party.** Nothing in this file claims otherwise.

- **Date:** 2026-11-25
- **Scope:** the Doorlist web app in this repo under `app/` (the Netlify/Render
  port: `server/dispatch.ts`, `server/actions-ported.ts`, `server/context.ts`,
  `server/schema.ts`, `client/src`, `server/render-server.ts`, `netlify.toml`,
  `drizzle/` migrations) and a read-only review of the Rust Ootle template in
  `~/workspace/doorlist-template` (template code was **not** changed).
- **Live build this audit applies to:** Render https://doorlist-0zzy.onrender.com
  once the fixes in this commit are deployed. The Muse artifact copy of the app
  (`~/workspace/ts-spaces/doorlist`) was **not** changed by this audit and still
  has the old auth model; it needs a separate builder pass if the same fixes
  are wanted there.
- **Out of scope:** external monitoring / uptime alerting (named by the user
  alongside the audit, still open as separate work), and the live Sapient
  wallet pairing flow, which needs a real phone tap.

## Methods and tools

- Dependency check: `npm audit` is blocked in this sandbox (registry POST
  returns 403 `policy_denied`), so every installed package version was checked
  against the public OSV API (`api.osv.dev`) instead. Rust crates were checked
  the same way (`cargo audit` is not installed here).
- Secrets scan: grep over the whole repo (app/ + template root, excluding
  `node_modules/`, `dist/`, `dist-server/`, `package-lock.json`) for secret,
  token, key, password and private-key patterns, plus a check of `.gitignore`.
- Code review: every one of the 61 dispatch actions was read, plus the auth
  primitives, the email flow, the ticket/check-in/refund/resale paths, and the
  template's asserts.
- Tests: `npm test` (vitest), `npx tsc --noEmit`, `npm run build`,
  `npm run build:server`.
- Live smoke test: the Render server bundle was run locally against a throwaway
  database and exercised over HTTP (`/healthz`, `getHealth`, anonymous
  `listMyTickets` / `saveTariConfig` calls, security headers). No live Turso
  data was touched.

## What changed in this commit

- Migration `drizzle/0015_session_token_and_ticket_buyer.sql`: adds
  `profiles.session_token_hash` and `tickets.buyer_account_id`. It runs on
  Render at deploy time (`npm run migrate` in the build command) and was
  applied to the local dev database here.
- Session tokens: sign-up and sign-in (PIN and wallet) now issue a random
  32-byte token, store only its SHA-256, and return it once to the client.
  The client (`client/src/api.ts`) sends it as a body field on every call and
  keeps it in `localStorage` (`doorlist.sessionToken`). 19 actions that act as
  the signed-in member now require it; `getProfile` returns `null` without it.
- PINs: new PINs are hashed with scrypt (N=16384, r=8, p=1, 64-byte key, random
  16-byte salt). Legacy SHA-256 hashes still verify once and are re-hashed to
  scrypt on that successful sign-in.
- Rate limits (in-memory, per process): 5 wrong PINs lock a tag for 15 minutes;
  email codes max 3/hour and min 60 seconds apart per email.
- Ticket ownership: `listMyTickets` only returns the caller's tickets;
  `buyTicket` grants the 25% wallet discount only when the caller presents the
  session token of the account passed as `buyerAccountId`; passing an account
  id without its session is refused. `refundTicket` / `resellTicket` check
  ownership when a ticket carries a buyer.
- Race fixes: `buyTicket` sold-out check + insert, `claimTicket` link claim +
  mint, and `checkIn` / `syncOfflineQueue` status updates are now atomic
  (transaction or conditional update), so a double scan or double claim cannot
  mint twice.
- Security headers on every Render and Netlify response: `X-Content-Type-Options:
  nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy:
  strict-origin-when-cross-origin`, `Permissions-Policy: camera=(self),
  microphone=(), geolocation=(self)`. No CSP (the Tari connector and Fontshare
  load from external origins; a wrong CSP would break wallet connect).
- Dependencies: zod 4.4.3 → 4.6.7, nodemailer 7.0.12 → 10.6.1.
- Tests: 9 new audit tests in `server/tests/core.test.ts` (52 tests total).

## Findings

| # | Severity | Finding | Location / evidence | Status |
|---|----------|---------|---------------------|--------|
| 1 | Critical | No server-side authentication at all. Any unauthenticated caller could call any of the 61 actions, act as the last signed-in member, delete their account, overwrite their profile, link/unlink wallets, and claim any account's wallet discount. Sessions were a single shared `profiles` row (id 1). | `server/context.ts` (`viewer` always null), `server/dispatch.ts` (no identity), `getProfileRow` selects `profiles.id = 1` | **Fixed** — session tokens, see above. Verified by tests and live smoke test (anonymous `listMyTickets` / `saveTariConfig` now return "You are not signed in on this device. Sign in again."). |
| 2 | Critical | PIN brute force: no rate limit or lockout; a 4-digit PIN has only 10,000 values. PIN stored as a single fast unsalted SHA-256 of `pin:handle:pin`, trivially brute-forced offline if the accounts table leaked. | `signInByHandle`, `hashSignInPin`, migration 0010 | **Fixed** — 5 failures lock the tag 15 min; scrypt with random salt; legacy hashes upgraded on next successful sign-in. |
| 3 | High | Ticket codes exposed: `listMyTickets` returned ALL tickets with their codes to any caller (tickets carried no buyer link); `listClaimLinks` exposed claim codes. Codes are bearer credentials for check-in. | `listMyTickets` (no filter), `tickets` table (no buyer column) | **Fixed** — `buyer_account_id` + session filter. `listClaimLinks` now requires a session. |
| 4 | High | Organiser/admin actions unauthenticated: `setEventStatus` (settle/cancel any event), `updateEvent`, `saveTariConfig` (overwrite template / payment address), `createEvent`. | handlers had no auth check | **Fixed** — all require a session (19 gates total). |
| 5 | High | Email bombing / Brevo quota drain: `requestEmailCode` had no rate limit; 6-digit code, 5 tries per code, unlimited re-issue; Brevo free is 300/day. | `requestEmailCode` | **Fixed** — 3/hour, 60s gap per email. |
| 6 | High | Wallet discount theft: `buyTicket` granted the 25% discount to anyone who passed any account id as `buyerAccountId`. | `buyTicket` (discount from the account row, no caller check) | **Fixed** — discount only when the caller's session token matches that account. |
| 7 | Medium | Races: `buyTicket` sold-out check-then-insert (oversell); `claimTicket` link-use check-then-insert (double mint); `checkIn` status check-then-update (double check-in → two collectibles). | `buyTicket`, `claimTicket`, `checkIn`, `syncOfflineQueue` | **Fixed** — transactions / conditional updates. Covered by the double-scan test. |
| 8 | Medium | `getGameProgress` "me" block used the shared profile row for any caller, so an anonymous caller could see another member's XP, check-ins and frame. | `getGameProgress` | **Fixed** — "me" is only filled in when the caller's session matches; the leaderboard (holder names + XP) stays public by design. |
| 9 | High | zod 4.4.3: GHSA-mrhx-c7xc-m3w5, HIGH — "Zod can exhaust memory while validating oversized constrained collections" (NVD published 2026-10-01). Reachable: every action input is validated with zod. | OSV, `package.json` zod 4.4.3 | **Fixed** — upgraded to zod 4.6.7. Tests 52/52, typecheck clean. |
| 10 | Medium (unconfirmed) | nodemailer 7.0.12: OSV lists 20 advisories (incl. GHSA-268h-hp4c-crq3 CRLF header injection MODERATE, GHSA-2x7j-588g-ccc2 addressparser DoS HIGH, GHSA-c7w3-x93f-qmm8 SMTP command injection LOW), but the OSV records carry no version ranges, so 7.0.12 could NOT be confirmed affected. Reachable only via the Gmail SMTP fallback, which is not configured on Render (Brevo is the live sender). | OSV, `package.json` nodemailer 7.0.12 | **Fixed as precaution** — upgraded to nodemailer 10.6.1. Tests 52/52, typecheck clean. |
| 11 | Low | vitest 3.2.0: 2 advisories (GHSA-5xrq-8626-4rwp CRITICAL, Vitest UI server arbitrary file read/exec; GHSA-82fw-gwwq-j7x9 path traversal). Dev-only; the UI server never runs in production (`vitest run`, no `--ui`). | OSV, `package.json` vitest 3.2.0 | **Open, accepted** — dev-only, not reachable in production. Upgrade to vitest 5.1.2 is a follow-up, not done here to avoid breaking the test runner days before the demo. |
| 12 | Low | Error messages can leak internals: a database error surfaces the raw SQL (table/column names) in the action error. Seen in the smoke test before migration 0015 was applied locally. | `server/dispatch.ts` error path | **Open** — low severity; no data rows leak, only schema names. A follow-up should map DB errors to a generic message. |

### Verified sound (checked by reading code, no change needed)

- **SQL injection:** none found. All queries go through Drizzle parametrised
  calls; no raw SQL / `` sql` `` / `.execute(` / `db.run` in server or client.
- **XSS:** none found. No `dangerouslySetInnerHTML` / `innerHTML` /
  `document.write`; nicknames, event titles and chat messages render as text.
- **Email codes:** stored hash-only (SHA-256 of `email:code`), 10-minute expiry,
  5 tries, single use, code never returned to the client
  (`fetchPendingEmailCode` always refuses on this deployment). Codes come from
  `crypto.getRandomValues`, always six digits.
- **Resale cap:** enforced server-side in the app (`resellTicket` /
  `createResaleListing` refuse above `priceLockedTari`) and in the template
  (`ask_price <= price` assert).
- **Template asserts (read-only review):** `create_event` asserts
  organiser_bps + venue_bps == 10_000 and organiser_bps > 0; `buy` asserts
  TARI payment, not cancelled, sale window, sold < capacity, payment >= price,
  takes exactly price and returns the remainder bucket as change (overpayment
  is safe); `check_in` asserts proof resource, not cancelled, epoch >=
  event_epoch, not already checked in; `mint_collectible` asserts checked_in;
  `settle` asserts not settled/cancelled and epoch >= event_epoch, organiser
  share = total * organiser_bps / 10_000 (floor), venue share = total −
  organiser share (dust goes to venue); `withdraw_organiser_early` caps at the
  organiser share; `create_split_buy` asserts share_price * shares == price
  exactly. **No template flaw found; no template code was changed.**
- **Secrets scan:** no hard-coded secrets, tokens, API keys, passwords or
  private keys anywhere in the repo (app/ + template root, excluding
  `node_modules` / `dist` / `dist-server` / `package-lock.json`). Only
  placeholder names in `.env.example`. `.gitignore` covers `.env`,
  `dist-server/`, `node_modules/` and local DB files (`server/doorlist.db`
  and `-shm`/`-wal`).
- **CSRF:** no CSRF token, and none is needed for this design — auth is a
  `localStorage` token sent as a body field, not a cookie, so a cross-site
  form post carries no credential. Same-origin fetch only.

## Test results

- `npm test`: **52 passed, 0 failed** (43 existing + 9 new audit tests:
  scrypt hash/verify + legacy upgrade, sign-in lockout, email code limits,
  session token issue/getProfile gating, gated `createEvent`, ticket
  isolation, double-scan, wallet-discount binding).
- `npx tsc --noEmit`: clean.
- `npm run build` (Vite) and `npm run build:server`: clean.
- Live smoke test of the Render server bundle: `/healthz` ok, `getHealth` ok,
  anonymous `listMyTickets` and `saveTariConfig` refused with a clean message,
  security headers present on responses.

## Residual risks and open items

- **The 4–6 digit PIN is lightweight by design.** Scrypt + lockout make online
  guessing impractical (5 tries per 15 minutes per tag), but a PIN is not a
  password. The wallet path (Sapient) is the strong sign-in.
- **One concurrent session by design.** The profile row is still shared (id 1):
  signing in on a second device signs the first device out. Existing live
  users will be signed out once after this deploy (their stored profile has no
  token hash) and must sign in again; their legacy PIN hash upgrades to scrypt
  on that sign-in.
- **No admin role.** Once signed in, any member can call organiser actions
  (`createEvent`, `setEventStatus`, `updateEvent`, `saveTariConfig`). There is
  no organiser-only role; for the demo this matches how the app is used (the
  user is the organiser), but it is not multi-organiser safe.
- **Rate limits are in-memory, per process.** Exact on Render's single
  process; per-instance on serverless (Netlify). A distributed attacker could
  spread guesses across instances; the 5-try lockout is per instance.
- **No CSP, no WAF.** Headers are set (see above) but there is no
  Content-Security-Policy and no web application firewall.
- **Free Render sleep.** The free tier sleeps after 15 minutes idle (~1 minute
  to wake). Warm it before the demo. Sleep does not block deploys.
- **No external monitoring/alerting.** Still open as separate work (the user
  named it alongside the audit). `getHealth` exists and is used by the app's
  Live tab, but nothing pages anyone when the site goes down.
- **Vitest advisories (finding 11) and DB error detail (finding 12)** remain
  open, both low.
- **The Muse artifact copy of Doorlist still has the old auth model.** These
  fixes are in the port only. Do not assume the Muse app is fixed until a
  builder pass lands the same changes there.

## Verdict

**Production-acceptable for the demo and the Tari contest submission, with the
residual risks above named plainly.** The critical and high findings (no auth
at all, PIN brute force, ticket-code exposure, unauthenticated admin actions,
email bombing, discount theft) are fixed and covered by tests, and the live
smoke test confirms the gates hold on the real server bundle. What is NOT
acceptable to claim: a formal independent third-party audit (this is internal),
multi-organiser safety (no admin role), or production-grade monitoring (none
wired). The remaining work before calling this a full production launch is:
external monitoring/alerting, the vitest upgrade, generic DB error messages,
and the same auth fixes in the Muse artifact copy.
