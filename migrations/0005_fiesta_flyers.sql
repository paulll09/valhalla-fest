-- Flyer uploaded from /admin. The image lives in R2 (binding FLYERS); without a row the
-- flyer from src/data/fiestas.ts is used.
CREATE TABLE fiesta_flyers (
  fiesta TEXT PRIMARY KEY,
  -- R2 object key.
  object_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);
