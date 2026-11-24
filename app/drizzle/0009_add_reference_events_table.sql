CREATE TABLE IF NOT EXISTS `reference_events` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `name` text NOT NULL,
  `kind` text NOT NULL DEFAULT 'event',
  `starts_at` integer NOT NULL,
  `ends_at` integer,
  `date_note` text NOT NULL DEFAULT '',
  `city` text NOT NULL DEFAULT '',
  `country` text NOT NULL DEFAULT '',
  `venue` text NOT NULL DEFAULT '',
  `online` integer NOT NULL DEFAULT 0,
  `url` text NOT NULL,
  `created_at` integer NOT NULL
);
