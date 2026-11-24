# Doorlist server port: behaviour changes vs the Muse original

Source: `~/workspace/ts-spaces/doorlist/server/src/actions.ts` (3559 lines).
Port: `server/actions-ported.ts` (same logic, transformed mechanically by
`transform_actions.py` in the project root, which asserts the action
count at every step). No behaviour change below is silent; each is
listed here.

## Count correction

The source contains **61** `defineAction` entries, not 62. All 61 are
ported, none dropped or renamed. See the list at the end of this file.

## Transport

- `defineAction({ description, request, response, handler })` becomes a
  plain registry entry `{ description, input, response, handler }` in
  `export const actions` (`server/actions-ported.ts`, declared with
  `satisfies ActionRegistry` so `typeof actions` keeps each action's
  exact input/response schemas for the client's typed RPC layer).
- `request:` is renamed to `input:` in every entry. Zod schemas are
  unchanged.
- Entry point is `api/actions.ts`: `POST /api/actions` with JSON
  `{ action, args }` returns `{ ok: true, data }` or
  `{ ok: false, error }`. Input is validated with the entry's `input`
  schema first; unknown actions and bad input return `{ ok: false }`.
  The handler's return value is checked against its `response` schema
  when one is declared, mirroring the runtime validation the
  space-sdk used to do. Non-POST returns 405 with the same envelope.

## Handler context

- Handler signature changes from `handler(ctx, input)` to
  `handler(db, input, ctx)`, where `db` is a `drizzle-orm/libsql`
  instance (Turso when `TURSO_DATABASE_URL` starts with `libsql://`,
  otherwise a local file `server/doorlist.db`).
- `ctx.db<typeof schema>()` is gone; handlers use the passed `db`.
  Helpers `shapeEvent` and `getProfileRow` now take `db` instead of
  `ctx`. `db.batch()` (used by `deleteAccount`) is still drizzle's
  libsql batch; it works unchanged.
- `ctx.viewer` is always `null`. There is no Muse runtime stamping
  callers, so **no action may branch on who is calling**. The only
  place that did was `fetchPendingEmailCode` (see Email below).
- `ctx.invalidateQueries()` is a no-op. The Vercel client refetches
  after mutations instead of relying on a server push.
- `ctx.blobs.put(key, bytes, opts)` now returns the key to store (see
  Blobs below); `ctx.blobs.getUrl(key)` is unchanged in shape.

## Email: the one real flow change

Original flow: `requestEmailCode` created the code and stashed the
plain code in server memory; the member's own Muse agent fetched it
once through `fetchPendingEmailCode` (gated by a viewer check that
refused every page client) and emailed it from
officialdoorlist@gmail.com through Gmail.

New flow:

- `requestEmailCode` generates the code, stores **only its SHA-256
  hash** (10 minute expiry, 5 tries, single use — unchanged), then
  **sends the branded email built by `buildVerificationEmail`
  immediately through Brevo's HTTPS API** (`sendVerificationEmail`
  in `server/actions-ported.ts`), from `EMAIL_FROM` (default
  `officialdoorlist@gmail.com`), with `logo-email.png` and
  `soon-email.png` inlined in the HTML as data URIs built from the
  same embedded base64 bytes (Brevo's API has no Content-ID
  attachment field, so the cid: references Gmail/Resend use cannot
  be sent as-is on that path). Brevo (free tier, 300 emails/day) is
  first because it needs no verified domain and no Google App
  Password: the sender address is verified by clicking the
  confirmation link Brevo sends to that inbox, and it can mail any
  recipient. Gmail SMTP (`GMAIL_USER` plus a Google App Password in
  `GMAIL_APP_PASSWORD`) is the fallback when no Brevo key is set,
  then Resend (`RESEND_API_KEY`) as the last fallback. Gmail is
  currently blocked for this user (Google only offers a passkey for
  officialdoorlist@gmail.com, which they did not set, and rejects
  sign-in from unfamiliar browsers); Resend's free test sender can
  only mail the Resend account owner's own address. The images are
  embedded as base64 in `server/email-assets.ts`, not read from
  disk at send time — Gmail and Resend send them as cid attachments
  from those bytes. Brevo cannot use cid: and Gmail strips data:
  URIs, so the Brevo path instead points at hosted absolute URLs
  (`hostedImagesForBrevo` in `server/actions-ported.ts`):
  `EMAIL_IMAGE_BASE_URL` (default
  `https://doorlist-18kn.netlify.app`) + `/logo-email.png` and
  `/soon-email.png`, served by this site from its Vite public folder
  (`public/logo-email.png`, `public/soon-email.png` — 128x128 and
  208x307, 49,690 bytes together). The public PNGs are decoded on
  every build from their committed `.b64` text copies by
  `scripts/restore-assets.mjs` (the push tooling only handles UTF-8
  text, so the decoded files are gitignored like every other asset).
