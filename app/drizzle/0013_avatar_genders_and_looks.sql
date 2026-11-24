ALTER TABLE `profiles` ADD COLUMN `avatar_gender` text DEFAULT 'male' NOT NULL;
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `avatar_gender` text DEFAULT 'male' NOT NULL;
--> statement-breakpoint
ALTER TABLE `friends` ADD COLUMN `avatar_gender` text DEFAULT 'male' NOT NULL;
--> statement-breakpoint
UPDATE `profiles` SET `avatar_style` = 'm-classic' WHERE `avatar_style` IN ('character', 'frame');
--> statement-breakpoint
UPDATE `accounts` SET `avatar_style` = 'm-classic' WHERE `avatar_style` IN ('character', 'frame');
--> statement-breakpoint
UPDATE `friends` SET `avatar_style` = 'm-classic' WHERE `avatar_style` IN ('character', 'frame');
