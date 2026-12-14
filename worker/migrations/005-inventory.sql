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
