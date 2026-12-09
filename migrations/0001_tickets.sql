-- Orders: one per WhatsApp purchase confirmed by staff.
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  fiesta TEXT NOT NULL,
  buyer TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  stage TEXT NOT NULL,
  unit_price INTEGER NOT NULL,
  total INTEGER NOT NULL,
  issued_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Tickets: one row per person entering. Times are Unix milliseconds.
CREATE TABLE tickets (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  fiesta TEXT NOT NULL,
  buyer TEXT NOT NULL,
  seq INTEGER NOT NULL,
  of INTEGER NOT NULL,
  -- 0 for the free ticket of each 4x3 group.
  price INTEGER NOT NULL,
  issued_by TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  used_at INTEGER,
  used_by TEXT,
  voided_at INTEGER,
  voided_by TEXT
);
CREATE INDEX tickets_fiesta ON tickets(fiesta, issued_at);
CREATE INDEX tickets_order ON tickets(order_id);

-- Failed admin logins, for rate limiting by IP.
CREATE TABLE login_failures (
  ip TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX login_failures_ip ON login_failures(ip, at);
