ALTER TABLE `splits` ADD COLUMN `expires_at` integer;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `resale_listings` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `ticket_id` integer NOT NULL,
  `event_id` integer NOT NULL,
  `seller_name` text NOT NULL,
  `price_tari` real NOT NULL,
  `status` text NOT NULL DEFAULT 'open',
  `buyer_name` text NOT NULL DEFAULT '',
  `created_at` integer NOT NULL,
  `sold_at` integer
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `soon_collectibles` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `account_id` integer,
  `holder_name` text NOT NULL,
  `ticket_id` integer NOT NULL,
  `claimed_at` integer NOT NULL
);
