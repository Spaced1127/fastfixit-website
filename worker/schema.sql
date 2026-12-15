-- FastFixIt repair request inbox
-- Run after creating the D1 database:
--   npx wrangler d1 execute fastfixit-requests --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS repair_requests (
  reference TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  contact TEXT,
  source TEXT,
  source_detail TEXT,
  device TEXT,
  device_id TEXT,
  model TEXT,
  serial TEXT,
  fault_category TEXT,
  fault_label TEXT,
  details TEXT,
  previous TEXT,
  liquid TEXT,
  handoff TEXT,
  mail_in INTEGER NOT NULL DEFAULT 0,
  return_street TEXT,
  return_city TEXT,
  return_state TEXT,
  return_zip TEXT,
  return_address TEXT,
  shipping_carrier TEXT,
  tracking_number TEXT,
  accessories TEXT,
  estimate TEXT,
  photo_count INTEGER NOT NULL DEFAULT 0,
  email_status TEXT,
  tracker_ticket_number INTEGER,
  tracker_ticket_id TEXT,
  tracker_public_token TEXT,
  tracker_status TEXT,
  tracker_synced_at TEXT,
  tracker_error TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_repair_requests_created
  ON repair_requests (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_repair_requests_status
  ON repair_requests (status);-- Submission limit for the public repair form (see rateLimited in src/index.js).
-- Stores only a hashed connection/email key and a timestamp; rows older than
-- an hour are deleted on every submission.
CREATE TABLE IF NOT EXISTS intake_hits (
  k TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intake_hits_k_at ON intake_hits (k, at);
-- For-sale inventory (see INVENTORY_API.md and src/inventory.js)
CREATE TABLE IF NOT EXISTS inventory (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  platform TEXT,
  condition TEXT,
  price INTEGER NOT NULL DEFAULT 0,
  warranty_days INTEGER NOT NULL DEFAULT 90,
  description TEXT,
  includes TEXT,
  status TEXT NOT NULL DEFAULT 'available',
  photos TEXT NOT NULL DEFAULT '[]',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sold_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_inventory_status ON inventory (status, sort);

CREATE TABLE IF NOT EXISTS inventory_photos (
  key TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inventory_photos_item ON inventory_photos (item_id);

CREATE TABLE IF NOT EXISTS inventory_holds (
  reference TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  item_title TEXT,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  contact TEXT,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inventory_holds_created ON inventory_holds (created_at DESC);

-- Guides / blog posts (see GUIDES_API.md and src/posts.js)
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_posts_status_published ON posts (status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_updated ON posts (updated_at DESC);

CREATE TABLE IF NOT EXISTS post_images (
  key TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_images_post ON post_images (post_id);
-- Official repair quotes (see QUOTES_API.md and src/quotes.js).
-- Line items are stored as JSON text; totals are computed on read.
-- The price list lives in the existing `settings` table (key "prices").
CREATE TABLE IF NOT EXISTS quotes (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  token TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  customer_email TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
  serial TEXT NOT NULL DEFAULT '',
  findings TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL DEFAULT '[]',
  tax_rate REAL NOT NULL DEFAULT 0,
  shipping INTEGER NOT NULL DEFAULT 0,
  turnaround TEXT NOT NULL DEFAULT '',
  valid_days INTEGER NOT NULL DEFAULT 14,
  warranty_days INTEGER NOT NULL DEFAULT 90,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  customer_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT,
  responded_at TEXT,
  expires_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes (status);
