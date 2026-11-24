ALTER TABLE `profiles` ADD COLUMN `account_id` integer;
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `wallet_connected` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `wallet_network` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `tickets` ADD COLUMN `tx_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `tickets` ADD COLUMN `network` text DEFAULT '' NOT NULL;
