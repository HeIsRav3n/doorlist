// Doorlist schema — user-owned rows only. Nothing is seeded from code:
// events, tickets, friends, chats and checklist items are created through
// the UI and stored here.

import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

const ts = (name: string) =>
  integer(name, { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date());

export const profiles = sqliteTable("profiles", {
  id: integer("id").primaryKey(),
  accountId: integer("account_id"),
  displayName: text("display_name").notNull().default(""),
  handle: text("handle").notNull().default(""),
  avatarStyle: text("avatar_style", {
    enum: [
      "upload",
      "m-classic",
      "m-waves",
      "m-cap",
      "m-locs",
      "f-bob",
      "f-curls",
      "f-ponytail",
      "f-braids",
    ],
  })
    .notNull()
    .default("m-classic"),
  avatarGender: text("avatar_gender", { enum: ["male", "female"] })
    .notNull()
    .default("male"),
  avatarHue: integer("avatar_hue").notNull().default(265),
  avatarImageKey: text("avatar_image_key").notNull().default(""),
  frame: text("frame", { enum: ["none", "bronze", "silver", "gold", "vip"] })
    .notNull()
    .default("none"),
  showOnMap: integer("show_on_map").notNull().default(0),
  showInChat: integer("show_in_chat").notNull().default(1),
  // SHA-256 of the random session token issued at sign in / sign up.
  // The token itself is never stored. Null means no device is signed
  // in on this profile row. See SECURITY_AUDIT.md. Since migration
  // 0017 this is only the legacy fallback: new sign ins also insert
  // a row in the sessions table, so several devices stay signed in
  // at once. The column stays so a device signed in before 0017
  // keeps working until it signs in again.
  sessionTokenHash: text("session_token_hash"),
  updatedAt: ts("updated_at"),
});

// One row per signed-in device (migration 0017). A second sign in
// inserts a new row instead of replacing the single hash on the
// profile row, so the door phone and the member's own phone stay
// signed in at the same time. Only the SHA-256 of the random token
// is stored, never the token itself. deviceLabel is a plain label
// the client sends ("This phone"); it is never a fingerprint.
// expiresAt (migration 0021) is 30 days after sign-in; a NULL expiry
// on a pre-migration row reads as createdAt + 30 days.
export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    accountId: integer("account_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    deviceLabel: text("device_label").notNull().default(""),
    createdAt: ts("created_at"),
    lastSeenAt: ts("last_seen_at"),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("sessions_account_id_idx").on(t.accountId)],
);

// Server-issued wallet-ownership challenges (migration 0019, security
// fix chain 2026-11-29, C1/C2). One row per challenge, deleted when the
// proof is verified, so a challenge is single use. Expires in 10 minutes.
export const walletChallenges = sqliteTable(
  "wallet_challenges",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    walletAddress: text("wallet_address").notNull(),
    challenge: text("challenge").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: ts("created_at"),
  },
  (t) => [
    index("wallet_challenges_address_idx").on(t.walletAddress),
    uniqueIndex("wallet_challenges_challenge_unique").on(t.challenge),
  ],
);

export const events = sqliteTable("events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  cover: text("cover", {
    enum: ["night", "rooftop", "gig", "market", "summit", "day", "meetup"],
  })
    .notNull()
    .default("night"),
  category: text("category", {
    enum: [
      "nightlife",
      "web3",
      "conference",
      "meetup",
      "gig",
      "market",
      "workshop",
      "other",
    ],
  })
    .notNull()
    .default("nightlife"),
  startsAt: integer("starts_at", { mode: "timestamp_ms" }).notNull(),
  timezone: text("timezone").notNull().default(""),
  venueName: text("venue_name").notNull().default(""),
  address: text("address").notNull().default(""),
  locality: text("locality").notNull().default(""),
  lat: real("lat"),
  lng: real("lng"),
  entrance: text("entrance").notNull().default(""),
  zone: text("zone").notNull().default(""),
  capacity: integer("capacity").notNull().default(100),
  organiserName: text("organiser_name").notNull().default(""),
  venuePartner: text("venue_partner").notNull().default(""),
  organiserBps: integer("organiser_bps").notNull().default(8000),
  venueBps: integer("venue_bps").notNull().default(2000),
  refundCutoffHours: integer("refund_cutoff_hours").notNull().default(24),
  status: text("status", { enum: ["live", "settled", "cancelled"] })
    .notNull()
    .default("live"),
  // Member account that created the event (migration 0020, H2). NULL
  // for events created before the column existed.
  createdByAccountId: integer("created_by_account_id"),
  // On-chain component for this event (migration 0020, C5). Empty for
  // app-only events. buyTicket refuses app-record tickets for an event
  // whose component is set.
  componentAddress: text("component_address").notNull().default(""),
  createdAt: ts("created_at"),
});

