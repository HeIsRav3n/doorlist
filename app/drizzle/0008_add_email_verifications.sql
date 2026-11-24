CREATE TABLE IF NOT EXISTS `email_verifications` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `email` text NOT NULL,
  `code_hash` text NOT NULL,
  `expires_at` integer NOT NULL,
  `attempts` integer NOT NULL DEFAULT 0,
  `verified` integer NOT NULL DEFAULT 0,
  `consumed` integer NOT NULL DEFAULT 0,
  `created_at` integer NOT NULL
);
