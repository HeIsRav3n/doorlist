CREATE TABLE tari_config (
  id INTEGER PRIMARY KEY,
  network TEXT NOT NULL DEFAULT 'mainnet',
  template_address TEXT NOT NULL DEFAULT '',
  component_address TEXT NOT NULL DEFAULT '',
  tari_payment_address TEXT NOT NULL DEFAULT '',
  code_url TEXT NOT NULL DEFAULT '',
  app_url TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  announcement_url TEXT NOT NULL DEFAULT '',
  announcement_platform TEXT NOT NULL DEFAULT 'none',
  licence TEXT NOT NULL DEFAULT 'MIT',
  updated_at INTEGER NOT NULL
);
