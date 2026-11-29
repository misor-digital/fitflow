-- Data for local development and the end-to-end tests.
-- Applied by `supabase db reset` after the migrations. Never run this against
-- a shared or production database.
--
-- The migrations already add the box types, prices, options, site settings
-- and delivery prices. This file adds what the tests need on top: delivery
-- cycles that are still open whenever the tests run, and a promo code.
-- Test accounts are created by tests/e2e/global-setup.ts.

-- The cycle seeded by the migrations has a fixed date in the past.
UPDATE delivery_cycles
SET status = 'delivered'
WHERE delivery_date < CURRENT_DATE AND status = 'upcoming';

INSERT INTO delivery_cycles (delivery_date, order_cutoff_at, status, title)
VALUES
  (CURRENT_DATE + 21, (CURRENT_DATE + 19)::timestamp AT TIME ZONE 'Europe/Sofia' + INTERVAL '14 hours', 'upcoming', 'Тестова кутия 1'),
  (CURRENT_DATE + 51, (CURRENT_DATE + 49)::timestamp AT TIME ZONE 'Europe/Sofia' + INTERVAL '14 hours', 'upcoming', 'Тестова кутия 2');

INSERT INTO promo_codes (code, discount_percent, description, is_enabled)
VALUES ('TEST10', 10, 'End-to-end test code', true);
