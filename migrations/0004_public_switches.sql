-- Owner switches for the home section: how many tickets are left, and the next stage price.
ALTER TABLE fiesta_settings ADD COLUMN remaining_visible INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fiesta_settings ADD COLUMN next_price_visible INTEGER NOT NULL DEFAULT 1;
