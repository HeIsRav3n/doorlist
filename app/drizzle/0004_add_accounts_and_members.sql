CREATE TABLE IF NOT EXISTS `accounts` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `display_name` text NOT NULL DEFAULT '',
  `handle` text NOT NULL DEFAULT '',
  `email` text NOT NULL DEFAULT '',
  `avatar_style` text DEFAULT 'prism' NOT NULL,
  `avatar_hue` integer DEFAULT 265 NOT NULL,
  `wallet_address` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `accounts_handle_unique` ON `accounts` (`handle`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `accounts_email_unique` ON `accounts` (`email`);