- If neither sender is configured, `requestEmailCode` refuses with
  `Email is not configured yet` **before creating any row**, and the
  client receives `{ ok: false, error: "Email is not configured yet" }`.
  The code is never returned to the client in any case.
- If the Brevo, Gmail or Resend send fails, the verification row is deleted again, so
  no code the member never received is left waiting; the member just
  asks for a fresh code.
- `fetchPendingEmailCode` **always refuses** with an error, for every
  caller. No Muse agent exists on this deployment, so the viewer gate
  that protected the old fetch cannot exist, and the plain code must
  never be returned to a caller. The action entry, its request/response
  shapes and its description are kept so old clients get a clear
  refusal instead of an unknown-action error.
- Consequences: the `agent_fetched` column on `email_verifications`
  is never set on this deployment (it stays 0; the column is kept so
  the schema and migrations match the original). The in-memory
  pending-code helpers (`stashPendingEmailCode`,
  `takePendingEmailCode`, `dropPendingEmailCode`) are kept exported —
  the core tests cover them — but `requestEmailCode` no longer
  stashes anything. `verifyEmailCode` still drops any held entry for
  the email once the code is verified.
- `buildVerificationEmail`, `hashEmailCode`, `hashSignInPin`,
  `sixDigitCode` and the 10-minute / 5-try / single-use rules are
  byte-for-byte the original logic.

## Blobs (avatars)

- `server/blobs.ts` picks the backend by environment:
  - `BLOB_READ_WRITE_TOKEN` set: real Vercel Blob storage, public
    access, no random suffix. `put` returns the public URL, which is
    what gets stored as the avatar image key. `getUrl` resolves a
    legacy `avatars/...` key through a prefix list.
  - No token: `put` returns the bytes as a `data:` URL, and **that
    data URL itself is stored as the avatarImageKey**, so avatars keep
    working with no blob service at all. The ~2 MB size cap in
    `storeAvatarImage` keeps the data URL small enough for a text
    column.
- `storeAvatarImage` keeps its signature and validation, but returns
  `ctx.blobs.put`'s return value (blob URL or data URL) instead of
  the `avatars/...` key it generated. `avatarImageUrlOf` keeps its
  signature and returns `data:` and `http(s):` keys directly without
  a round trip, falling back to `ctx.blobs.getUrl` for legacy keys.

## Database and migrations

- `server/schema.ts` is a verbatim copy of the original (drizzle
  `sqlite-core`, works unchanged with libsql).
- `drizzle/*.sql` are verbatim copies of the original 14 migrations.
- `scripts/migrate.mjs` runs them in filename order against
  `getDb()`, splitting on `--> statement-breakpoint` when present.
  Applied files are recorded in a new `doorlist_migrations` table
  (name, applied_at), so re-running is safe. The original deployment
  used drizzle-kit's `__drizzle_migrations` table; this port does not
  use drizzle-kit, so it tracks with its own table.
- `scripts/seed.mjs` seeds only the Tari config row, the approved
  demo event (id 1) with its ticket type (id 1), and the 15 reference
  events copied exactly from the original database. Accounts 0,
  tickets 0: no fake members, tickets or transactions are seeded.
  Re-running skips rows that already exist.
- The local file database path is resolved relative to
  `server/db.ts`, not the process working directory, so `npm run
  migrate` / `npm run seed` and the serverless function all open the
  same `server/doorlist.db`.

## Runtime

- No Bun-only APIs remain (`bun:sqlite` etc.) and no
  `@hatch/space-sdk` imports anywhere in `server/`, `api/` or
  `scripts/`. Node globals are used instead: `fetch`,
  `crypto.subtle`, `crypto.getRandomValues`, `atob`.
- `getIndexerStatus`, `lookupSubstate`, `lookupTemplate`,
  `lookupTransaction`, `getHealth` and `getLiveFeed` still call the
  public Tari Ootle indexers over HTTPS with `fetch` and a 6–9 s
  abort timeout, exactly as before. They degrade to `ok: false`
  with an error string when the indexer is unreachable.