export const ticketTypes = sqliteTable("ticket_types", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  eventId: integer("event_id").notNull(),
  name: text("name").notNull(),
  priceTari: real("price_tari").notNull(),
  fiatLabel: text("fiat_label").notNull().default(""),
  quantity: integer("quantity").notNull().default(50),
  createdAt: ts("created_at"),
});

export const tickets = sqliteTable("tickets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  eventId: integer("event_id").notNull(),
  ticketTypeId: integer("ticket_type_id").notNull(),
  code: text("code").notNull(),
  holderName: text("holder_name").notNull(),
  source: text("source", { enum: ["buy", "claim", "split"] })
    .notNull()
    .default("buy"),
  priceLockedTari: real("price_locked_tari").notNull(),
  discountTari: real("discount_tari").notNull().default(0),
  paidWithWallet: integer("paid_with_wallet").notNull().default(0),
  fiatLocked: text("fiat_locked").notNull().default(""),
  status: text("status", {
    enum: ["valid", "checked_in", "refunded", "resold"],
  })
    .notNull()
    .default("valid"),
  txId: text("tx_id").notNull().default(""),
  network: text("network").notNull().default(""),
  resalePrice: real("resale_price"),
  // Member account that bought this ticket, when the buy happened while
  // signed in. Null for guest buys and claim mints. Used so
  // listMyTickets returns only the caller's own tickets.
  buyerAccountId: integer("buyer_account_id"),
  // Client-generated key for one buy intent (a UUID made once per
  // BuyGuard acquisition, reused on a retry of that same intent).
  // Null for old rows and buys without a key. The UNIQUE index
  // below is the backstop against two concurrent replays both
  // inserting: SQLite lets many NULLs through a UNIQUE index.
  idempotencyKey: text("idempotency_key"),
  createdAt: ts("created_at"),
  checkedInAt: integer("checked_in_at", { mode: "timestamp_ms" }),
}, (t) => [
  uniqueIndex("tickets_idempotency_key_unique").on(t.idempotencyKey),
  // One on-chain buy transaction backs exactly one ticket (migration
  // 0021, H1). Partial: "" is an app ticket with no tx, and many "" rows
  // must stay legal.
  uniqueIndex("tickets_tx_id_unique")
    .on(t.txId)
    .where(sql`tx_id <> ''`),
]);

export const claimLinks = sqliteTable("claim_links", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  eventId: integer("event_id").notNull(),
  ticketTypeId: integer("ticket_type_id").notNull(),
  code: text("code").notNull(),
  used: integer("used").notNull().default(0),
  usedBy: text("used_by").notNull().default(""),
  createdAt: ts("created_at"),
});

export const friends = sqliteTable("friends", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  handle: text("handle").notNull().default(""),
  avatarStyle: text("avatar_style", {
    enum: [
      "upload",
      "m-classic",
      "m-waves",
      "m-cap",
      "m-locs",
      "f-bob",
      "f-curls",
      "f-ponytail",
      "f-braids",
    ],
  })
    .notNull()
    .default("m-classic"),
  avatarGender: text("avatar_gender", { enum: ["male", "female"] })
    .notNull()
    .default("male"),
  avatarHue: integer("avatar_hue").notNull().default(265),
  avatarImageKey: text("avatar_image_key").notNull().default(""),
  status: text("status", { enum: ["friend", "requested"] })
    .notNull()
    .default("friend"),
  showOnMap: integer("show_on_map").notNull().default(0),
  createdAt: ts("created_at"),
});

