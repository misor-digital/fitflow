-- Baseline: the schema that existed before the first migration.
--
-- The preorders table, the box_type enum and two functions were created by
-- hand in the Supabase SQL Editor in December 2025 (the original
-- lib/supabase/schema.sql and add_promo_code_columns.sql). No migration ever
-- created them, so the later migrations could not build a database from empty.
-- This file recreates that starting point so a local or test database can be
-- built with `supabase db reset`.
--
-- It must never change a database that already has this schema. Later
-- migrations replaced the functions and policies created here, and running
-- these statements again would undo that. The whole file is therefore one
-- block that stops immediately when the preorders table already exists.
--
-- On staging and production, mark it as applied without running it:
--   supabase migration repair --status applied 20251221000000

DO $baseline$
BEGIN
  IF to_regclass('public.preorders') IS NOT NULL THEN
    RAISE NOTICE 'Baseline skipped: public.preorders already exists.';
    RETURN;
  END IF;

  CREATE TYPE box_type AS ENUM (
    'monthly-standard',
    'monthly-premium',
    'monthly-premium-monthly',
    'monthly-premium-seasonal',
    'onetime-standard',
    'onetime-premium'
  );

  -- Human-readable order ID, format FF-{DDMMYY}-{RAND(6)}, e.g. FF-201224-A7K2M9
  CREATE FUNCTION generate_order_id()
  RETURNS TEXT AS $fn$
  DECLARE
    date_part TEXT;
    random_part TEXT;
    new_order_id TEXT;
    chars TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  BEGIN
    date_part := TO_CHAR(NOW(), 'DDMMYY');

    random_part := '';
    FOR i IN 1..6 LOOP
      random_part := random_part || SUBSTR(chars, FLOOR(RANDOM() * LENGTH(chars) + 1)::INT, 1);
    END LOOP;

    new_order_id := 'FF-' || date_part || '-' || random_part;

    RETURN new_order_id;
  END;
  $fn$ LANGUAGE plpgsql;

  CREATE TABLE preorders (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    order_id TEXT UNIQUE DEFAULT generate_order_id() NOT NULL,

    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT,

    box_type box_type NOT NULL,

    wants_personalization BOOLEAN NOT NULL DEFAULT false,

    sports TEXT[] DEFAULT NULL,
    sport_other TEXT,
    colors TEXT[] DEFAULT NULL,
    flavors TEXT[] DEFAULT NULL,
    flavor_other TEXT,
    size_upper TEXT,
    size_lower TEXT,
    dietary TEXT[] DEFAULT NULL,
    dietary_other TEXT,
    additional_notes TEXT,

    -- From add_promo_code_columns.sql
    promo_code TEXT DEFAULT NULL,
    discount_percent NUMERIC(5,2) DEFAULT NULL,
    original_price_eur NUMERIC(10,2) DEFAULT NULL,
    final_price_eur NUMERIC(10,2) DEFAULT NULL,

    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
  );

  CREATE INDEX idx_preorders_email ON preorders(email);
  CREATE INDEX idx_preorders_created_at ON preorders(created_at DESC);
  CREATE INDEX idx_preorders_box_type ON preorders(box_type);
  CREATE INDEX idx_preorders_order_id ON preorders(order_id);
  CREATE INDEX idx_preorders_promo_code ON preorders(promo_code) WHERE promo_code IS NOT NULL;

  CREATE FUNCTION update_updated_at_column()
  RETURNS TRIGGER AS $fn$
  BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
  END;
  $fn$ LANGUAGE plpgsql;

  CREATE TRIGGER update_preorders_updated_at
    BEFORE UPDATE ON preorders
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

  ALTER TABLE preorders ENABLE ROW LEVEL SECURITY;

  CREATE POLICY "Allow anon inserts" ON preorders
    FOR INSERT
    TO anon
    WITH CHECK (true);

  CREATE POLICY "Allow service role full access" ON preorders
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

  GRANT INSERT ON preorders TO anon;
  GRANT SELECT ON preorders TO authenticated;
  GRANT ALL ON preorders TO service_role;

  COMMENT ON TABLE preorders IS 'Stores FitFlow subscription box preorder information';
END
$baseline$;
