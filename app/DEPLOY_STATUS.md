# Doorlist on Vercel — build status (2026-11-24)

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

## GitHub — pushed to HeIsRav3n/doorlist under `app/` (2026-11-24)

The web app lives in the same repo as the Rust Ootle template, in the `app/`
subfolder, so Vercel can import the repo with Root Directory = `app`. The
template files at the repo root are untouched.

One adaptation for GitHub: the push tooling only handles UTF-8 text, so the
17 binary image assets (.webp/.png, ~3.9 MB) are stored as base64 text files
(`<name>.b64`) and decoded back by `scripts/restore-assets.mjs`, which runs
automatically as `prebuild` and `pretest` before `npm run build` / `npm test`.
The decoded files are gitignored; only the .b64 sources are committed.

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