export const going = sqliteTable("going", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  eventId: integer("event_id").notNull(),
  friendId: integer("friend_id"),
  isSelf: integer("is_self").notNull().default(0),
  // Member account this self-going row belongs to (migration 0021, M8),
  // so deleteAccount can scope its delete to the caller. NULL on old rows.
  accountId: integer("account_id"),
  createdAt: ts("created_at"),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  eventId: integer("event_id").notNull(),
  author: text("author").notNull(),
  authorKind: text("author_kind", { enum: ["you", "friend", "organiser"] })
    .notNull()
    .default("you"),
  body: text("body").notNull(),
  kind: text("kind", {
    enum: ["text", "announcement", "ticket", "location"],
  })
    .notNull()
    .default("text"),
  createdAt: ts("created_at"),
});

export const splits = sqliteTable("splits", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  eventId: integer("event_id").notNull(),
  ticketTypeId: integer("ticket_type_id").notNull(),
  title: text("title").notNull().default(""),
  totalTari: real("total_tari").notNull(),
  status: text("status", { enum: ["open", "complete", "expired"] })
    .notNull()
    .default("open"),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
});

// Resale market: a holder lists a valid ticket for resale at or under
// the price it was bought for. The cap is enforced in the action. A
// listing is a real row until it sells, is cancelled, or the ticket
// stops being valid.
export const resaleListings = sqliteTable("resale_listings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ticketId: integer("ticket_id").notNull(),
  eventId: integer("event_id").notNull(),
  sellerName: text("seller_name").notNull(),
  priceTari: real("price_tari").notNull(),
  status: text("status", { enum: ["open", "sold", "cancelled"] })
    .notNull()
    .default("open"),
  buyerName: text("buyer_name").notNull().default(""),
  createdAt: ts("created_at"),
  soldAt: integer("sold_at", { mode: "timestamp_ms" }),
});

// The limited edition Soon collectible: one per ticket holder, claimed
// in the app once the holder holds at least one real ticket. An app
// record for now; it becomes an on chain collectible once the Doorlist
// template is published.
export const soonCollectibles = sqliteTable("soon_collectibles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id"),
  holderName: text("holder_name").notNull(),
  ticketId: integer("ticket_id").notNull(),
  claimedAt: ts("claimed_at"),
});

export const splitShares = sqliteTable("split_shares", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  splitId: integer("split_id").notNull(),
  payerName: text("payer_name").notNull(),
  amountTari: real("amount_tari").notNull(),
  paid: integer("paid").notNull().default(0),
  // Member account that paid this share (migration 0023, C4), so the
  // ticket minted for the share is owned by its payer.
  paidByAccountId: integer("paid_by_account_id"),
  createdAt: ts("created_at"),
});

// Server-issued buy intents (migration 0023, M2). One unguessable
// reference per buy intent (ticket type + buyer + price), valid 24
// hours. buyTicket only accepts a reference issued here.
export const buyIntents = sqliteTable("buy_intents", {
  key: text("key").primaryKey(),
  ticketTypeId: integer("ticket_type_id").notNull(),
  buyerAccountId: integer("buyer_account_id"),
  priceTari: real("price_tari").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: ts("created_at"),
});

export const collectibles = sqliteTable("collectibles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ticketId: integer("ticket_id").notNull(),
  eventId: integer("event_id").notNull(),
  name: text("name").notNull(),
  mintedAt: ts("minted_at"),
});

export const checklist = sqliteTable("checklist", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemKey: text("item_key").notNull(),
  label: text("label").notNull(),
  done: integer("done").notNull().default(0),
  note: text("note").notNull().default(""),
  updatedAt: ts("updated_at"),
});

export const offlineQueue = sqliteTable("offline_queue", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  eventId: integer("event_id").notNull(),
  ticketCode: text("ticket_code").notNull(),
  result: text("result").notNull().default("queued"),
  queuedAt: ts("queued_at"),
  syncedAt: integer("synced_at", { mode: "timestamp_ms" }),
});

