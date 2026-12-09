-- Per-fiesta counters kept by triggers, so stats, pricing and every door scan read one row
-- instead of every ticket (D1 free plan: 5M rows read per day).
CREATE TABLE fiesta_counts (
  fiesta TEXT PRIMARY KEY,
  issued INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,
  voided INTEGER NOT NULL DEFAULT 0,
  revenue INTEGER NOT NULL DEFAULT 0
);

INSERT INTO fiesta_counts (fiesta, issued, used, voided, revenue)
SELECT
  fiesta,
  SUM(voided_at IS NULL),
  SUM(used_at IS NOT NULL AND voided_at IS NULL),
  SUM(voided_at IS NOT NULL),
  SUM(CASE WHEN voided_at IS NULL THEN price ELSE 0 END)
FROM tickets GROUP BY fiesta;

CREATE TRIGGER tickets_count_insert AFTER INSERT ON tickets
BEGIN
  INSERT INTO fiesta_counts (fiesta) VALUES (NEW.fiesta) ON CONFLICT (fiesta) DO NOTHING;
  UPDATE fiesta_counts SET issued = issued + 1, revenue = revenue + NEW.price WHERE fiesta = NEW.fiesta;
END;

CREATE TRIGGER tickets_count_used AFTER UPDATE OF used_at ON tickets
WHEN OLD.used_at IS NULL AND NEW.used_at IS NOT NULL
BEGIN
  UPDATE fiesta_counts SET used = used + 1 WHERE fiesta = NEW.fiesta;
END;

CREATE TRIGGER tickets_count_voided AFTER UPDATE OF voided_at ON tickets
WHEN OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
BEGIN
  UPDATE fiesta_counts
  SET issued = issued - 1,
      voided = voided + 1,
      revenue = revenue - NEW.price,
      used = used - (NEW.used_at IS NOT NULL)
  WHERE fiesta = NEW.fiesta;
END;