## Unchanged on purpose

- All zod input/response schemas, all return shapes, all error
  messages, all money maths (`walletPriceOf`, 25% wallet discount),
  XP/streak/quest rules, ticket codes, resale face cap, refund and
  settle split logic, and the `REFERENCE_EVENTS` list are the
  original code, moved verbatim except for the mechanical
  `ctx` → `db` rewiring above.
- `hashEmailCode`, `hashSignInPin`, `WALLET_DISCOUNT_RATE`,
  `XP_PER_CHECK_IN`, `FRAME_RANK`, `QUESTS`, `AVATAR_IMAGE_MIMES`,
  `storeAvatarImage`, `avatarImageUrlOf`, `buildVerificationEmail`
  and `walletPriceOf` keep their names and signatures.

## Netlify port (2026-11-24)

Same code, second host. The Vercel entrypoint (`api/actions.ts`) is now a
thin wrapper around `server/dispatch.ts`, and the Netlify entrypoint
(`netlify/functions/actions.mts`, modern default handler, `config.path =
"/api/actions"`) calls the same dispatch — one code path, no drift.

Host differences that matter:
- Netlify bundles TypeScript functions with esbuild. Two dependencies
  cannot be inlined and must stay external (`external_node_modules` in
  `netlify.toml`): `@libsql/client` (native binding via @neon-rs/load)
  and `@vercel/blob` (via jose). Inlined, the bundle fails at import
  with `Dynamic require ... is not supported`.
- Bundlers flatten the file layout, so `server/db.ts` finds the bundled
  seed database by trying `doorlist.db`, `server/doorlist.db` and
  `../server/doorlist.db` relative to the module.
- The email images are **embedded, not read from disk**. The first
  Netlify deploy failed live with
  `ENOENT: no such file or directory, open '/var/task/netlify/functions/assets/logo-email.png'`:
  the function bundle lives at `/var/task/netlify/functions/` while
  `included_files` land at `/var/task/server/assets/`, so no candidate
  path in the old `assetFile()` search matched. Fix (2026-11-24):
  `scripts/embed-email-assets.mjs` generates `server/email-assets.ts`
  (base64 of `server/assets/logo-email.png` and `soon-email.png`,
  16,785 / 32,905 bytes) and `sendVerificationEmail` decodes those
  bytes; no filesystem lookup happens at send time. The generator runs
  as `prebuild` / `pretest`, the generated file is committed, and a
  regression test asserts the embedded bytes match the PNGs byte for
  byte. `netlify.toml` no longer includes `server/assets/**`.
- In a serverless runtime the code directory is read-only, so the local
  file database is copied to /tmp on cold start (`server/db.ts`). That
  copy is per-instance and ephemeral — Turso is the persistent option.
  The build command in `netlify.toml` runs migrate + seed first, so the
  bundled database is seeded (tari_config 1, demo event 1, reference
  events 15, accounts 0, tickets 0).
- No behaviour change: all 61 actions, all schemas, all money/XP/quest
  rules, the email code rules and the branded template are unchanged.
  Tests still 24/24, typecheck clean, build passes.

## Ported actions (61)

getProfile, saveProfile, listEvents, createEvent, setEventStatus,
buyTicket, createClaimLink, claimTicket, listClaimLinks, listMyTickets,
refundTicket, resellTicket, createResaleListing, listResaleMarket,
buyResaleListing, cancelResaleListing, checkIn, syncOfflineQueue,
listOfflineQueue, listCollectibles, getGameProgress, claimQuestReward,
getSoonStatus, claimSoonCollectible, listFriends, addFriend,
updateFriend, listGoing, setGoing, chatAccess, listMessages,
postMessage, createSplit, listSplits, payShare, organiserStats,
getDeFiOverview, listChecklist, setChecklistItem, getIndexerStatus,
lookupSubstate, lookupTemplate, lookupTransaction, requestEmailCode,
fetchPendingEmailCode, verifyEmailCode, signUp, signUpWithWallet,
signInByHandle, signInWithWallet, connectWallet, disconnectWallet,
signOut, deleteAccount, listMembers, getHealth, getLiveFeed,
getTariConfig, saveTariConfig, listReferenceEvents,
importReferenceEvents