export const accounts = sqliteTable(
  "accounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    displayName: text("display_name").notNull().default(""),
    handle: text("handle").notNull().default(""),
    email: text("email").notNull().default(""),
    avatarStyle: text("avatar_style", {
      enum: [
        "upload",
        "m-classic",
        "m-waves",
        "m-cap",
        "m-locs",
        "f-bob",
        "f-curls",
        "f-ponytail",
        "f-braids",
      ],
    })
      .notNull()
      .default("m-classic"),
    avatarGender: text("avatar_gender", { enum: ["male", "female"] })
      .notNull()
      .default("male"),
    avatarHue: integer("avatar_hue").notNull().default(265),
    avatarImageKey: text("avatar_image_key").notNull().default(""),
    walletAddress: text("wallet_address").notNull().default(""),
    walletConnected: integer("wallet_connected").notNull().default(0),
    walletNetwork: text("wallet_network").notNull().default(""),
    signInPinHash: text("sign_in_pin_hash").notNull().default(""),
    // Organiser/admin role (migration 0020, H2). 'member' by default;
    // 'admin' is the founding organiser account. No self-promotion path.
    role: text("role", { enum: ["member", "admin"] })
      .notNull()
      .default("member"),
    createdAt: ts("created_at"),
  },
  (t) => [
    uniqueIndex("accounts_handle_unique").on(t.handle),
    // Partial (migration 0021, M9): wallet accounts carry no email, so
    // empty emails must not collide; real emails stay unique.
    uniqueIndex("accounts_email_unique")
      .on(t.email)
      .where(sql`email <> ''`),
  ],
);

export const emailVerifications = sqliteTable("email_verifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull(),
  codeHash: text("code_hash").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  attempts: integer("attempts").notNull().default(0),
  verified: integer("verified").notNull().default(0),
  consumed: integer("consumed").notNull().default(0),
  // Set to 1 the one time the member's own Muse agent fetches the
  // pending code for email delivery (fetchPendingEmailCode). A second
  // fetch for the same code is refused. The code itself is never
  // stored here, only its hash above.
  agentFetched: integer("agent_fetched").notNull().default(0),
  createdAt: ts("created_at"),
});

// Reference listings: real third party events the user supplied with
// their official dates, places and website links. Doorlist does not
// sell tickets for these; each row links out to the organiser's own
// site. Rows are imported once from the exact supplied list and are
// never edited from code afterwards.
export const referenceEvents = sqliteTable("reference_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["event", "hackathon"] })
    .notNull()
    .default("event"),
  startsAt: integer("starts_at", { mode: "timestamp_ms" }).notNull(),
  endsAt: integer("ends_at", { mode: "timestamp_ms" }),
  dateNote: text("date_note").notNull().default(""),
  city: text("city").notNull().default(""),
  country: text("country").notNull().default(""),
  venue: text("venue").notNull().default(""),
  online: integer("online").notNull().default(0),
  url: text("url").notNull(),
  createdAt: ts("created_at"),
});

export const tariConfig = sqliteTable("tari_config", {
  id: integer("id").primaryKey(),
  network: text("network", { enum: ["mainnet", "esmeralda"] })
    .notNull()
    .default("mainnet"),
  templateAddress: text("template_address").notNull().default(""),
  componentAddress: text("component_address").notNull().default(""),
  tariPaymentAddress: text("tari_payment_address").notNull().default(""),
  codeUrl: text("code_url").notNull().default(""),
  appUrl: text("app_url").notNull().default(""),
  description: text("description").notNull().default(""),
  announcementUrl: text("announcement_url").notNull().default(""),
  announcementPlatform: text("announcement_platform", {
    enum: ["bluesky", "reddit", "medium", "youtube", "x", "none"],
  })
    .notNull()
    .default("none"),
  licence: text("licence").notNull().default("MIT"),
  updatedAt: ts("updated_at"),
});
