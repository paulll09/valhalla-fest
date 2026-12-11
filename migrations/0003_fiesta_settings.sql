-- Sale settings edited from /admin. A fiesta without a row uses src/data/fiestas.ts.
CREATE TABLE fiesta_settings (
  fiesta TEXT PRIMARY KEY,
  -- JSON array of price stages (label, price, maxSold, endsAt, closed).
  stages TEXT NOT NULL,
  sales_paused INTEGER NOT NULL DEFAULT 0,
  counter_visible INTEGER NOT NULL DEFAULT 0,
  counter_min INTEGER NOT NULL DEFAULT 0,
  -- Unix ms; also the version for optimistic concurrency (two staff saving at once).
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);

-- Who changed what, shown in the panel history.
CREATE TABLE settings_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fiesta TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  changed_at INTEGER NOT NULL,
  -- JSON array of human-readable lines.
  changes TEXT NOT NULL
);
CREATE INDEX settings_log_fiesta ON settings_log(fiesta, changed_at);
