ALTER TABLE `tickets` ADD COLUMN `discount_tari` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `tickets` ADD COLUMN `paid_with_wallet` integer DEFAULT 0 NOT NULL;
