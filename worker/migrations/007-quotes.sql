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
