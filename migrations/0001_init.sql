-- Wishlist schema (Cloudflare D1 / SQLite)

CREATE TABLE gifts (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description  TEXT,
  category     TEXT NOT NULL DEFAULT 'other'
               CHECK (category IN ('tech','home','games','clothing','books','fitness','other')),
  priority     TEXT NOT NULL DEFAULT 'medium'
               CHECK (priority IN ('high','medium','low')),
  price_range  TEXT,
  purchased    INTEGER NOT NULL DEFAULT 0 CHECK (purchased IN (0, 1)),
  purchased_at TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE gift_links (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  gift_id     TEXT NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  store       TEXT,
  og_title    TEXT,
  og_image    TEXT,
  og_price    TEXT,
  og_brand    TEXT,
  enriched_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_gift_links_gift_id ON gift_links(gift_id);
CREATE INDEX idx_gift_links_enriched_at ON gift_links(enriched_at);

-- Failed code attempts, used to throttle brute-forcing of ADMIN_CODE / PURCHASE_CODE.
CREATE TABLE auth_failures (
  scope TEXT NOT NULL,      -- 'admin' | 'purchase'
  actor TEXT NOT NULL,      -- client IP
  ts    INTEGER NOT NULL    -- unix ms
);
CREATE INDEX idx_auth_failures ON auth_failures(scope, actor, ts);
