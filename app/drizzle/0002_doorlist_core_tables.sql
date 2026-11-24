DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE profiles (
  id INTEGER PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  handle TEXT NOT NULL DEFAULT '',
  avatar_style TEXT NOT NULL DEFAULT 'prism',
  avatar_hue INTEGER NOT NULL DEFAULT 265,
  frame TEXT NOT NULL DEFAULT 'none',
  show_on_map INTEGER NOT NULL DEFAULT 0,
  show_in_chat INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT 'night',
  starts_at INTEGER NOT NULL,
  timezone TEXT NOT NULL DEFAULT '',
  venue_name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  locality TEXT NOT NULL DEFAULT '',
  lat REAL,
  lng REAL,
  entrance TEXT NOT NULL DEFAULT '',
  zone TEXT NOT NULL DEFAULT '',
  capacity INTEGER NOT NULL DEFAULT 100,
  organiser_name TEXT NOT NULL DEFAULT '',
  venue_partner TEXT NOT NULL DEFAULT '',
  organiser_bps INTEGER NOT NULL DEFAULT 8000,
  venue_bps INTEGER NOT NULL DEFAULT 2000,
  refund_cutoff_hours INTEGER NOT NULL DEFAULT 24,
  status TEXT NOT NULL DEFAULT 'live',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE ticket_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  price_tari REAL NOT NULL,
  fiat_label TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 50,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL,
  ticket_type_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  holder_name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'buy',
  price_locked_tari REAL NOT NULL,
  fiat_locked TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'valid',
  resale_price REAL,
  created_at INTEGER NOT NULL,
  checked_in_at INTEGER
);
--> statement-breakpoint
CREATE TABLE claim_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL,
  ticket_type_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  used_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE friends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  handle TEXT NOT NULL DEFAULT '',
  avatar_style TEXT NOT NULL DEFAULT 'prism',
  avatar_hue INTEGER NOT NULL DEFAULT 265,
  status TEXT NOT NULL DEFAULT 'friend',
  show_on_map INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE going (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL,
  friend_id INTEGER,
  is_self INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL,
  author TEXT NOT NULL,
  author_kind TEXT NOT NULL DEFAULT 'you',
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'text',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE splits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL,
  ticket_type_id INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  total_tari REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE split_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  split_id INTEGER NOT NULL,
  payer_name TEXT NOT NULL,
  amount_tari REAL NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE collectibles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL,
  event_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  minted_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE checklist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_key TEXT NOT NULL,
  label TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE offline_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL,
  ticket_code TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT 'queued',
  queued_at INTEGER NOT NULL,
  synced_at INTEGER
);
