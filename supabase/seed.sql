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

-- ----------------------------------------------------------------------------
-- Demo stock and the Christmas edition ("Специални кутии"). Invented data only.
-- Stock is added through record_inventory_movement (reason 'restock'); the
-- quantity column is never written directly.
-- ----------------------------------------------------------------------------

CREATE FUNCTION pg_temp.seed_product(
  p_category TEXT,
  p_name TEXT,
  p_description TEXT,
  p_is_vegan BOOLEAN,
  p_garment_part TEXT
) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
  v_id UUID;
BEGIN
  INSERT INTO inventory_products (category_id, name, description, is_vegan, garment_part)
  SELECT c.id, p_name, p_description, p_is_vegan, p_garment_part
  FROM inventory_categories c
  WHERE c.name = p_category
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE FUNCTION pg_temp.seed_variant(
  p_product UUID,
  p_label TEXT,
  p_colour_hex TEXT,
  p_size TEXT,
  p_quantity INTEGER
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_id UUID;
BEGIN
  INSERT INTO inventory_variants (product_id, label, colour_hex, size)
  VALUES (p_product, p_label, p_colour_hex, p_size)
  RETURNING id INTO v_id;

  PERFORM record_inventory_movement(v_id, p_quantity, 'restock', 'Начална наличност (демо)', NULL, NULL);
END;
$$;

-- Everything below runs in ONE statement (a single transaction) that takes the
-- global inventory lock first, before any row is inserted: this is the lock order
-- every stock-changing operation follows (advisory lock, then row locks).
DO $$
DECLARE
  v_product UUID;
  v_edition UUID;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  INSERT INTO inventory_categories (name, sort_order, is_sized)
  VALUES
    ('Облекло', 1, true),
    ('Добавки', 2, false),
    ('Спортен аксесоар', 3, false),
    ('Протеин и здравословни снакове', 4, false);

  -- Облекло: 2 tops, 1 bottom, sizes S/M/L, several at quantity 1
  v_product := pg_temp.seed_product('Облекло', 'Суитшърт Север', 'Топъл суитшърт за зимните тренировки.', false, 'top');
  PERFORM pg_temp.seed_variant(v_product, 'тъмносин', '#1F2A44', 'S', 1);
  PERFORM pg_temp.seed_variant(v_product, 'тъмносин', '#1F2A44', 'M', 3);
  PERFORM pg_temp.seed_variant(v_product, 'тъмносин', '#1F2A44', 'L', 2);

  v_product := pg_temp.seed_product('Облекло', 'Тениска Лед', 'Лека тениска за активни дни.', false, 'top');
  PERFORM pg_temp.seed_variant(v_product, 'бяла', '#F5F5F5', 'S', 2);
  PERFORM pg_temp.seed_variant(v_product, 'бяла', '#F5F5F5', 'M', 1);
  PERFORM pg_temp.seed_variant(v_product, 'бяла', '#F5F5F5', 'L', 4);

  v_product := pg_temp.seed_product('Облекло', 'Клин Зима', 'Клин за тренировка на открито.', false, 'bottom');
  PERFORM pg_temp.seed_variant(v_product, 'черен', '#1A1A1A', 'S', 1);
  PERFORM pg_temp.seed_variant(v_product, 'черен', '#1A1A1A', 'M', 2);
  PERFORM pg_temp.seed_variant(v_product, 'черен', '#1A1A1A', 'L', 3);

  -- Добавки
  v_product := pg_temp.seed_product('Добавки', 'Витамин Заряд', 'Комплекс от витамини за всеки ден.', false, NULL);
  PERFORM pg_temp.seed_variant(v_product, '', NULL, NULL, 10);

  v_product := pg_temp.seed_product('Добавки', 'Магнезий Релакс', 'Магнезий за по-добро възстановяване.', false, NULL);
  PERFORM pg_temp.seed_variant(v_product, '', NULL, NULL, 12);

  -- Спортен аксесоар
  v_product := pg_temp.seed_product('Спортен аксесоар', 'Шейкър Айсберг', 'Шейкър с метална топка за разбъркване.', false, NULL);
  PERFORM pg_temp.seed_variant(v_product, '', NULL, NULL, 6);

  v_product := pg_temp.seed_product('Спортен аксесоар', 'Ластик Вълна', 'Ластик за тренировка у дома.', false, NULL);
  PERFORM pg_temp.seed_variant(v_product, '', NULL, NULL, 9);

  -- Протеин и здравословни снакове: one with two flavours (one at quantity 1), one vegan
  v_product := pg_temp.seed_product('Протеин и здравословни снакове', 'Протеинов бар Север', 'Протеинов бар без добавена захар.', false, NULL);
  PERFORM pg_temp.seed_variant(v_product, 'какао', NULL, NULL, 15);
  PERFORM pg_temp.seed_variant(v_product, 'кокос', NULL, NULL, 1);

  v_product := pg_temp.seed_product('Протеин и здравословни снакове', 'Ядков микс Планина', 'Микс от сурови ядки.', true, NULL);
  PERFORM pg_temp.seed_variant(v_product, '', NULL, NULL, 12);

  v_product := pg_temp.seed_product('Протеин и здравословни снакове', 'Хрупкав нахут', 'Печен нахут със сол.', false, NULL);
  PERFORM pg_temp.seed_variant(v_product, '', NULL, NULL, 10);

  v_product := pg_temp.seed_product('Протеин и здравословни снакове', 'Блокче Гора', 'Блокче с овес и мед.', false, NULL);
  PERFORM pg_temp.seed_variant(v_product, '', NULL, NULL, 14);

  v_product := pg_temp.seed_product('Протеин и здравословни снакове', 'Сушени плодове Лято', 'Сушени плодове без захар.', false, NULL);
  PERFORM pg_temp.seed_variant(v_product, '', NULL, NULL, 9);

  -- The Christmas edition: standard = 1 supplement + 1 accessory + 4 snacks;
  -- premium = the same + 1 garment. Delivery within 3 working days.
  INSERT INTO editions (slug, name, intro, is_active, modes, tiers, delivery_working_days, preset, sort_order)
  VALUES (
    'koleda',
    'Коледна кутия',
    'Направи своята коледна кутия или остави избора на нас.',
    true,
    ARRAY['self_pick', 'staff_pick'],
    ARRAY['standard', 'premium'],
    3,
    'christmas',
    0
  )
  RETURNING id INTO v_edition;

  INSERT INTO edition_slots (edition_id, tier, category_id, quantity, sort_order)
  SELECT v_edition, slot.tier, category.id, slot.quantity, slot.sort_order
  FROM (
    VALUES
      ('standard', 'Добавки', 1, 0),
      ('standard', 'Спортен аксесоар', 1, 1),
      ('standard', 'Протеин и здравословни снакове', 4, 2),
      ('premium', 'Добавки', 1, 3),
      ('premium', 'Спортен аксесоар', 1, 4),
      ('premium', 'Протеин и здравословни снакове', 4, 5),
      ('premium', 'Облекло', 1, 6)
  ) AS slot(tier, category_name, quantity, sort_order)
  JOIN inventory_categories category ON category.name = slot.category_name;
END;
$$;
