-- ============================================================================
-- FitFlow - Complete Database Schema (as of 2026-10-31)
-- ============================================================================
--
-- This file represents the complete database schema after all migrations.
-- DO NOT run directly - use migrations for all schema changes.
-- This is a documentation/reference file only.
--
-- Migrations are the source of truth for DB changes.
-- ============================================================================


-- ============================================================================
-- 1. Custom Enums
-- ============================================================================

CREATE TYPE box_type AS ENUM (
  'monthly-standard',
  'monthly-premium',
  'monthly-premium-monthly',
  'monthly-premium-seasonal',
  'onetime-standard',
  'onetime-premium'
);

CREATE TYPE user_type AS ENUM ('customer', 'staff');

CREATE TYPE staff_role AS ENUM (
  'super_admin',
  'admin',
  'manager',
  'warehouse',
  'marketing',
  'support',
  'finance',
  'content',
  'analyst'
);

CREATE TYPE order_status AS ENUM (
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'refunded'
);
COMMENT ON TYPE order_status IS 'Lifecycle states for an order';

CREATE TYPE preorder_conversion_status AS ENUM ('pending', 'converted', 'expired');

CREATE TYPE delivery_cycle_status AS ENUM ('upcoming', 'delivered', 'archived');
COMMENT ON TYPE delivery_cycle_status IS 'Lifecycle states for a delivery cycle: upcoming (not yet shipped), delivered (shipped, may or may not be revealed), archived (past, no longer relevant)';

CREATE TYPE subscription_status AS ENUM ('active', 'paused', 'cancelled', 'expired');
COMMENT ON TYPE subscription_status IS 'Lifecycle states for a subscription: active (receiving boxes), paused (temporarily stopped), cancelled (permanently stopped), expired (ran out / admin terminated)';

CREATE TYPE box_price_info AS (
  box_type_id TEXT,
  box_type_name TEXT,
  original_price_eur NUMERIC,
  original_price_bgn NUMERIC,
  discount_percent INTEGER,
  discount_amount_eur NUMERIC,
  discount_amount_bgn NUMERIC,
  final_price_eur NUMERIC,
  final_price_bgn NUMERIC
);

CREATE TYPE email_campaign_type AS ENUM (
  'one-off',
  'preorder-conversion',
  'promotional',
  'lifecycle'
);
COMMENT ON TYPE email_campaign_type IS 'Types of email campaigns: one-off (manual), preorder-conversion (token-based), promotional (marketing), lifecycle (event-triggered)';

CREATE TYPE email_campaign_status AS ENUM (
  'draft',
  'scheduled',
  'sending',
  'sent',
  'paused',
  'cancelled',
  'failed'
);
COMMENT ON TYPE email_campaign_status IS 'Lifecycle states for an email campaign';

CREATE TYPE email_recipient_status AS ENUM (
  'pending',
  'sent',
  'delivered',
  'opened',
  'clicked',
  'bounced',
  'failed',
  'skipped'
);
COMMENT ON TYPE email_recipient_status IS 'Delivery status for individual campaign recipients, updated via Brevo webhooks';

CREATE TYPE email_log_status AS ENUM (
  'sent',
  'delivered',
  'opened',
  'clicked',
  'bounced',
  'failed'
);
COMMENT ON TYPE email_log_status IS 'Status for all email sends - both transactional and campaign';

CREATE TYPE target_list_type AS ENUM (
  'preorder-holders',
  'subscribers',
  'all-customers',
  'custom-list'
);
COMMENT ON TYPE target_list_type IS 'Audience targeting categories for email campaigns';


-- ============================================================================
-- 2. Shared Trigger Functions
-- ============================================================================

-- Auto-update updated_at column (used by multiple tables)
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;


-- ============================================================================
-- 3. Tables
-- ============================================================================

-- ---------- preorders ----------

CREATE TABLE preorders (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  order_id TEXT UNIQUE DEFAULT generate_order_id() NOT NULL,

  -- Contact Information
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  CONSTRAINT preorders_first_name_not_empty CHECK (char_length(trim(first_name)) >= 1),
  CONSTRAINT preorders_last_name_not_empty CHECK (char_length(trim(last_name)) >= 1),

  -- Box Selection
  box_type box_type NOT NULL,

  -- Personalization
  wants_personalization BOOLEAN NOT NULL DEFAULT false,
  sports TEXT[],
  sport_other TEXT,
  colors TEXT[],
  flavors TEXT[],
  flavor_other TEXT,
  size_upper TEXT,
  size_lower TEXT,
  dietary TEXT[],
  dietary_other TEXT,
  additional_notes TEXT,

  -- Promo / Pricing (added by add_promo_code_columns migration)
  promo_code TEXT,
  discount_percent NUMERIC(5,2),
  original_price_eur NUMERIC(10,2),
  final_price_eur NUMERIC(10,2),

  -- User link (added by 20260223120000)
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  -- Conversion tracking (added by 20260224120004)
  conversion_token UUID UNIQUE DEFAULT gen_random_uuid(),
  conversion_token_expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '90 days'),
  conversion_status preorder_conversion_status NOT NULL DEFAULT 'pending',
  converted_to_order_id UUID REFERENCES orders(id) ON DELETE SET NULL,

  -- GDPR email consent (added by 20260224120023)
  email_consent BOOLEAN NOT NULL DEFAULT false,
  email_consent_at TIMESTAMPTZ,

  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

COMMENT ON TABLE preorders IS 'Stores FitFlow subscription box preorder information (legacy - new flow uses orders table)';
COMMENT ON COLUMN preorders.box_type IS 'Type of subscription box selected';
COMMENT ON COLUMN preorders.wants_personalization IS 'Whether user opted for personalized box';
COMMENT ON COLUMN preorders.sports IS 'Array of sports/activities selected for personalization';
COMMENT ON COLUMN preorders.colors IS 'Array of preferred colors';
COMMENT ON COLUMN preorders.flavors IS 'Array of preferred flavors for supplements';
COMMENT ON COLUMN preorders.promo_code IS 'Applied promo code (e.g., FITFLOW10, FITFLOW25)';
COMMENT ON COLUMN preorders.discount_percent IS 'Discount percentage applied (e.g., 10, 25)';
COMMENT ON COLUMN preorders.original_price_eur IS 'Original price in EUR before discount';
COMMENT ON COLUMN preorders.final_price_eur IS 'Final price in EUR after discount';
COMMENT ON COLUMN preorders.user_id IS 'FK to auth.users - NULL for anonymous preorders, set when user links their preorder';
COMMENT ON COLUMN preorders.conversion_token IS 'UUID token for the preorder-to-order conversion link';
COMMENT ON COLUMN preorders.conversion_token_expires_at IS 'Expiry timestamp for the conversion token (default: 90 days from creation)';
COMMENT ON COLUMN preorders.conversion_status IS 'Tracks whether this preorder has been converted to a full order';
COMMENT ON COLUMN preorders.converted_to_order_id IS 'FK to the order created from this preorder (if converted)';
COMMENT ON COLUMN preorders.email_consent IS 'Whether the preorder holder has consented to receiving marketing emails (GDPR)';
COMMENT ON COLUMN preorders.email_consent_at IS 'Timestamp when email consent was granted';

-- Indexes
CREATE INDEX idx_preorders_email ON preorders(email);
CREATE INDEX idx_preorders_created_at ON preorders(created_at DESC);
CREATE INDEX idx_preorders_box_type ON preorders(box_type);
CREATE INDEX idx_preorders_order_id ON preorders(order_id);
CREATE INDEX idx_preorders_promo_code ON preorders(promo_code) WHERE promo_code IS NOT NULL;
CREATE INDEX idx_preorders_user_id ON preorders(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX idx_preorders_conversion_token ON preorders(conversion_token) WHERE conversion_token IS NOT NULL;
CREATE INDEX idx_preorders_conversion_status ON preorders(conversion_status);

-- Triggers
CREATE TRIGGER update_preorders_updated_at
  BEFORE UPDATE ON preorders
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- RLS
ALTER TABLE preorders ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow anon inserts" ON preorders
  FOR INSERT TO anon WITH CHECK (true);

CREATE POLICY "Allow service role full access" ON preorders
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE POLICY "Users can read own preorders" ON preorders
  FOR SELECT TO authenticated USING (user_id = auth.uid());

GRANT INSERT ON preorders TO anon;
GRANT SELECT ON preorders TO authenticated;
GRANT ALL ON preorders TO service_role;


-- ---------- box_types ----------

CREATE TABLE box_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  price_eur NUMERIC(10,2) NOT NULL,
  is_subscription BOOLEAN NOT NULL DEFAULT false,
  is_premium BOOLEAN NOT NULL DEFAULT false,
  frequency TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE box_types IS 'Subscription box types and pricing configuration';
COMMENT ON COLUMN box_types.id IS 'Unique identifier used in code (e.g., monthly-standard)';
COMMENT ON COLUMN box_types.name IS 'Display name in Bulgarian';
COMMENT ON COLUMN box_types.price_eur IS 'Price in EUR - source of truth for pricing';
COMMENT ON COLUMN box_types.is_subscription IS 'Whether this is a recurring subscription';
COMMENT ON COLUMN box_types.is_premium IS 'Whether this is a premium tier (includes clothing)';
COMMENT ON COLUMN box_types.frequency IS 'Delivery frequency: monthly, seasonal, or null for one-time';
COMMENT ON COLUMN box_types.is_enabled IS 'Soft delete flag - disabled types are hidden from customers';

CREATE INDEX idx_box_types_enabled ON box_types(is_enabled) WHERE is_enabled = true;
CREATE INDEX idx_box_types_sort ON box_types(sort_order);

CREATE TRIGGER update_box_types_updated_at
  BEFORE UPDATE ON box_types FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE box_types ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow anon read box_types" ON box_types
  FOR SELECT TO anon USING (is_enabled = true);
CREATE POLICY "Allow authenticated read box_types" ON box_types
  FOR SELECT TO authenticated USING (is_enabled = true);
CREATE POLICY "Allow service role full access box_types" ON box_types
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON box_types TO anon;
GRANT SELECT ON box_types TO authenticated;
GRANT ALL ON box_types TO service_role;


-- ---------- promo_codes ----------

CREATE TABLE promo_codes (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  code TEXT NOT NULL,
  discount_percent NUMERIC(5,2) NOT NULL CHECK (discount_percent > 0 AND discount_percent <= 100),
  description TEXT,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  max_uses INTEGER,
  current_uses INTEGER NOT NULL DEFAULT 0,
  min_order_value_eur NUMERIC(10,2),
  applicable_box_types TEXT[],
  max_uses_per_user INTEGER DEFAULT NULL,
  default_max_cycles INTEGER DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT promo_codes_default_max_cycles_positive CHECK (default_max_cycles IS NULL OR default_max_cycles >= 1)
);

COMMENT ON TABLE promo_codes IS 'Promotional discount codes for checkout';
COMMENT ON COLUMN promo_codes.code IS 'The promo code string (case-insensitive)';
COMMENT ON COLUMN promo_codes.discount_percent IS 'Discount percentage (1-100)';
COMMENT ON COLUMN promo_codes.is_enabled IS 'Quick toggle to enable/disable code';
COMMENT ON COLUMN promo_codes.starts_at IS 'Optional: code becomes valid after this time';
COMMENT ON COLUMN promo_codes.ends_at IS 'Optional: code expires after this time';
COMMENT ON COLUMN promo_codes.max_uses IS 'Optional: maximum number of times code can be used';
COMMENT ON COLUMN promo_codes.current_uses IS 'Counter for how many times code has been used';
COMMENT ON COLUMN promo_codes.applicable_box_types IS 'Optional: array of box_type IDs this code applies to';
COMMENT ON COLUMN promo_codes.max_uses_per_user IS 'Maximum times each user can use this code (NULL = unlimited)';
COMMENT ON COLUMN promo_codes.default_max_cycles IS 'Default number of subscription delivery cycles this promo applies to (1 = first order only, NULL = unlimited)';

CREATE UNIQUE INDEX idx_promo_codes_code_unique ON promo_codes(UPPER(code));
CREATE INDEX idx_promo_codes_active ON promo_codes(is_enabled, starts_at, ends_at) WHERE is_enabled = true;

CREATE OR REPLACE FUNCTION update_promo_codes_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_promo_codes_updated_at
  BEFORE UPDATE ON promo_codes FOR EACH ROW
  EXECUTE FUNCTION update_promo_codes_updated_at();

ALTER TABLE promo_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow service role full access promo_codes" ON promo_codes
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT ALL ON promo_codes TO service_role;


-- ---------- promo_code_usages ----------

CREATE TABLE promo_code_usages (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  promo_code_id UUID NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  used_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent same order from being counted twice
CREATE UNIQUE INDEX idx_promo_code_usages_order
  ON promo_code_usages(promo_code_id, order_id)
  WHERE order_id IS NOT NULL;

-- Fast per-user usage count lookups
CREATE INDEX idx_promo_code_usages_user
  ON promo_code_usages(promo_code_id, user_id);

COMMENT ON TABLE promo_code_usages IS 'Audit trail of individual promo code redemptions per user';

ALTER TABLE promo_code_usages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow service role full access promo_code_usages"
  ON promo_code_usages FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT ALL ON promo_code_usages TO service_role;


-- ---------- options ----------

CREATE TABLE options (
  id TEXT NOT NULL,
  option_set_id TEXT NOT NULL,
  label TEXT NOT NULL,
  value TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (option_set_id, id)
);

COMMENT ON TABLE options IS 'Configurable option sets for form selections (sports, colors, flavors, etc.)';
COMMENT ON COLUMN options.id IS 'Option value/key used in code';
COMMENT ON COLUMN options.option_set_id IS 'Group identifier (sports, colors, flavors, dietary, sizes)';
COMMENT ON COLUMN options.label IS 'Display label in Bulgarian';
COMMENT ON COLUMN options.value IS 'Optional additional value (e.g., hex color code)';
COMMENT ON COLUMN options.is_enabled IS 'Soft delete flag';

CREATE INDEX idx_options_set ON options(option_set_id, sort_order) WHERE is_enabled = true;

CREATE OR REPLACE FUNCTION update_options_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_options_updated_at
  BEFORE UPDATE ON options FOR EACH ROW
  EXECUTE FUNCTION update_options_updated_at();

ALTER TABLE options ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow anon read options" ON options
  FOR SELECT TO anon USING (is_enabled = true);
CREATE POLICY "Allow authenticated read options" ON options
  FOR SELECT TO authenticated USING (is_enabled = true);
CREATE POLICY "Allow service role full access options" ON options
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON options TO anon;
GRANT SELECT ON options TO authenticated;
GRANT ALL ON options TO service_role;


-- ---------- site_config ----------

CREATE TABLE site_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  description TEXT,
  value_type TEXT NOT NULL DEFAULT 'string',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE site_config IS 'Key-value store for site-wide configuration';
COMMENT ON COLUMN site_config.key IS 'Unique configuration key';
COMMENT ON COLUMN site_config.value IS 'Configuration value (stored as text)';
COMMENT ON COLUMN site_config.value_type IS 'Type hint for parsing: string, number, boolean, json';

CREATE OR REPLACE FUNCTION update_site_config_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_site_config_updated_at
  BEFORE UPDATE ON site_config FOR EACH ROW
  EXECUTE FUNCTION update_site_config_updated_at();

ALTER TABLE site_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow anon read site_config" ON site_config
  FOR SELECT TO anon USING (true);
CREATE POLICY "Allow authenticated read site_config" ON site_config
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Allow service role full access site_config" ON site_config
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON site_config TO anon;
GRANT SELECT ON site_config TO authenticated;
GRANT ALL ON site_config TO service_role;


-- ---------- user_profiles ----------

CREATE TABLE user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT,
  CONSTRAINT user_profiles_first_name_not_empty CHECK (char_length(trim(first_name)) >= 1),
  CONSTRAINT user_profiles_last_name_not_empty CHECK (char_length(trim(last_name)) >= 1),
  avatar_url TEXT,
  user_type user_type NOT NULL DEFAULT 'customer',
  staff_role staff_role,
  is_subscriber BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT staff_must_have_role CHECK (
    (user_type = 'staff' AND staff_role IS NOT NULL) OR
    (user_type = 'customer' AND staff_role IS NULL)
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE user_profiles IS 'Extended profile for auth.users - stores name, type, role, and subscriber flag';
COMMENT ON COLUMN user_profiles.user_type IS 'customer or staff';
COMMENT ON COLUMN user_profiles.staff_role IS 'Staff-only role. NULL for customers. Enforced by CHECK constraint.';
COMMENT ON COLUMN user_profiles.is_subscriber IS 'Whether the user is subscribed to marketing emails';

CREATE INDEX idx_user_profiles_user_type ON user_profiles(user_type);
CREATE INDEX idx_user_profiles_staff_role ON user_profiles(staff_role) WHERE staff_role IS NOT NULL;
CREATE INDEX idx_user_profiles_email ON user_profiles USING btree (id);

CREATE TRIGGER update_user_profiles_updated_at
  BEFORE UPDATE ON user_profiles FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own profile" ON user_profiles
  FOR SELECT TO authenticated USING (id = auth.uid());

CREATE POLICY "Users can update own profile" ON user_profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (
    id = auth.uid()
    AND user_type = (SELECT user_type FROM user_profiles WHERE id = auth.uid())
    AND staff_role IS NOT DISTINCT FROM (SELECT staff_role FROM user_profiles WHERE id = auth.uid())
  );

CREATE POLICY "Staff admins can read all profiles" ON user_profiles
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
      AND up.staff_role IN ('super_admin', 'admin', 'manager')
    )
  );

CREATE POLICY "Super admin manages staff" ON user_profiles
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
      AND up.staff_role = 'super_admin'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
      AND up.staff_role = 'super_admin'
    )
  );

CREATE POLICY "Service role full access on user_profiles" ON user_profiles
  FOR ALL TO service_role USING (true) WITH CHECK (true);


-- ---------- rate_limits ----------

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role only" ON rate_limits
  FOR ALL TO service_role USING (true) WITH CHECK (true);


-- ---------- delivery_cycles ----------

CREATE TABLE delivery_cycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_date DATE NOT NULL UNIQUE,
  order_cutoff_at TIMESTAMPTZ NOT NULL,
  status delivery_cycle_status NOT NULL DEFAULT 'upcoming',
  title TEXT,
  description TEXT,
  is_revealed BOOLEAN NOT NULL DEFAULT false,
  revealed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_cutoff_before_delivery CHECK (order_cutoff_at <= (delivery_date + TIME '23:59:59'))
);

COMMENT ON TABLE delivery_cycles IS 'Monthly delivery cycles - each row represents one box shipment date';
COMMENT ON COLUMN delivery_cycles.delivery_date IS 'The date this cycle ships (e.g. 2026-03-08)';
COMMENT ON COLUMN delivery_cycles.order_cutoff_at IS 'Deadline for accepting orders for this cycle (e.g. 2026-04-15T14:00:00+03:00)';
COMMENT ON COLUMN delivery_cycles.status IS 'Lifecycle state: upcoming, delivered, archived';
COMMENT ON COLUMN delivery_cycles.title IS 'Display name (e.g. "Март 2026 кутия")';
COMMENT ON COLUMN delivery_cycles.description IS 'Rich text for the revealed-box public page';
COMMENT ON COLUMN delivery_cycles.is_revealed IS 'Whether box contents are publicly visible';
COMMENT ON COLUMN delivery_cycles.revealed_at IS 'When admin revealed the contents';

CREATE INDEX idx_delivery_cycles_upcoming ON delivery_cycles(delivery_date)
  WHERE status = 'upcoming';
CREATE INDEX idx_delivery_cycles_revealed ON delivery_cycles(delivery_date DESC)
  WHERE is_revealed = true;
CREATE INDEX idx_delivery_cycles_status ON delivery_cycles(status);
CREATE INDEX idx_delivery_cycles_cutoff ON delivery_cycles(order_cutoff_at)
  WHERE status = 'upcoming';

CREATE TRIGGER trigger_delivery_cycles_updated_at
  BEFORE UPDATE ON delivery_cycles FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE delivery_cycles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "delivery_cycles_anon_read" ON delivery_cycles
  FOR SELECT TO anon USING (true);
CREATE POLICY "delivery_cycles_auth_read" ON delivery_cycles
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "delivery_cycles_service_role" ON delivery_cycles
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON delivery_cycles TO anon;
GRANT SELECT ON delivery_cycles TO authenticated;
GRANT ALL ON delivery_cycles TO service_role;


-- ---------- delivery_cycle_items ----------

CREATE TABLE delivery_cycle_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_cycle_id UUID NOT NULL REFERENCES delivery_cycles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  category TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE delivery_cycle_items IS 'Contents of each delivery cycle box - revealed publicly after delivery';
COMMENT ON COLUMN delivery_cycle_items.delivery_cycle_id IS 'FK to delivery_cycles - cascade deletes items when cycle is removed';
COMMENT ON COLUMN delivery_cycle_items.name IS 'Item display name (e.g. "Whey Protein 500g")';
COMMENT ON COLUMN delivery_cycle_items.description IS 'Item description';
COMMENT ON COLUMN delivery_cycle_items.image_url IS 'Path in Supabase Storage (e.g. box-contents/march-2026/protein.jpg)';
COMMENT ON COLUMN delivery_cycle_items.category IS 'Item category: protein, supplement, accessory, clothing, other';
COMMENT ON COLUMN delivery_cycle_items.sort_order IS 'Display order within the cycle';

CREATE INDEX idx_cycle_items_cycle ON delivery_cycle_items(delivery_cycle_id, sort_order);

CREATE TRIGGER trigger_delivery_cycle_items_updated_at
  BEFORE UPDATE ON delivery_cycle_items FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE delivery_cycle_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "cycle_items_anon_read" ON delivery_cycle_items
  FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM delivery_cycles dc
      WHERE dc.id = delivery_cycle_items.delivery_cycle_id
      AND dc.is_revealed = true
    )
  );
CREATE POLICY "cycle_items_auth_read" ON delivery_cycle_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM delivery_cycles dc
      WHERE dc.id = delivery_cycle_items.delivery_cycle_id
      AND dc.is_revealed = true
    )
  );
CREATE POLICY "cycle_items_service_role" ON delivery_cycle_items
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON delivery_cycle_items TO anon;
GRANT SELECT ON delivery_cycle_items TO authenticated;
GRANT ALL ON delivery_cycle_items TO service_role;


-- ---------- addresses ----------

CREATE TABLE addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label TEXT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT,
  CONSTRAINT addresses_first_name_not_empty CHECK (char_length(trim(first_name)) >= 1),
  CONSTRAINT addresses_last_name_not_empty CHECK (char_length(trim(last_name)) >= 1),
  city TEXT,
  postal_code TEXT,
  street_address TEXT,
  building_entrance TEXT,
  floor TEXT,
  apartment TEXT,
  delivery_notes TEXT,
  delivery_method TEXT NOT NULL DEFAULT 'address',
  speedy_office_id TEXT,
  speedy_office_name TEXT,
  speedy_office_address TEXT,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT valid_delivery_method CHECK (
    delivery_method IN ('address', 'speedy_office', 'speedy_automat')
  ),

  -- Speedy office/automat addresses need office id + name; regular addresses need city/postal/street
  CONSTRAINT valid_address_fields CHECK (
    CASE
      WHEN delivery_method IN ('speedy_office', 'speedy_automat') THEN
        speedy_office_id IS NOT NULL
        AND speedy_office_name IS NOT NULL
      ELSE
        city IS NOT NULL AND city <> ''
        AND postal_code IS NOT NULL AND postal_code ~ '^\d{4}$'
        AND street_address IS NOT NULL AND street_address <> ''
    END
  )
);

CREATE INDEX idx_addresses_user_id ON addresses(user_id);
CREATE INDEX idx_addresses_user_id_default ON addresses(user_id) WHERE is_default = true;

CREATE TRIGGER trigger_addresses_updated_at
  BEFORE UPDATE ON addresses FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE addresses ENABLE ROW LEVEL SECURITY;

CREATE POLICY addresses_select_own ON addresses
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY addresses_insert_own ON addresses
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY addresses_update_own ON addresses
  FOR UPDATE TO authenticated USING (user_id = auth.uid());
CREATE POLICY addresses_delete_own ON addresses
  FOR DELETE TO authenticated USING (user_id = auth.uid());
CREATE POLICY addresses_service_role ON addresses
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON addresses TO authenticated;
GRANT ALL ON addresses TO service_role;


-- ---------- speedy_pickup_requests ----------

CREATE TABLE speedy_pickup_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'requested', 'failed')),
  delivery_cycle_id UUID REFERENCES delivery_cycles(id) ON DELETE SET NULL,
  speedy_order_ids BIGINT[],
  pickup_date DATE NOT NULL,
  visit_end_time TEXT NOT NULL CHECK (visit_end_time ~ '^([01]?\d|2[0-3]):[0-5]\d$'),
  contact_name TEXT,
  phone_number TEXT,
  pickup_period_from TIMESTAMPTZ,
  pickup_period_to TIMESTAMPTZ,
  shipment_count INTEGER NOT NULL DEFAULT 0,
  visit_fee_eur NUMERIC(6,2),
  error_message TEXT,
  requested_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE speedy_pickup_requests IS 'Courier pickup requests sent to Speedy (POST /pickup)';

CREATE TRIGGER trigger_speedy_pickup_requests_updated_at
  BEFORE UPDATE ON speedy_pickup_requests FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE speedy_pickup_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY speedy_pickup_requests_service ON speedy_pickup_requests
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- orders ----------

CREATE TABLE orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number TEXT UNIQUE NOT NULL DEFAULT generate_order_id(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  customer_email TEXT NOT NULL,
  customer_first_name TEXT NOT NULL,
  customer_last_name TEXT NOT NULL,
  customer_phone TEXT,
  CONSTRAINT orders_first_name_not_empty CHECK (char_length(trim(customer_first_name)) >= 1),
  CONSTRAINT orders_last_name_not_empty CHECK (char_length(trim(customer_last_name)) >= 1),
  shipping_address JSONB NOT NULL,
  address_id UUID REFERENCES addresses(id) ON DELETE SET NULL,
  delivery_method TEXT NOT NULL DEFAULT 'address',
  box_type TEXT NOT NULL,
  wants_personalization BOOLEAN NOT NULL DEFAULT false,
  sports TEXT[],
  sport_other TEXT,
  colors TEXT[],
  flavors TEXT[],
  flavor_other TEXT,
  dietary TEXT[],
  dietary_other TEXT,
  size_upper TEXT,
  size_lower TEXT,
  additional_notes TEXT,
  promo_code TEXT,
  discount_percent NUMERIC(5,2),
  original_price_eur NUMERIC(10,2),
  final_price_eur NUMERIC(10,2),
  status order_status NOT NULL DEFAULT 'pending',
  delivery_cycle_id UUID REFERENCES delivery_cycles(id) ON DELETE SET NULL,
  order_type TEXT NOT NULL DEFAULT 'direct',
  subscription_id UUID REFERENCES subscriptions(id) ON DELETE SET NULL,
  converted_from_preorder_id UUID UNIQUE REFERENCES preorders(id) ON DELETE SET NULL,
  subscription_conversion_token UUID UNIQUE,                    -- one-time token for order-to-subscription conversion emails
  subscription_conversion_token_expires_at TIMESTAMPTZ,         -- token expiry (default 90 days)
  subscription_conversion_status TEXT DEFAULT NULL               -- NULL | pending | converted | expired
    CHECK (subscription_conversion_status IN ('pending', 'converted', 'expired')),
  converted_to_subscription_id UUID UNIQUE                      -- FK to subscription created from this order
    REFERENCES subscriptions(id) ON DELETE SET NULL,
  delivery_fee_eur NUMERIC(6,2) NOT NULL DEFAULT 0,
  delivery_fee_actual_eur NUMERIC(6,2),
  speedy_waybill_id TEXT,
  speedy_parcel_ids TEXT[],
  speedy_created_at TIMESTAMPTZ,
  speedy_status TEXT,
  speedy_status_code INTEGER,
  speedy_last_tracked_at TIMESTAMPTZ,
  speedy_sender_mode TEXT CHECK (speedy_sender_mode IN ('pickup', 'dropoff')),
  speedy_pickup_request_id UUID REFERENCES speedy_pickup_requests(id) ON DELETE SET NULL,
  speedy_pickup_requested_at TIMESTAMPTZ,
  speedy_shipment_started_at TIMESTAMPTZ,                      -- set while a waybill is being created (older than 15 min = abandoned)
  personalization_token UUID UNIQUE,                           -- one-time token for post-checkout personalization (thank-you page; guest-safe)
  personalization_token_expires_at TIMESTAMPTZ,                -- token expiry (short-lived)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT valid_order_type CHECK (
    order_type IN (
      'subscription', 'onetime-mystery', 'onetime-revealed', 'direct',
      'immediate-self-pick', 'immediate-staff-pick'
    )
  ),

  CONSTRAINT valid_delivery_method CHECK (
    delivery_method IN ('address', 'speedy_office', 'speedy_automat')
  ),

  -- Automat uses the same shape as office (speedy_office_id, speedy_office_name, phone)
  CONSTRAINT valid_shipping_address CHECK (
    CASE
      WHEN delivery_method IN ('speedy_office', 'speedy_automat') THEN
        shipping_address ? 'first_name'
        AND shipping_address ? 'last_name'
        AND shipping_address ? 'phone'
        AND (shipping_address->>'phone') IS NOT NULL
        AND length(shipping_address->>'phone') > 0
        AND shipping_address ? 'speedy_office_id'
        AND shipping_address ? 'speedy_office_name'
      ELSE
        shipping_address ? 'city'
        AND shipping_address ? 'postal_code'
        AND shipping_address ? 'street_address'
        AND shipping_address ? 'first_name'
        AND shipping_address ? 'last_name'
        AND (shipping_address->>'postal_code') ~ '^\d{4}$'
    END
  )
);

COMMENT ON TABLE orders IS 'Customer orders for FitFlow subscription boxes';
COMMENT ON COLUMN orders.shipping_address IS 'Frozen address snapshot at order time - immutable source of truth';
COMMENT ON COLUMN orders.address_id IS 'Optional back-reference to saved address - SET NULL on delete';
COMMENT ON COLUMN orders.delivery_method IS 'Delivery method: address (to door), speedy_office (Speedy office pickup) or speedy_automat (Speedy locker pickup)';
COMMENT ON COLUMN orders.customer_email IS 'Customer email frozen at order time - used for guest tracking';
COMMENT ON COLUMN orders.delivery_cycle_id IS 'FK to delivery cycle - set for subscription-generated, mystery, and revealed orders';
COMMENT ON COLUMN orders.order_type IS 'Order origin: subscription (auto-generated), onetime-mystery (ships with cycle batch), onetime-revealed (ships ASAP, past cycle contents), direct (legacy/standard), immediate-self-pick (special box, customer chose the items; ships on its own, no cycle), immediate-staff-pick (special box, staff choose the items later; ships on its own, no cycle). Columns edition_id, ship_by_date, deliver_by_date, edition_slots and edition_product_ids are added further down (they reference editions).';
COMMENT ON COLUMN orders.subscription_id IS 'FK to parent subscription - set for auto-generated subscription cycle orders';
COMMENT ON COLUMN orders.converted_from_preorder_id IS 'Links to the preorder this order was converted from (if any)';
COMMENT ON COLUMN orders.subscription_conversion_token IS 'One-time UUID token for order-to-subscription conversion emails. Cleared after conversion.';
COMMENT ON COLUMN orders.subscription_conversion_token_expires_at IS 'Token expiry (default 90 days from generation).';
COMMENT ON COLUMN orders.subscription_conversion_status IS 'NULL = not targeted, pending = email sent, converted = subscription created, expired = token expired.';
COMMENT ON COLUMN orders.converted_to_subscription_id IS 'FK to the subscription created from this order. UNIQUE enforces one-to-one.';
COMMENT ON COLUMN orders.delivery_fee_eur IS 'Fixed delivery fee charged to customer (EUR)';
COMMENT ON COLUMN orders.delivery_fee_actual_eur IS 'Actual courier cost from Speedy API (filled at waybill creation)';
COMMENT ON COLUMN orders.speedy_sender_mode IS 'How the parcel reaches Speedy: pickup (courier collects from sender address) or dropoff (sender drops at office)';
COMMENT ON COLUMN orders.speedy_pickup_request_id IS 'Pickup request that includes this waybill; once set the waybill can no longer be cancelled via API';
COMMENT ON COLUMN orders.speedy_shipment_started_at IS 'Set while a Speedy waybill is being created for the order; cleared when it is saved or the attempt fails. Older than 15 minutes counts as abandoned.';

COMMENT ON COLUMN orders.personalization_token IS 'One-time token authorizing post-checkout personalization from the thank-you page (guest-safe). Cleared after use.';
COMMENT ON COLUMN orders.personalization_token_expires_at IS 'Token expiry (short-lived; set at order creation).';
CREATE INDEX idx_orders_user_id ON orders(user_id);
CREATE INDEX idx_orders_order_number ON orders(order_number);
CREATE INDEX idx_orders_customer_email ON orders(customer_email);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX idx_orders_converted_from ON orders(converted_from_preorder_id) WHERE converted_from_preorder_id IS NOT NULL;
CREATE INDEX idx_orders_delivery_cycle ON orders(delivery_cycle_id) WHERE delivery_cycle_id IS NOT NULL;
CREATE INDEX idx_orders_order_type ON orders(order_type);
CREATE INDEX idx_orders_delivery_method ON orders(delivery_method);
CREATE INDEX idx_orders_subscription ON orders(subscription_id) WHERE subscription_id IS NOT NULL;
CREATE INDEX idx_orders_sub_conversion_token ON orders(subscription_conversion_token) WHERE subscription_conversion_token IS NOT NULL;
CREATE INDEX idx_orders_speedy_pickup_request ON orders(speedy_pickup_request_id) WHERE speedy_pickup_request_id IS NOT NULL;
CREATE INDEX idx_orders_personalization_token ON orders(personalization_token) WHERE personalization_token IS NOT NULL;

CREATE TRIGGER trigger_orders_updated_at
  BEFORE UPDATE ON orders FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY orders_select_own ON orders
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY orders_service_role ON orders
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON orders TO authenticated;
GRANT ALL ON orders TO service_role;


-- ---------- delivery_pricing ----------

CREATE TABLE delivery_pricing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_method TEXT NOT NULL UNIQUE CHECK (delivery_method IN ('address', 'speedy_office', 'speedy_automat')),
  price_eur NUMERIC(6,2) NOT NULL,
  label_bg TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE delivery_pricing IS 'Configurable fixed delivery pricing per method';

ALTER TABLE delivery_pricing ENABLE ROW LEVEL SECURITY;

CREATE POLICY delivery_pricing_read ON delivery_pricing
  FOR SELECT USING (true);

CREATE POLICY delivery_pricing_service_write ON delivery_pricing
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- order_status_history ----------

CREATE TABLE order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status order_status,
  to_status order_status NOT NULL,
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_order_status_history_order_id ON order_status_history(order_id);

ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY history_select_own ON order_status_history
  FOR SELECT TO authenticated
  USING (order_id IN (SELECT id FROM orders WHERE user_id = auth.uid()));
CREATE POLICY history_service_role ON order_status_history
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON order_status_history TO authenticated;
GRANT ALL ON order_status_history TO service_role;

-- NOTE: Auto-insert trigger for status changes was removed in migration
-- 20260224120006_remove_auto_status_trigger.sql - status history is now
-- managed explicitly by the application DAL to support changed_by and notes.


-- ---------- order_changes ----------

CREATE TABLE order_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  change_type TEXT NOT NULL CHECK (change_type IN (
    'cancellation', 'delivery', 'dietary_sizes', 'personalization', 'notes', 'contact'
  )),
  lines JSONB NOT NULL DEFAULT '[]'::jsonb,                     -- [{ label, old, new }] as shown to customer and staff
  old_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  author_type TEXT NOT NULL CHECK (author_type IN ('guest', 'customer', 'staff')),
  author_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,                                     -- copied at the time of the change
  author_email TEXT NOT NULL,
  applied_to_subscription_id UUID REFERENCES subscriptions(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT order_changes_guest_has_no_account CHECK (author_type <> 'guest' OR author_user_id IS NULL)
);

COMMENT ON TABLE order_changes IS 'Changes made to orders after checkout (customer, guest or staff), reviewed by staff';

CREATE INDEX idx_order_changes_order_id ON order_changes(order_id);
CREATE INDEX idx_order_changes_unreviewed ON order_changes(created_at) WHERE reviewed_at IS NULL;

ALTER TABLE order_changes ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_changes_service_role ON order_changes
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT ALL ON order_changes TO service_role;


-- ---------- order_guest_codes / order_guest_sessions ----------

CREATE TABLE order_guest_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  code TEXT NOT NULL CHECK (code ~ '^\d{6}$'),
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE order_guest_codes IS 'One-time codes emailed to a guest order''s address before the guest may change or cancel it';

CREATE INDEX idx_order_guest_codes_order ON order_guest_codes(order_id, created_at DESC);

ALTER TABLE order_guest_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_guest_codes_service_role ON order_guest_codes
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT ALL ON order_guest_codes TO service_role;

CREATE TABLE order_guest_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,                               -- SHA-256 of the cookie value
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE order_guest_sessions IS 'Short unlocks granted to a guest browser after a correct order code';

CREATE INDEX idx_order_guest_sessions_order ON order_guest_sessions(order_id);

ALTER TABLE order_guest_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_guest_sessions_service_role ON order_guest_sessions
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT ALL ON order_guest_sessions TO service_role;


-- ---------- subscriptions ----------

CREATE TABLE subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_number TEXT UNIQUE NOT NULL DEFAULT generate_subscription_id(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  box_type TEXT NOT NULL,
  status subscription_status NOT NULL DEFAULT 'active',
  frequency TEXT NOT NULL DEFAULT 'monthly',

  -- Personalization preferences (stored independently - updates affect future orders only)
  wants_personalization BOOLEAN NOT NULL DEFAULT false,
  sports TEXT[],
  sport_other TEXT,
  colors TEXT[],
  flavors TEXT[],
  flavor_other TEXT,
  dietary TEXT[],
  dietary_other TEXT,
  size_upper TEXT,
  size_lower TEXT,
  additional_notes TEXT,

  -- Pricing
  promo_code TEXT,
  discount_percent NUMERIC(5,2),
  base_price_eur NUMERIC(10,2) NOT NULL,
  current_price_eur NUMERIC(10,2) NOT NULL,

  -- Promo cycle tracking
  promo_max_cycles INTEGER DEFAULT 1,
  promo_cycles_used INTEGER NOT NULL DEFAULT 0,

  -- Address
  default_address_id UUID REFERENCES addresses(id) ON DELETE SET NULL,

  -- Cycle tracking
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  first_cycle_id UUID REFERENCES delivery_cycles(id) ON DELETE SET NULL,
  last_delivered_cycle_id UUID REFERENCES delivery_cycles(id) ON DELETE SET NULL,

  -- Lifecycle timestamps
  paused_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,

  -- Timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Constraints
  CONSTRAINT valid_frequency CHECK (frequency IN ('monthly', 'seasonal')),
  CONSTRAINT valid_sub_box_type CHECK (box_type IN ('monthly-standard', 'monthly-premium')),
  CONSTRAINT subscriptions_promo_max_cycles_positive CHECK (promo_max_cycles IS NULL OR promo_max_cycles >= 1),
  CONSTRAINT subscriptions_promo_cycles_used_non_negative CHECK (promo_cycles_used >= 0)
);

COMMENT ON TABLE subscriptions IS 'Active and historical subscriptions - one row per subscriber per box type';
COMMENT ON COLUMN subscriptions.user_id IS 'FK to auth.users - subscriptions require authentication';
COMMENT ON COLUMN subscriptions.box_type IS 'monthly-standard or monthly-premium';
COMMENT ON COLUMN subscriptions.status IS 'Lifecycle state: active, paused, cancelled, expired';
COMMENT ON COLUMN subscriptions.frequency IS 'Delivery frequency: monthly (every cycle) or seasonal (every 3rd cycle)';
COMMENT ON COLUMN subscriptions.wants_personalization IS 'Whether subscriber opted for personalized boxes';
COMMENT ON COLUMN subscriptions.base_price_eur IS 'Original price per cycle in EUR';
COMMENT ON COLUMN subscriptions.current_price_eur IS 'Current price per cycle in EUR (after any discounts)';
COMMENT ON COLUMN subscriptions.promo_max_cycles IS 'Max delivery cycles this promo applies to (copied from promo_codes.default_max_cycles at creation, NULL = unlimited)';
COMMENT ON COLUMN subscriptions.promo_cycles_used IS 'Number of delivery cycles the promo has been applied to so far';
COMMENT ON COLUMN subscriptions.default_address_id IS 'Default shipping address for auto-generated orders';
COMMENT ON COLUMN subscriptions.first_cycle_id IS 'The first delivery cycle this subscription participates in';
COMMENT ON COLUMN subscriptions.last_delivered_cycle_id IS 'Most recent cycle with an order generated for this subscription';
COMMENT ON COLUMN subscriptions.paused_at IS 'Timestamp when subscription was paused';
COMMENT ON COLUMN subscriptions.cancelled_at IS 'Timestamp when subscription was cancelled';
COMMENT ON COLUMN subscriptions.cancellation_reason IS 'Optional reason for cancellation';

CREATE INDEX idx_subscriptions_user ON subscriptions(user_id);
CREATE INDEX idx_subscriptions_status ON subscriptions(status);
CREATE INDEX idx_subscriptions_active ON subscriptions(status) WHERE status = 'active';
CREATE INDEX idx_subscriptions_first_cycle ON subscriptions(first_cycle_id) WHERE first_cycle_id IS NOT NULL;
CREATE INDEX idx_subscriptions_subscription_number ON subscriptions(subscription_number);

CREATE TRIGGER trigger_subscriptions_updated_at
  BEFORE UPDATE ON subscriptions FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "subscriptions_select_own" ON subscriptions
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "subscriptions_update_own" ON subscriptions
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (
    user_id = auth.uid()
    AND status = (SELECT status FROM subscriptions WHERE id = subscriptions.id)
  );

CREATE POLICY "staff_read_subscriptions" ON subscriptions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
      AND up.staff_role IN ('super_admin', 'admin', 'manager', 'support', 'warehouse')
    )
  );

CREATE POLICY "subscriptions_service_role" ON subscriptions
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT, UPDATE ON subscriptions TO authenticated;
GRANT ALL ON subscriptions TO service_role;


-- ---------- subscription_history ----------

CREATE TABLE subscription_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  details JSONB,
  performed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE subscription_history IS 'Audit trail for subscription lifecycle events';
COMMENT ON COLUMN subscription_history.subscription_id IS 'FK to parent subscription - cascade deletes history when subscription is removed';
COMMENT ON COLUMN subscription_history.action IS 'Event type: created, paused, resumed, cancelled, expired, preferences_updated, address_changed, frequency_changed, order_generated';
COMMENT ON COLUMN subscription_history.details IS 'JSONB payload with before/after snapshots or contextual data';
COMMENT ON COLUMN subscription_history.performed_by IS 'FK to auth.users - the user or admin who triggered the action';

CREATE INDEX idx_sub_history_sub ON subscription_history(subscription_id, created_at DESC);

ALTER TABLE subscription_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "sub_history_select_own" ON subscription_history
  FOR SELECT TO authenticated
  USING (
    subscription_id IN (
      SELECT id FROM subscriptions WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "sub_history_staff_read" ON subscription_history
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
      AND up.staff_role IN ('super_admin', 'admin', 'manager', 'support', 'warehouse')
    )
  );

CREATE POLICY "sub_history_service_role" ON subscription_history
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON subscription_history TO authenticated;
GRANT ALL ON subscription_history TO service_role;


-- ---------- email_campaigns ----------

CREATE TABLE email_campaigns (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  subject         TEXT NOT NULL,
  template_id     INTEGER,
  html_content    TEXT,
  campaign_type   email_campaign_type NOT NULL,
  status          email_campaign_status NOT NULL DEFAULT 'draft',
  target_list_type target_list_type NOT NULL,
  target_filter   JSONB DEFAULT '{}'::jsonb,
  params          JSONB DEFAULT '{}'::jsonb,
  scheduled_at    TIMESTAMPTZ,
  started_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  total_recipients INTEGER NOT NULL DEFAULT 0,
  sent_count      INTEGER NOT NULL DEFAULT 0,
  failed_count    INTEGER NOT NULL DEFAULT 0,
  brevo_campaign_id TEXT,
  created_by      UUID NOT NULL REFERENCES auth.users(id),
  updated_by      UUID REFERENCES auth.users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT email_campaigns_content_check CHECK (
    (template_id IS NOT NULL AND html_content IS NULL) OR
    (template_id IS NULL AND html_content IS NOT NULL) OR
    (template_id IS NULL AND html_content IS NULL)
  )
);

COMMENT ON TABLE email_campaigns IS 'Email campaign definitions with targeting, scheduling, and progress tracking';
COMMENT ON COLUMN email_campaigns.template_id IS 'Brevo template ID - used for Brevo-managed campaign emails';
COMMENT ON COLUMN email_campaigns.html_content IS 'Inline HTML content - used for code-managed campaign emails';
COMMENT ON COLUMN email_campaigns.target_filter IS 'JSONB filter criteria applied to the target audience (e.g. conversion_status, box_type)';
COMMENT ON COLUMN email_campaigns.params IS 'Global template variables passed to every recipient';
COMMENT ON COLUMN email_campaigns.brevo_campaign_id IS 'Brevo platform campaign ID when using their Campaign API for sending';

CREATE INDEX idx_email_campaigns_status ON email_campaigns(status);
CREATE INDEX idx_email_campaigns_type ON email_campaigns(campaign_type);
CREATE INDEX idx_email_campaigns_scheduled ON email_campaigns(scheduled_at)
  WHERE status = 'scheduled' AND scheduled_at IS NOT NULL;
CREATE INDEX idx_email_campaigns_created_by ON email_campaigns(created_by);

CREATE TRIGGER update_email_campaigns_updated_at
  BEFORE UPDATE ON email_campaigns
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE email_campaigns ENABLE ROW LEVEL SECURITY;

CREATE POLICY "email_campaigns_staff_read" ON email_campaigns
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
    )
  );

CREATE POLICY "email_campaigns_staff_insert" ON email_campaigns
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
      AND up.staff_role IN ('super_admin', 'admin', 'marketing')
    )
  );

CREATE POLICY "email_campaigns_staff_update" ON email_campaigns
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
      AND up.staff_role IN ('super_admin', 'admin', 'marketing')
    )
  );

CREATE POLICY "email_campaigns_service_role" ON email_campaigns
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT SELECT ON email_campaigns TO authenticated;
GRANT ALL ON email_campaigns TO service_role;


-- ---------- email_campaign_recipients ----------

CREATE TABLE email_campaign_recipients (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id     UUID NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
  email           TEXT NOT NULL,
  first_name      TEXT,
  last_name       TEXT,
  preorder_id     UUID REFERENCES preorders(id) ON DELETE SET NULL,
  order_id        UUID REFERENCES orders(id) ON DELETE CASCADE,
  variant_id      UUID REFERENCES email_ab_variants(id) ON DELETE SET NULL,
  params          JSONB DEFAULT '{}'::jsonb,
  status          email_recipient_status NOT NULL DEFAULT 'pending',
  brevo_message_id TEXT,
  sent_at         TIMESTAMPTZ,
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT email_campaign_recipients_unique_email UNIQUE (campaign_id, email)
);

COMMENT ON TABLE email_campaign_recipients IS 'Individual recipients for each campaign with per-recipient params and delivery status';
COMMENT ON COLUMN email_campaign_recipients.params IS 'Per-recipient template variables (e.g. conversion URL with token)';
COMMENT ON COLUMN email_campaign_recipients.brevo_message_id IS 'Brevo message ID - used to correlate webhook events';

CREATE INDEX idx_ecr_campaign_pending ON email_campaign_recipients(campaign_id)
  WHERE status = 'pending';
CREATE INDEX idx_ecr_campaign_status ON email_campaign_recipients(campaign_id, status);
CREATE INDEX idx_ecr_brevo_message ON email_campaign_recipients(brevo_message_id)
  WHERE brevo_message_id IS NOT NULL;

CREATE TRIGGER update_email_campaign_recipients_updated_at
  BEFORE UPDATE ON email_campaign_recipients
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE email_campaign_recipients ENABLE ROW LEVEL SECURITY;

CREATE POLICY "ecr_staff_read" ON email_campaign_recipients
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
    )
  );

CREATE POLICY "ecr_service_role" ON email_campaign_recipients
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT SELECT ON email_campaign_recipients TO authenticated;
GRANT ALL ON email_campaign_recipients TO service_role;


-- ---------- email_campaign_history ----------

CREATE TABLE email_campaign_history (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id     UUID NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
  action          TEXT NOT NULL,
  changed_by      UUID NOT NULL REFERENCES auth.users(id),
  notes           TEXT,
  metadata        JSONB DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE email_campaign_history IS 'Audit trail for email campaign lifecycle - every state change is logged with the staff member who performed it';
COMMENT ON COLUMN email_campaign_history.action IS 'Campaign action: created, updated, scheduled, started, paused, resumed, cancelled, completed, failed';
COMMENT ON COLUMN email_campaign_history.changed_by IS 'Staff member UUID who performed this action';
COMMENT ON COLUMN email_campaign_history.metadata IS 'Action-specific metadata (e.g. {recipientCount, filter, previousStatus, errorDetail})';

CREATE INDEX idx_ech_campaign ON email_campaign_history(campaign_id, created_at DESC);

ALTER TABLE email_campaign_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "ech_staff_read" ON email_campaign_history
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
    )
  );

CREATE POLICY "ech_service_role" ON email_campaign_history
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT SELECT ON email_campaign_history TO authenticated;
GRANT ALL ON email_campaign_history TO service_role;


-- ---------- email_send_log ----------

CREATE TABLE email_send_log (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email_type          TEXT NOT NULL CHECK (email_type IN ('transactional', 'campaign')),
  email_category      TEXT NOT NULL,
  recipient_email     TEXT NOT NULL,
  recipient_name      TEXT,
  subject             TEXT,
  template_id         INTEGER,
  brevo_message_id    TEXT,
  campaign_id         UUID REFERENCES email_campaigns(id) ON DELETE SET NULL,
  status              email_log_status NOT NULL DEFAULT 'sent',
  params              JSONB,
  error               TEXT,
  related_entity_type TEXT,
  related_entity_id   UUID,
  delivered_at        TIMESTAMPTZ,
  opened_at           TIMESTAMPTZ,
  clicked_at          TIMESTAMPTZ,
  unsubscribed_at     TIMESTAMPTZ,
  webhook_events      JSONB DEFAULT '[]'::jsonb,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE email_send_log IS 'Unified audit log for all email sends (transactional + campaign) - used by admin email dashboard';
COMMENT ON COLUMN email_send_log.email_category IS 'Descriptive category: order-confirmation, sub-created, sub-paused, preorder-conversion, cron-success, etc.';
COMMENT ON COLUMN email_send_log.related_entity_type IS 'Type of the related business entity (order, subscription, preorder)';
COMMENT ON COLUMN email_send_log.related_entity_id IS 'UUID of the related business entity';

CREATE INDEX idx_esl_recipient ON email_send_log(recipient_email, created_at DESC);
CREATE INDEX idx_esl_category ON email_send_log(email_category, created_at DESC);
CREATE INDEX idx_esl_campaign ON email_send_log(campaign_id)
  WHERE campaign_id IS NOT NULL;
CREATE INDEX idx_esl_brevo_message ON email_send_log(brevo_message_id)
  WHERE brevo_message_id IS NOT NULL;
CREATE INDEX idx_esl_related ON email_send_log(related_entity_type, related_entity_id)
  WHERE related_entity_type IS NOT NULL;
CREATE INDEX idx_esl_created ON email_send_log(created_at DESC);

ALTER TABLE email_send_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "esl_staff_read" ON email_send_log
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
    )
  );

CREATE POLICY "esl_service_role" ON email_send_log
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT SELECT ON email_send_log TO authenticated;
GRANT ALL ON email_send_log TO service_role;


-- ---------- email_monthly_usage ----------

CREATE TABLE email_monthly_usage (
  month               DATE PRIMARY KEY,
  transactional_sent  INTEGER NOT NULL DEFAULT 0,
  campaign_sent       INTEGER NOT NULL DEFAULT 0,
  total_sent          INTEGER GENERATED ALWAYS AS (transactional_sent + campaign_sent) STORED,
  monthly_limit       INTEGER NOT NULL DEFAULT 5000,
  alert_sent_80       BOOLEAN NOT NULL DEFAULT false,
  alert_sent_95       BOOLEAN NOT NULL DEFAULT false
);

COMMENT ON TABLE email_monthly_usage IS 'Monthly email send volume tracking against Brevo plan limits';
COMMENT ON COLUMN email_monthly_usage.month IS 'First day of the month this row tracks (e.g. 2026-03-01)';
COMMENT ON COLUMN email_monthly_usage.monthly_limit IS 'Email send limit from Brevo plan - Starter: 5000, adjustable on upgrade';

ALTER TABLE email_monthly_usage ENABLE ROW LEVEL SECURITY;

CREATE POLICY "emu_staff_read" ON email_monthly_usage
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_profiles up
      WHERE up.id = auth.uid()
      AND up.user_type = 'staff'
    )
  );

CREATE POLICY "emu_service_role" ON email_monthly_usage
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT SELECT ON email_monthly_usage TO authenticated;
GRANT ALL ON email_monthly_usage TO service_role;


-- ---------- email_ab_variants ----------

CREATE TABLE email_ab_variants (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id          UUID NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
  variant_label        TEXT NOT NULL DEFAULT 'A',
  subject              TEXT,
  template_id          INTEGER,
  params               JSONB DEFAULT '{}'::jsonb,
  recipient_percentage INTEGER NOT NULL DEFAULT 50,
  sent_count           INTEGER NOT NULL DEFAULT 0,
  delivered_count      INTEGER NOT NULL DEFAULT 0,
  opened_count         INTEGER NOT NULL DEFAULT 0,
  clicked_count        INTEGER NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE email_ab_variants IS 'A/B test variants for email campaigns - each variant can override subject, template, or params';

ALTER TABLE email_ab_variants ENABLE ROW LEVEL SECURITY;

CREATE POLICY "eav_service_role" ON email_ab_variants
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT SELECT ON email_ab_variants TO authenticated;
GRANT ALL ON email_ab_variants TO service_role;


-- ---------- email_unsubscribes ----------

CREATE TABLE email_unsubscribes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email            TEXT NOT NULL UNIQUE,
  source           TEXT NOT NULL DEFAULT 'brevo',
  campaign_id      UUID REFERENCES email_campaigns(id) ON DELETE SET NULL,
  reason           TEXT,
  unsubscribed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE email_unsubscribes IS 'Global unsubscribe list - recipients who opted out of marketing emails';

CREATE INDEX idx_email_unsubscribes_email ON email_unsubscribes(email);

ALTER TABLE email_unsubscribes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "eu_service_role" ON email_unsubscribes
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT SELECT ON email_unsubscribes TO authenticated;
GRANT ALL ON email_unsubscribes TO service_role;


-- ---------- inventory_categories ----------

CREATE TABLE inventory_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) >= 1),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_sized BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE inventory_categories IS 'Stock categories for immediate boxes';
COMMENT ON COLUMN inventory_categories.is_sized IS 'Garment-like category: products need garment_part, variants need size';

CREATE TRIGGER trigger_inventory_categories_updated_at
  BEFORE UPDATE ON inventory_categories FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE inventory_categories ENABLE ROW LEVEL SECURITY;

CREATE POLICY inventory_categories_service ON inventory_categories
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- inventory_category_properties ----------

CREATE TABLE inventory_category_properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES inventory_categories(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (char_length(btrim(label)) >= 1),
  applies_to TEXT NOT NULL CHECK (applies_to IN ('product', 'variant')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE inventory_category_properties IS 'Staff-defined, display-only properties per category; values live in properties JSONB on products/variants keyed by property id';

CREATE INDEX idx_inventory_category_properties_category ON inventory_category_properties(category_id);

ALTER TABLE inventory_category_properties ENABLE ROW LEVEL SECURITY;

CREATE POLICY inventory_category_properties_service ON inventory_category_properties
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- inventory_products ----------

CREATE TABLE inventory_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES inventory_categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) >= 1),
  description TEXT,
  image_url TEXT,
  is_vegan BOOLEAN NOT NULL DEFAULT false,
  garment_part TEXT CHECK (garment_part IN ('top', 'bottom')),
  properties JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(properties) = 'object'),
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE inventory_products IS 'Stock products; each has one or more variants holding the quantity';

CREATE INDEX idx_inventory_products_category ON inventory_products(category_id);

CREATE TRIGGER trigger_inventory_products_updated_at
  BEFORE UPDATE ON inventory_products FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE inventory_products ENABLE ROW LEVEL SECURITY;

CREATE POLICY inventory_products_service ON inventory_products
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- inventory_variants ----------

CREATE TABLE inventory_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES inventory_products(id) ON DELETE RESTRICT,
  label TEXT NOT NULL DEFAULT '',
  colour_hex TEXT CHECK (colour_hex ~ '^#[0-9A-Fa-f]{6}$'),
  size TEXT,
  image_url TEXT,
  properties JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(properties) = 'object'),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE inventory_variants IS 'Stock variants (flavour / colour / size). quantity changes only via record_inventory_movement()';
COMMENT ON COLUMN inventory_variants.label IS 'Flavour or colour name; may be empty for single-variant products';
COMMENT ON COLUMN inventory_variants.size IS 'Value from the options set sizes; only for products in sized categories';

CREATE INDEX idx_inventory_variants_product ON inventory_variants(product_id);

CREATE TRIGGER trigger_inventory_variants_updated_at
  BEFORE UPDATE ON inventory_variants FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Quantity guard: quantity may only change inside record_inventory_movement()
CREATE OR REPLACE FUNCTION guard_inventory_variant_quantity()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(current_setting('fitflow.inventory_movement', true), 'off') = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.quantity <> 0 THEN
      RAISE EXCEPTION 'inventory_variants.quantity can only be changed through record_inventory_movement';
    END IF;
  ELSIF NEW.quantity IS DISTINCT FROM OLD.quantity THEN
    RAISE EXCEPTION 'inventory_variants.quantity can only be changed through record_inventory_movement';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_inventory_variants_quantity_guard
  BEFORE INSERT OR UPDATE ON inventory_variants FOR EACH ROW
  EXECUTE FUNCTION guard_inventory_variant_quantity();

ALTER TABLE inventory_variants ENABLE ROW LEVEL SECURITY;

CREATE POLICY inventory_variants_service ON inventory_variants
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- inventory_movements (append-only ledger) ----------

CREATE TABLE inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq BIGINT GENERATED ALWAYS AS IDENTITY,
  variant_id UUID NOT NULL REFERENCES inventory_variants(id) ON DELETE RESTRICT,
  delta INTEGER NOT NULL CHECK (delta <> 0),
  quantity_after INTEGER NOT NULL CHECK (quantity_after >= 0),
  reason TEXT NOT NULL CHECK (reason IN ('restock', 'correction', 'write_off', 'order', 'assignment', 'cancellation')),
  note TEXT,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE inventory_movements IS 'Append-only stock ledger: who changed which variant quantity, why, and for which order';
COMMENT ON COLUMN inventory_movements.seq IS 'Monotonic write order (assigned while the inventory lock is held); use it, not created_at, to order history';

CREATE INDEX idx_inventory_movements_variant ON inventory_movements(variant_id, created_at DESC);
CREATE INDEX idx_inventory_movements_variant_seq ON inventory_movements(variant_id, seq DESC);
CREATE INDEX idx_inventory_movements_order ON inventory_movements(order_id);

-- Rejects every UPDATE/DELETE except the ON DELETE SET NULL cascades
-- (an UPDATE that only sets order_id and/or created_by to NULL).
CREATE OR REPLACE FUNCTION prevent_inventory_movement_changes()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.order_id IS NULL OR NEW.order_id IS NOT DISTINCT FROM OLD.order_id)
     AND (NEW.created_by IS NULL OR NEW.created_by IS NOT DISTINCT FROM OLD.created_by)
     AND (NEW.id, NEW.seq, NEW.variant_id, NEW.delta, NEW.quantity_after, NEW.reason, NEW.note, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.seq, OLD.variant_id, OLD.delta, OLD.quantity_after, OLD.reason, OLD.note, OLD.created_at)
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'inventory_movements is append-only';
END;
$$;

CREATE TRIGGER trigger_inventory_movements_append_only
  BEFORE UPDATE OR DELETE ON inventory_movements FOR EACH ROW
  EXECUTE FUNCTION prevent_inventory_movement_changes();

ALTER TABLE inventory_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY inventory_movements_service ON inventory_movements
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- editions ("Специални кутии") ----------

CREATE TABLE editions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) >= 1),
  intro TEXT,
  is_active BOOLEAN NOT NULL DEFAULT false,
  archived_at TIMESTAMPTZ,
  modes TEXT[] NOT NULL CHECK (cardinality(modes) >= 1 AND modes <@ ARRAY['self_pick', 'staff_pick']),
  tiers TEXT[] NOT NULL CHECK (cardinality(tiers) >= 1 AND tiers <@ ARRAY['standard', 'premium']),
  delivery_working_days INTEGER NOT NULL DEFAULT 3 CHECK (delivery_working_days BETWEEN 1 AND 15),
  preset TEXT NOT NULL DEFAULT 'default',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE editions IS 'Special boxes ("Специални кутии"): one row per box page, shipped on its own (not with a monthly cycle)';
COMMENT ON COLUMN editions.archived_at IS 'When the edition was archived; archived editions are inactive and unavailable to customers';
COMMENT ON COLUMN editions.modes IS 'Ways to order: self_pick (Избери сам) and/or staff_pick (Остави избора на нас)';
COMMENT ON COLUMN editions.tiers IS 'Box tiers offered: standard and/or premium (prices come from onetime-standard / onetime-premium)';
COMMENT ON COLUMN editions.delivery_working_days IS 'Arrival deadline in Bulgarian working days after the order date';
COMMENT ON COLUMN editions.preset IS 'Style preset name; validated in code against the preset registry, not here';

CREATE TRIGGER trigger_editions_updated_at
  BEFORE UPDATE ON editions FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

CREATE OR REPLACE FUNCTION prevent_active_archived_edition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.archived_at IS NOT NULL AND NEW.is_active THEN
    RAISE EXCEPTION 'EDITION_ARCHIVED';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_editions_prevent_active_when_archived
  BEFORE INSERT OR UPDATE OF is_active, archived_at ON editions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_active_archived_edition();

REVOKE ALL ON FUNCTION prevent_active_archived_edition() FROM PUBLIC, anon, authenticated;

ALTER TABLE editions ENABLE ROW LEVEL SECURITY;

CREATE POLICY editions_service ON editions
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- edition_slots ----------

CREATE TABLE edition_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id UUID NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('standard', 'premium')),
  category_id UUID NOT NULL REFERENCES inventory_categories(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (edition_id, tier, category_id)
);

COMMENT ON TABLE edition_slots IS 'Box structure per tier: how many items from which category, e.g. 4 x snacks';

CREATE INDEX idx_edition_slots_category ON edition_slots(category_id);

ALTER TABLE edition_slots ENABLE ROW LEVEL SECURITY;

CREATE POLICY edition_slots_service ON edition_slots
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- edition_products ----------

CREATE TABLE edition_products (
  edition_id UUID NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES inventory_products(id) ON DELETE CASCADE,
  PRIMARY KEY (edition_id, product_id)
);

COMMENT ON TABLE edition_products IS 'Optional limit list: when an edition has rows here only these products can go in the box; none = every active product in the slot categories';

CREATE INDEX idx_edition_products_product ON edition_products(product_id);

ALTER TABLE edition_products ENABLE ROW LEVEL SECURITY;

CREATE POLICY edition_products_service ON edition_products
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- edition_messages (migration 20261205130000_create_edition_messages) ----------

CREATE TABLE edition_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id UUID NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  tiers TEXT[] NOT NULL CHECK (cardinality(tiers) >= 1 AND tiers <@ ARRAY['standard', 'premium']),
  modes TEXT[] NOT NULL CHECK (cardinality(modes) >= 1 AND modes <@ ARRAY['self_pick', 'staff_pick']),
  show_on_page BOOLEAN NOT NULL DEFAULT false,
  show_in_checkout BOOLEAN NOT NULL DEFAULT false,
  show_in_email BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (show_on_page OR show_in_checkout OR show_in_email)
);

COMMENT ON TABLE edition_messages IS 'Customer notices of a special box, each for chosen tiers and ways of ordering, shown on the edition page, at checkout and/or in the confirmation email';

CREATE INDEX idx_edition_messages_edition ON edition_messages(edition_id, sort_order);

ALTER TABLE edition_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY edition_messages_service ON edition_messages
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- inventory_reservations (migration 20261201140000_create_inventory_reservations) ----------
-- Short hold on stock while a customer goes from the "Избери сам" wizard to
-- checkout. Never changes quantity and never writes movements.

CREATE TABLE inventory_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT NOT NULL CHECK (char_length(btrim(token)) >= 1),
  edition_id UUID NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('standard', 'premium')),
  size_upper TEXT,
  size_lower TEXT,
  edition_slots JSONB NOT NULL CHECK (jsonb_typeof(edition_slots) = 'array'),
  edition_product_ids UUID[],
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'consumed', 'released')),
  expires_at TIMESTAMPTZ NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE inventory_reservations IS 'Short-lived hold on stock for one box in the checkout hand-off; never changes quantity';
COMMENT ON COLUMN inventory_reservations.token IS 'Random token from the visitor''s httpOnly cookie; at most one active reservation per token';
COMMENT ON COLUMN inventory_reservations.edition_slots IS 'Snapshot of the tier''s slots when the reservation was made; the order uses this, not the current edition';
COMMENT ON COLUMN inventory_reservations.edition_product_ids IS 'Snapshot of the edition''s product limit list; NULL = every active product in the slot categories';
COMMENT ON COLUMN inventory_reservations.status IS 'active = counts against availability until expires_at; consumed = turned into an order; released = given back';

CREATE UNIQUE INDEX idx_inventory_reservations_active_token
  ON inventory_reservations(token) WHERE status = 'active';
CREATE INDEX idx_inventory_reservations_status_expires
  ON inventory_reservations(status, expires_at);
CREATE INDEX idx_inventory_reservations_edition ON inventory_reservations(edition_id);
CREATE INDEX idx_inventory_reservations_order ON inventory_reservations(order_id);

ALTER TABLE inventory_reservations ENABLE ROW LEVEL SECURITY;

CREATE POLICY inventory_reservations_service ON inventory_reservations
  FOR ALL USING (auth.role() = 'service_role');


-- ---------- inventory_reservation_items ----------

CREATE TABLE inventory_reservation_items (
  reservation_id UUID NOT NULL REFERENCES inventory_reservations(id) ON DELETE CASCADE,
  variant_id UUID NOT NULL REFERENCES inventory_variants(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (reservation_id, variant_id)
);

COMMENT ON TABLE inventory_reservation_items IS 'Variants and quantities held by a reservation';

CREATE INDEX idx_inventory_reservation_items_variant ON inventory_reservation_items(variant_id);

ALTER TABLE inventory_reservation_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY inventory_reservation_items_service ON inventory_reservation_items
  FOR ALL USING (auth.role() = 'service_role');

-- Privileges (migration 20261201141000_harden_reservations): no default table
-- grants (RLS does not cover TRUNCATE). service_role reads, and may set status /
-- expires_at; rows are written by the SECURITY DEFINER reservation functions only.
REVOKE ALL ON inventory_reservations, inventory_reservation_items
FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON inventory_reservations, inventory_reservation_items TO service_role;
GRANT UPDATE (status, expires_at) ON inventory_reservations TO service_role;


-- ---------- orders: immediate-order columns (migration 20261201150000_immediate_orders) ----------
-- Added here because they reference editions, which is created after orders.

ALTER TABLE orders
  ADD COLUMN edition_id UUID REFERENCES editions(id) ON DELETE SET NULL,
  ADD COLUMN ship_by_date DATE,
  ADD COLUMN deliver_by_date DATE,
  ADD COLUMN edition_slots JSONB,
  ADD COLUMN edition_product_ids UUID[];

COMMENT ON COLUMN orders.edition_id IS 'The special box (edition) an immediate order was placed on; SET NULL if the edition is deleted';
COMMENT ON COLUMN orders.ship_by_date IS 'Immediate orders: the last working day to hand the parcel to the courier';
COMMENT ON COLUMN orders.deliver_by_date IS 'Immediate orders: the working day by which the parcel must arrive (the promise made to the customer)';
COMMENT ON COLUMN orders.edition_slots IS 'Immediate orders: snapshot of the tier''s slots at order time [{ category_id, category_name, quantity, is_sized }]';
COMMENT ON COLUMN orders.edition_product_ids IS 'Immediate orders: snapshot of the edition''s product limit list at order time; NULL = every active product in the slot categories';

CREATE INDEX idx_orders_ship_by_date ON orders(ship_by_date) WHERE ship_by_date IS NOT NULL;


-- ---------- order_items (migration 20261201150000_immediate_orders) ----------
-- Item lines of an immediate order. Name / label / size / colour are a snapshot at
-- order time and are never updated from the product later.

CREATE TABLE order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES inventory_variants(id) ON DELETE SET NULL,
  product_id UUID REFERENCES inventory_products(id) ON DELETE SET NULL,
  category_id UUID REFERENCES inventory_categories(id) ON DELETE SET NULL,
  category_name TEXT NOT NULL,
  product_name TEXT NOT NULL,
  variant_label TEXT NOT NULL DEFAULT '',
  size TEXT,
  colour_hex TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  source TEXT NOT NULL CHECK (source IN ('customer', 'staff')),
  added_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  restocked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE order_items IS 'Item lines of an immediate order. Names, label, size and colour are a snapshot at order time. source: customer (chosen in the wizard) or staff (assigned later)';
COMMENT ON COLUMN order_items.restocked_at IS 'Set when this line''s stock was returned on cancellation; each line is restocked at most once';

CREATE INDEX idx_order_items_order ON order_items(order_id);

ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_items_service ON order_items
  FOR ALL USING (auth.role() = 'service_role');

-- Read-only for the service role (migration 20261201151000_immediate_orders_guards):
-- lines are written by the SECURITY DEFINER functions and the restock trigger.
REVOKE ALL ON order_items FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON order_items TO service_role;


-- ============================================================================
-- 4. RPC Functions
-- ============================================================================

-- Generate human-readable order ID: FF-{DDMMYY}-{RAND(6)}
CREATE OR REPLACE FUNCTION generate_order_id()
RETURNS TEXT AS $$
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
$$ LANGUAGE plpgsql;


CREATE OR REPLACE FUNCTION generate_subscription_id(ts TIMESTAMPTZ DEFAULT NOW())
RETURNS TEXT AS $$
DECLARE
  date_part TEXT;
  random_part TEXT;
  new_sub_id TEXT;
  chars TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
BEGIN
  date_part := TO_CHAR(ts, 'DDMMYY');
  random_part := '';
  FOR i IN 1..6 LOOP
    random_part := random_part || SUBSTR(chars, FLOOR(RANDOM() * LENGTH(chars) + 1)::INT, 1);
  END LOOP;
  new_sub_id := 'FF-SUB-' || date_part || '-' || random_part;
  RETURN new_sub_id;
END;
$$ LANGUAGE plpgsql;


-- Calculate all box prices with optional promo code discount
CREATE OR REPLACE FUNCTION calculate_box_prices(p_promo_code TEXT DEFAULT NULL)
RETURNS SETOF box_price_info
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_discount_percent INTEGER := 0;
  v_eur_to_bgn_rate NUMERIC := 1.9558;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  SELECT CAST(value AS NUMERIC) INTO v_eur_to_bgn_rate
  FROM site_config WHERE key = 'EUR_TO_BGN_RATE';

  IF v_eur_to_bgn_rate IS NULL THEN
    v_eur_to_bgn_rate := 1.9558;
  END IF;

  IF p_promo_code IS NOT NULL AND p_promo_code != '' THEN
    SELECT discount_percent INTO v_discount_percent
    FROM promo_codes
    WHERE UPPER(code) = UPPER(p_promo_code)
      AND is_enabled = true
      AND (starts_at IS NULL OR starts_at <= v_now)
      AND (ends_at IS NULL OR ends_at > v_now)
      AND (max_uses IS NULL OR current_uses < max_uses);

    IF v_discount_percent IS NULL THEN
      v_discount_percent := 0;
    END IF;
  END IF;

  RETURN QUERY
  SELECT
    bt.id::TEXT,
    bt.name::TEXT,
    bt.price_eur::NUMERIC,
    ROUND(bt.price_eur * v_eur_to_bgn_rate, 2)::NUMERIC,
    v_discount_percent,
    ROUND((v_discount_percent::NUMERIC / 100) * bt.price_eur, 2)::NUMERIC,
    ROUND((v_discount_percent::NUMERIC / 100) * bt.price_eur * v_eur_to_bgn_rate, 2)::NUMERIC,
    ROUND(bt.price_eur * (1 - v_discount_percent::NUMERIC / 100), 2)::NUMERIC,
    ROUND(bt.price_eur * (1 - v_discount_percent::NUMERIC / 100) * v_eur_to_bgn_rate, 2)::NUMERIC
  FROM box_types bt
  WHERE bt.is_enabled = true
  ORDER BY bt.sort_order;
END;
$$;

GRANT EXECUTE ON FUNCTION calculate_box_prices(TEXT) TO anon;
GRANT EXECUTE ON FUNCTION calculate_box_prices(TEXT) TO authenticated;
COMMENT ON FUNCTION calculate_box_prices IS 'Calculates all box prices with optional promo code discount. Returns all enabled box types with original and final prices in EUR and BGN.';


-- Rate limiting function (sliding window)
CREATE OR REPLACE FUNCTION check_rate_limit(
  p_key TEXT,
  p_max_requests INTEGER,
  p_window_seconds INTEGER
) RETURNS BOOLEAN AS $$
DECLARE
  v_count INTEGER;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  INSERT INTO rate_limits (key, count, window_start)
  VALUES (p_key, 1, v_now)
  ON CONFLICT (key) DO UPDATE SET
    count = CASE
      WHEN rate_limits.window_start + (p_window_seconds || ' seconds')::INTERVAL < v_now
      THEN 1
      ELSE rate_limits.count + 1
    END,
    window_start = CASE
      WHEN rate_limits.window_start + (p_window_seconds || ' seconds')::INTERVAL < v_now
      THEN v_now
      ELSE rate_limits.window_start
    END
  RETURNING count INTO v_count;

  RETURN v_count <= p_max_requests;
END;
$$ LANGUAGE plpgsql;


-- Atomic promo code usage increment (with optional per-user tracking)
CREATE OR REPLACE FUNCTION increment_promo_usage(
  p_code TEXT,
  p_user_id UUID DEFAULT NULL,
  p_order_id UUID DEFAULT NULL
)
RETURNS VOID AS $$
DECLARE
  v_promo_id UUID;
BEGIN
  -- Atomically increment the global counter
  UPDATE promo_codes
  SET current_uses = current_uses + 1
  WHERE UPPER(code) = UPPER(p_code)
  RETURNING id INTO v_promo_id;

  -- Record per-user usage if user_id is provided
  IF v_promo_id IS NOT NULL AND p_user_id IS NOT NULL THEN
    INSERT INTO promo_code_usages (promo_code_id, user_id, order_id)
    VALUES (v_promo_id, p_user_id, p_order_id)
    ON CONFLICT DO NOTHING;
  END IF;
END;
$$ LANGUAGE plpgsql;

-- Check how many times a user has used a specific promo code
CREATE OR REPLACE FUNCTION check_user_promo_usage(
  p_code TEXT,
  p_user_id UUID
)
RETURNS INTEGER AS $$
DECLARE
  v_count INTEGER;
BEGIN
  SELECT COUNT(*)::INTEGER INTO v_count
  FROM promo_code_usages pcu
  JOIN promo_codes pc ON pc.id = pcu.promo_code_id
  WHERE UPPER(pc.code) = UPPER(p_code)
    AND pcu.user_id = p_user_id;

  RETURN COALESCE(v_count, 0);
END;
$$ LANGUAGE plpgsql;


-- Enforce single default address per user
CREATE OR REPLACE FUNCTION enforce_single_default_address()
RETURNS TRIGGER AS $$
DECLARE
  address_count INTEGER;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT COUNT(*) INTO address_count FROM addresses WHERE user_id = NEW.user_id;
  ELSE
    SELECT COUNT(*) INTO address_count FROM addresses WHERE user_id = NEW.user_id AND id != NEW.id;
  END IF;

  IF address_count = 0 THEN
    NEW.is_default := true;
    RETURN NEW;
  END IF;

  IF NEW.is_default = true THEN
    UPDATE addresses SET is_default = false WHERE user_id = NEW.user_id AND id != NEW.id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_enforce_single_default_address
  BEFORE INSERT OR UPDATE ON addresses
  FOR EACH ROW EXECUTE FUNCTION enforce_single_default_address();


-- Promote another address to default when default is deleted
CREATE OR REPLACE FUNCTION ensure_default_on_delete()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.is_default = true THEN
    UPDATE addresses SET is_default = true
    WHERE id = (
      SELECT id FROM addresses
      WHERE user_id = OLD.user_id
      ORDER BY created_at DESC LIMIT 1
    );
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_ensure_default_on_delete
  AFTER DELETE ON addresses
  FOR EACH ROW EXECUTE FUNCTION ensure_default_on_delete();


-- Auto-create user profile on signup
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  raw_name TEXT;
  space_pos INTEGER;
BEGIN
  raw_name := trim(COALESCE(NEW.raw_user_meta_data->>'full_name', ''));
  space_pos := position(' ' IN raw_name);

  INSERT INTO public.user_profiles (id, first_name, last_name)
  VALUES (
    NEW.id,
    CASE WHEN char_length(raw_name) > 0 THEN
      CASE WHEN space_pos > 0 THEN left(raw_name, space_pos - 1) ELSE raw_name END
    ELSE '-' END,
    CASE WHEN space_pos > 0 THEN substring(raw_name FROM space_pos + 1) ELSE '-' END
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();


-- Atomic increment for email usage tracking
CREATE OR REPLACE FUNCTION increment_email_usage(
  p_type TEXT,
  p_count INTEGER DEFAULT 1
) RETURNS TABLE (
  current_total INTEGER,
  current_limit INTEGER,
  is_over_limit BOOLEAN
) LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_month DATE := date_trunc('month', CURRENT_DATE)::date;
  v_total INTEGER;
  v_limit INTEGER;
BEGIN
  INSERT INTO email_monthly_usage (month)
  VALUES (v_month)
  ON CONFLICT (month) DO NOTHING;

  IF p_type = 'transactional' THEN
    UPDATE email_monthly_usage
    SET transactional_sent = transactional_sent + p_count
    WHERE month = v_month;
  ELSIF p_type = 'campaign' THEN
    UPDATE email_monthly_usage
    SET campaign_sent = campaign_sent + p_count
    WHERE month = v_month;
  ELSE
    RAISE EXCEPTION 'Invalid email type: %. Must be transactional or campaign.', p_type;
  END IF;

  SELECT emu.total_sent, emu.monthly_limit, (emu.total_sent > emu.monthly_limit)
  INTO v_total, v_limit
  FROM email_monthly_usage emu
  WHERE emu.month = v_month;

  RETURN QUERY SELECT v_total, v_limit, (v_total > v_limit);
END;
$$;

COMMENT ON FUNCTION increment_email_usage IS 'Atomically increment email usage counter and return current state. Type must be transactional or campaign.';


-- Only way to change inventory_variants.quantity (see inventory tables above).
-- Takes the global inventory advisory lock, locks the variant row, refuses to go
-- below zero, writes the ledger row. Does not commit; the advisory lock is
-- re-entrant, so other functions holding it can call this inside their transaction.
CREATE OR REPLACE FUNCTION record_inventory_movement(
  p_variant_id UUID,
  p_delta INTEGER,
  p_reason TEXT,
  p_note TEXT,
  p_order_id UUID,
  p_actor UUID
) RETURNS inventory_movements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_quantity INTEGER;
  v_new_qty INTEGER;
  v_row inventory_movements;
BEGIN
  -- Global inventory lock (transaction-level, re-entrant): serialises staff stock
  -- changes with reservation and capacity checks that take the same lock.
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  IF p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'Inventory movement delta must be a non-zero number';
  END IF;

  SELECT quantity INTO v_quantity
  FROM inventory_variants
  WHERE id = p_variant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory variant not found: %', p_variant_id;
  END IF;

  v_new_qty := v_quantity + p_delta;

  IF v_new_qty < 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INSUFFICIENT_STOCK:' || p_variant_id;
  END IF;

  PERFORM set_config('fitflow.inventory_movement', 'on', true);
  UPDATE inventory_variants SET quantity = v_new_qty WHERE id = p_variant_id;
  PERFORM set_config('fitflow.inventory_movement', 'off', true);

  INSERT INTO inventory_movements (variant_id, delta, quantity_after, reason, note, order_id, created_by)
  VALUES (p_variant_id, p_delta, v_new_qty, p_reason, p_note, p_order_id, p_actor)
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION record_inventory_movement IS 'Only way to change inventory_variants.quantity. Raises INSUFFICIENT_STOCK:<variant id> when the result would be below zero.';

REVOKE ALL ON FUNCTION record_inventory_movement(UUID, INTEGER, TEXT, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION record_inventory_movement(UUID, INTEGER, TEXT, TEXT, UUID, UUID) TO service_role;

-- Inventory privileges (migrations 20261201120500_harden_inventory and
-- 20261201121000_inventory_privileges): application roles get only what the app
-- uses; no TRIGGER / REFERENCES / TRUNCATE, no access to the movements sequence.
REVOKE ALL ON
  inventory_categories, inventory_category_properties, inventory_products,
  inventory_variants, inventory_movements
FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON
  inventory_categories, inventory_category_properties, inventory_products,
  inventory_variants, inventory_movements
TO service_role;
GRANT INSERT, UPDATE, DELETE ON
  inventory_categories, inventory_category_properties, inventory_products
TO service_role;
-- Variants: every column except quantity; movements: read only
GRANT INSERT (id, product_id, label, colour_hex, size, image_url, properties, is_active, sort_order, created_at, updated_at),
      UPDATE (id, product_id, label, colour_hex, size, image_url, properties, is_active, sort_order, created_at, updated_at)
ON inventory_variants TO service_role;
REVOKE ALL ON SEQUENCE inventory_movements_seq_seq FROM PUBLIC, anon, authenticated, service_role;

-- Sized / non-sized rules, enforced under the category row lock so they cannot race.
-- A product's category and a variant's product are immutable.
CREATE OR REPLACE FUNCTION check_inventory_product_category()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sized BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.category_id IS DISTINCT FROM OLD.category_id THEN
    RAISE EXCEPTION 'PRODUCT_CATEGORY_IMMUTABLE';
  END IF;

  SELECT is_sized INTO v_sized
  FROM inventory_categories
  WHERE id = NEW.category_id
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN NEW; -- the foreign key reports the missing category
  END IF;

  IF v_sized AND NEW.garment_part IS NULL THEN
    RAISE EXCEPTION 'GARMENT_PART_REQUIRED';
  END IF;
  IF NOT v_sized AND NEW.garment_part IS NOT NULL THEN
    RAISE EXCEPTION 'GARMENT_PART_NOT_ALLOWED';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_inventory_products_category_check
  BEFORE INSERT OR UPDATE OF category_id, garment_part ON inventory_products FOR EACH ROW
  EXECUTE FUNCTION check_inventory_product_category();

CREATE OR REPLACE FUNCTION check_inventory_variant_size()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sized BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.product_id IS DISTINCT FROM OLD.product_id THEN
    RAISE EXCEPTION 'VARIANT_PRODUCT_IMMUTABLE';
  END IF;

  -- The product's category cannot change, so this join is stable; the share
  -- locks keep the category's is_sized from changing while the variant is written.
  SELECT c.is_sized INTO v_sized
  FROM inventory_products p
  JOIN inventory_categories c ON c.id = p.category_id
  WHERE p.id = NEW.product_id
  FOR SHARE OF p, c;

  IF NOT FOUND THEN
    RETURN NEW; -- the foreign key reports the missing product
  END IF;

  IF v_sized AND (NEW.size IS NULL OR btrim(NEW.size) = '') THEN
    RAISE EXCEPTION 'SIZE_REQUIRED';
  END IF;
  IF NOT v_sized AND NEW.size IS NOT NULL THEN
    RAISE EXCEPTION 'SIZE_NOT_ALLOWED';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_inventory_variants_size_check
  BEFORE INSERT OR UPDATE OF product_id, size ON inventory_variants FOR EACH ROW
  EXECUTE FUNCTION check_inventory_variant_size();

CREATE OR REPLACE FUNCTION check_inventory_category_sized_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.is_sized IS DISTINCT FROM OLD.is_sized
     AND EXISTS (SELECT 1 FROM inventory_products WHERE category_id = OLD.id) THEN
    RAISE EXCEPTION 'CATEGORY_HAS_PRODUCTS';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_inventory_categories_sized_check
  BEFORE UPDATE OF is_sized ON inventory_categories FOR EACH ROW
  EXECUTE FUNCTION check_inventory_category_sized_change();

-- Trigger functions are not callable by application roles
REVOKE ALL ON FUNCTION guard_inventory_variant_quantity() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION prevent_inventory_movement_changes() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION check_inventory_product_category() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION check_inventory_variant_size() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION check_inventory_category_sized_change() FROM PUBLIC, anon, authenticated, service_role;


-- Editions functions (migrations 20261201130000_create_editions and
-- 20261201131000_editions_consistency).
-- Slot-category activity is deliberately not enforced: a category can be switched
-- off in the inventory admin at any time, so the storefront treats a tier with an
-- inactive slot category as unavailable.

-- Raises when the stored structure breaks a rule; called under the edition row lock.
CREATE OR REPLACE FUNCTION check_edition_structure(p_edition_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tiers TEXT[];
  v_tier TEXT;
BEGIN
  SELECT tiers INTO v_tiers FROM editions WHERE id = p_edition_id;

  IF EXISTS (
    SELECT 1 FROM edition_slots WHERE edition_id = p_edition_id AND NOT (tier = ANY (v_tiers))
  ) THEN
    RAISE EXCEPTION 'SLOT_TIER_NOT_ENABLED';
  END IF;

  FOREACH v_tier IN ARRAY v_tiers LOOP
    IF NOT EXISTS (SELECT 1 FROM edition_slots WHERE edition_id = p_edition_id AND tier = v_tier) THEN
      RAISE EXCEPTION 'TIER_WITHOUT_SLOTS:%', v_tier;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM edition_products ep
    JOIN inventory_products p ON p.id = ep.product_id
    WHERE ep.edition_id = p_edition_id
      AND p.category_id NOT IN (SELECT category_id FROM edition_slots WHERE edition_id = p_edition_id)
  ) THEN
    RAISE EXCEPTION 'PRODUCT_NOT_IN_SLOT_CATEGORIES';
  END IF;

  -- A self-pick reservation holds at most 30 items and a staff-pick assignment takes at
  -- most 30 lines, so no tier of any edition can be larger
  -- (migrations 20261201141000_harden_reservations, 20261201161000_staff_pick_hardening)
  IF EXISTS (
    SELECT 1
    FROM edition_slots
    WHERE edition_id = p_edition_id
    GROUP BY tier
    HAVING SUM(quantity) > 30
  ) THEN
    RAISE EXCEPTION 'BOX_TOO_LARGE';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION check_edition_structure(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION check_edition_structure(UUID) TO service_role;

-- Creates (p_id NULL) or updates an edition in one transaction. Create: p_fields
-- holds every field. Update: p_fields holds only the fields to change; p_slots /
-- p_product_ids are NULL to keep the stored ones, otherwise they replace them.
-- p_expected_updated_at, when given, must equal the current updated_at (else STALE_EDITION).
CREATE OR REPLACE FUNCTION save_edition(
  p_id UUID,
  p_fields JSONB,
  p_slots JSONB,
  p_product_ids UUID[],
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id UUID;
  v_current TIMESTAMPTZ;
  v_tiers TEXT[];
  v_replace_slots BOOLEAN := p_slots IS NOT NULL AND jsonb_typeof(p_slots) = 'array';
  v_result JSONB;
BEGIN
  IF p_id IS NULL THEN
    INSERT INTO editions (slug, name, intro, is_active, modes, tiers, delivery_working_days, preset, sort_order)
    VALUES (
      p_fields->>'slug',
      p_fields->>'name',
      p_fields->>'intro',
      COALESCE((p_fields->>'is_active')::boolean, false),
      ARRAY(SELECT jsonb_array_elements_text(p_fields->'modes')),
      ARRAY(SELECT jsonb_array_elements_text(p_fields->'tiers')),
      COALESCE((p_fields->>'delivery_working_days')::integer, 3),
      COALESCE(p_fields->>'preset', 'default'),
      COALESCE((p_fields->>'sort_order')::integer, 0)
    )
    RETURNING id INTO v_id;
  ELSE
    SELECT updated_at INTO v_current FROM editions WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'EDITION_NOT_FOUND';
    END IF;
    IF p_expected_updated_at IS NOT NULL AND v_current <> p_expected_updated_at THEN
      RAISE EXCEPTION 'STALE_EDITION';
    END IF;

    -- Fields that were not sent keep the value read under the lock above
    UPDATE editions SET
      slug = CASE WHEN p_fields ? 'slug' THEN p_fields->>'slug' ELSE slug END,
      name = CASE WHEN p_fields ? 'name' THEN p_fields->>'name' ELSE name END,
      intro = CASE WHEN p_fields ? 'intro' THEN p_fields->>'intro' ELSE intro END,
      is_active = CASE WHEN p_fields ? 'is_active' THEN (p_fields->>'is_active')::boolean ELSE is_active END,
      modes = CASE WHEN p_fields ? 'modes'
                   THEN ARRAY(SELECT jsonb_array_elements_text(p_fields->'modes')) ELSE modes END,
      tiers = CASE WHEN p_fields ? 'tiers'
                   THEN ARRAY(SELECT jsonb_array_elements_text(p_fields->'tiers')) ELSE tiers END,
      delivery_working_days = CASE WHEN p_fields ? 'delivery_working_days'
                   THEN (p_fields->>'delivery_working_days')::integer ELSE delivery_working_days END,
      preset = CASE WHEN p_fields ? 'preset' THEN p_fields->>'preset' ELSE preset END,
      sort_order = CASE WHEN p_fields ? 'sort_order'
                   THEN (p_fields->>'sort_order')::integer ELSE sort_order END
    WHERE id = p_id
    RETURNING id, tiers INTO v_id, v_tiers;

    IF v_replace_slots THEN
      DELETE FROM edition_slots WHERE edition_id = v_id;
    ELSE
      -- Kept slots of a tier that was just switched off go with it
      DELETE FROM edition_slots WHERE edition_id = v_id AND NOT (tier = ANY (v_tiers));
    END IF;

    IF p_product_ids IS NOT NULL THEN
      DELETE FROM edition_products WHERE edition_id = v_id;
    END IF;
  END IF;

  IF v_replace_slots THEN
    INSERT INTO edition_slots (edition_id, tier, category_id, quantity, sort_order)
    SELECT v_id, s.tier, s.category_id, s.quantity, COALESCE(s.sort_order, 0)
    FROM jsonb_to_recordset(p_slots)
      AS s(tier TEXT, category_id UUID, quantity INTEGER, sort_order INTEGER);
  END IF;

  IF p_product_ids IS NOT NULL AND cardinality(p_product_ids) > 0 THEN
    INSERT INTO edition_products (edition_id, product_id)
    SELECT DISTINCT v_id, pid FROM unnest(p_product_ids) AS pid;
  END IF;

  PERFORM check_edition_structure(v_id);

  -- Read back while the row lock is still held: this is exactly what was committed
  SELECT get_editions_full(v_id, NULL) -> 0 INTO v_result;
  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION save_edition IS 'Creates or updates an edition with its slots and product limit list in one transaction; locks the edition row, rejects stale saves (STALE_EDITION) and enforces the structure rules and returns the saved edition (JSON, as one element of get_editions_full) read under the lock';

REVOKE ALL ON FUNCTION save_edition(UUID, JSONB, JSONB, UUID[], TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION save_edition(UUID, JSONB, JSONB, UUID[], TIMESTAMPTZ) TO service_role;

CREATE OR REPLACE FUNCTION set_edition_active(
  p_id UUID,
  p_active BOOLEAN,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current TIMESTAMPTZ;
  v_result JSONB;
BEGIN
  SELECT updated_at INTO v_current FROM editions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EDITION_NOT_FOUND';
  END IF;
  IF p_expected_updated_at IS NOT NULL AND v_current <> p_expected_updated_at THEN
    RAISE EXCEPTION 'STALE_EDITION';
  END IF;

  IF p_active THEN
    PERFORM check_edition_structure(p_id);
  END IF;

  UPDATE editions SET is_active = p_active WHERE id = p_id;

  SELECT get_editions_full(p_id, NULL) -> 0 INTO v_result;
  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION set_edition_active IS 'Switches an edition on or off under the edition row lock; switching on needs a valid structure; returns the edition (JSON) read under the lock';

REVOKE ALL ON FUNCTION set_edition_active(UUID, BOOLEAN, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_edition_active(UUID, BOOLEAN, TIMESTAMPTZ) TO service_role;

CREATE OR REPLACE FUNCTION set_edition_archived(
  p_id UUID,
  p_archived BOOLEAN,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current TIMESTAMPTZ;
  v_archived_at TIMESTAMPTZ;
  v_result JSONB;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  SELECT updated_at, archived_at
  INTO v_current, v_archived_at
  FROM editions
  WHERE id = p_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EDITION_NOT_FOUND';
  END IF;
  IF p_expected_updated_at IS NOT NULL AND v_current <> p_expected_updated_at THEN
    RAISE EXCEPTION 'STALE_EDITION';
  END IF;

  IF (v_archived_at IS NOT NULL) IS DISTINCT FROM p_archived THEN
    IF p_archived THEN
      UPDATE editions
      SET archived_at = now(), is_active = false
      WHERE id = p_id;

      UPDATE inventory_reservations
      SET status = 'released'
      WHERE edition_id = p_id AND status = 'active';
    ELSE
      UPDATE editions
      SET archived_at = NULL
      WHERE id = p_id;
    END IF;
  END IF;

  SELECT get_editions_full(p_id, NULL) -> 0 INTO v_result;
  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION set_edition_archived IS 'Archives or restores an edition under the inventory and edition locks; archiving deactivates it and releases active reservations; restore leaves it inactive';

REVOKE ALL ON FUNCTION set_edition_archived(UUID, BOOLEAN, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_edition_archived(UUID, BOOLEAN, TIMESTAMPTZ) TO service_role;

-- One statement, one snapshot: editions with their slots and product ids as a JSON
-- array ordered by sort_order, name, id. Filter by id or slug; none = every edition.
CREATE OR REPLACE FUNCTION get_editions_full(p_id UUID DEFAULT NULL, p_slug TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    jsonb_agg(
      to_jsonb(e) || jsonb_build_object(
        'slots', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', s.id,
              'edition_id', s.edition_id,
              'tier', s.tier,
              'category_id', s.category_id,
              'quantity', s.quantity,
              'sort_order', s.sort_order,
              'category_name', c.name,
              'is_sized', c.is_sized,
              'category_is_active', c.is_active
            )
            ORDER BY CASE s.tier WHEN 'standard' THEN 0 ELSE 1 END, s.sort_order, s.id
          )
          FROM edition_slots s
          JOIN inventory_categories c ON c.id = s.category_id
          WHERE s.edition_id = e.id
        ), '[]'::jsonb),
        'product_ids', COALESCE((
          SELECT jsonb_agg(ep.product_id ORDER BY ep.product_id)
          FROM edition_products ep
          WHERE ep.edition_id = e.id
        ), '[]'::jsonb),
        'messages', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', m.id,
              'body', m.body,
              'tiers', m.tiers,
              'modes', m.modes,
              'show_on_page', m.show_on_page,
              'show_in_checkout', m.show_in_checkout,
              'show_in_email', m.show_in_email
            )
            ORDER BY m.sort_order, m.id
          )
          FROM edition_messages m
          WHERE m.edition_id = e.id
        ), '[]'::jsonb)
      )
      ORDER BY e.sort_order, e.name, e.id
    ),
    '[]'::jsonb
  )
  FROM editions e
  WHERE (p_id IS NULL OR e.id = p_id)
    AND (p_slug IS NULL OR e.slug = p_slug);
$$;

COMMENT ON FUNCTION get_editions_full IS 'Editions with slots (category name, is_sized, category_is_active), product ids and customer messages read in one statement; filter by id or slug, none = all';

REVOKE ALL ON FUNCTION get_editions_full(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION get_editions_full(UUID, TEXT) TO service_role;

-- Replaces every customer message of an edition (migration 20261205130000_create_edition_messages)
-- under the edition row lock WITHOUT updating the edition: updated_at stays, so customers
-- mid-checkout are not refused with EDITION_CHANGED. Raises EDITION_NOT_FOUND or
-- TOO_MANY_MESSAGES (more than 10). Returns the saved messages as a JSON array.
CREATE OR REPLACE FUNCTION save_edition_messages(p_edition_id UUID, p_messages JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result JSONB;
BEGIN
  PERFORM 1 FROM editions WHERE id = p_edition_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EDITION_NOT_FOUND';
  END IF;

  IF p_messages IS NULL OR jsonb_typeof(p_messages) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_MESSAGES';
  END IF;
  IF jsonb_array_length(p_messages) > 10 THEN
    RAISE EXCEPTION 'TOO_MANY_MESSAGES';
  END IF;

  DELETE FROM edition_messages WHERE edition_id = p_edition_id;

  INSERT INTO edition_messages (
    edition_id, body, tiers, modes, show_on_page, show_in_checkout, show_in_email, sort_order
  )
  SELECT
    p_edition_id,
    btrim(m.value->>'body'),
    ARRAY(SELECT jsonb_array_elements_text(m.value->'tiers')),
    ARRAY(SELECT jsonb_array_elements_text(m.value->'modes')),
    COALESCE((m.value->>'show_on_page')::boolean, false),
    COALESCE((m.value->>'show_in_checkout')::boolean, false),
    COALESCE((m.value->>'show_in_email')::boolean, false),
    (m.ordinality - 1)::integer
  FROM jsonb_array_elements(p_messages) WITH ORDINALITY AS m(value, ordinality);

  SELECT COALESCE(jsonb_agg(to_jsonb(em) ORDER BY em.sort_order, em.id), '[]'::jsonb)
  INTO v_result
  FROM edition_messages em
  WHERE em.edition_id = p_edition_id;
  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION save_edition_messages IS 'Replaces the customer messages of an edition under the edition row lock without changing the edition (updated_at stays); raises EDITION_NOT_FOUND or TOO_MANY_MESSAGES; returns the saved messages (JSON array)';

REVOKE ALL ON FUNCTION save_edition_messages(UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION save_edition_messages(UUID, JSONB) TO service_role;

-- Inventory reservation functions (migrations 20261201140000_create_inventory_reservations
-- and 20261201141000_harden_reservations).
-- The availability functions are invoker-rights, called by service_role. The functions
-- that write reservations are SECURITY DEFINER (pinned search_path, EXECUTE for
-- service_role only). Every reserving function takes the global inventory advisory
-- lock first. inventory_category_availability also subtracts the staff-pick hold-back
-- (migration 20261201160000_staff_pick_orders).

-- Per variant: stock, units held by unexpired active reservations (other than the
-- excluded token's) and what is left. Computed on read.
CREATE OR REPLACE FUNCTION inventory_variant_availability(p_exclude_token TEXT DEFAULT NULL)
RETURNS TABLE (variant_id UUID, quantity INTEGER, reserved INTEGER, available INTEGER)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    v.id,
    v.quantity,
    COALESCE(h.held, 0)::INTEGER,
    GREATEST(v.quantity - COALESCE(h.held, 0), 0)::INTEGER
  FROM inventory_variants v
  LEFT JOIN (
    SELECT i.variant_id AS held_variant_id, SUM(i.quantity) AS held
    FROM inventory_reservation_items i
    JOIN inventory_reservations r ON r.id = i.reservation_id
    WHERE r.status = 'active'
      AND r.expires_at > now()
      AND (p_exclude_token IS NULL OR r.token <> p_exclude_token)
    GROUP BY i.variant_id
  ) h ON h.held_variant_id = v.id;
$$;

COMMENT ON FUNCTION inventory_variant_availability IS 'Per variant: quantity, units held by unexpired active reservations (other than p_exclude_token) and available = quantity - reserved (never below 0). Computed on read.';

REVOKE ALL ON FUNCTION inventory_variant_availability(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inventory_variant_availability(TEXT) TO service_role;

-- Per category: units available over active variants of active products, minus the
-- capacity held back by unassigned staff-pick orders (never below 0; the hold-back
-- of p_exclude_order_id is not counted). Migration 20261201160000_staff_pick_orders.
-- First the hold-back itself: per category, the slots of staff-pick orders that are
-- pending / confirmed / processing and have no items yet.
CREATE OR REPLACE FUNCTION inventory_category_holdback(p_exclude_order_id UUID DEFAULT NULL)
RETURNS TABLE (category_id UUID, held INTEGER)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT (s.slot->>'category_id')::UUID, SUM((s.slot->>'quantity')::INTEGER)::INTEGER
  FROM orders o
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(o.edition_slots) = 'array' THEN o.edition_slots ELSE '[]'::jsonb END
  ) AS s(slot)
  WHERE o.order_type = 'immediate-staff-pick'
    AND o.status IN ('pending', 'confirmed', 'processing')
    AND (p_exclude_order_id IS NULL OR o.id <> p_exclude_order_id)
    AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id)
  GROUP BY 1;
$$;

COMMENT ON FUNCTION inventory_category_holdback IS 'Per category: units held back by staff-pick orders that have no items yet (status pending, confirmed or processing), from the slots snapshot of each order. p_exclude_order_id leaves that order out. Computed on read.';

REVOKE ALL ON FUNCTION inventory_category_holdback(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inventory_category_holdback(UUID) TO service_role;

CREATE OR REPLACE FUNCTION inventory_category_availability(
  p_exclude_token TEXT DEFAULT NULL,
  p_exclude_order_id UUID DEFAULT NULL
)
RETURNS TABLE (category_id UUID, available INTEGER)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT t.category_id, GREATEST(t.total - COALESCE(h.held, 0), 0)::INTEGER
  FROM (
    SELECT p.category_id, COALESCE(SUM(a.available), 0) AS total
    FROM inventory_variant_availability(p_exclude_token) a
    JOIN inventory_variants v ON v.id = a.variant_id AND v.is_active
    JOIN inventory_products p ON p.id = v.product_id AND p.is_active
    GROUP BY p.category_id
  ) t
  LEFT JOIN inventory_category_holdback(p_exclude_order_id) h ON h.category_id = t.category_id;
$$;

COMMENT ON FUNCTION inventory_category_availability IS 'Per category: units available over active variants of active products (reservations of p_exclude_token ignored) minus the capacity held back by unassigned staff-pick orders (never below 0; the hold-back of p_exclude_order_id is not counted).';

REVOKE ALL ON FUNCTION inventory_category_availability(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inventory_category_availability(TEXT, UUID) TO service_role;

-- Per active category: units that can fill a staff-pick box (active variants of active
-- products, on p_product_ids when given, in the customer's sizes when both sizes are
-- given for a sized category, minus active reservations) minus the FULL hold of every
-- unassigned staff-pick order (never below 0). Conservative: a unit is never promised
-- twice. Used by create_staff_pick_order and the storefront (migration
-- 20261201161000_staff_pick_hardening).
CREATE OR REPLACE FUNCTION inventory_staff_pick_free(
  p_product_ids UUID[] DEFAULT NULL,
  p_size_upper TEXT DEFAULT NULL,
  p_size_lower TEXT DEFAULT NULL
)
RETURNS TABLE (category_id UUID, free INTEGER)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT e.category_id, GREATEST(e.eligible - COALESCE(h.held, 0), 0)::INTEGER
  FROM (
    SELECT p.category_id, COALESCE(SUM(a.available), 0) AS eligible
    FROM inventory_variant_availability(NULL) a
    JOIN inventory_variants v ON v.id = a.variant_id AND v.is_active
    JOIN inventory_products p ON p.id = v.product_id AND p.is_active
    JOIN inventory_categories c ON c.id = p.category_id AND c.is_active
    WHERE (p_product_ids IS NULL OR p.id = ANY (p_product_ids))
      AND (
        NOT c.is_sized
        OR p_size_upper IS NULL
        OR p_size_lower IS NULL
        OR (
          p.garment_part IS NOT NULL
          AND v.size = (CASE p.garment_part WHEN 'top' THEN p_size_upper ELSE p_size_lower END)
        )
      )
    GROUP BY p.category_id
  ) e
  LEFT JOIN inventory_category_holdback(NULL) h ON h.category_id = e.category_id;
$$;

COMMENT ON FUNCTION inventory_staff_pick_free IS 'Per active category: units that can fill a staff-pick box (active variants of active products, on p_product_ids when given, in the customer''s sizes when both sizes are given for a sized category, minus active reservations) minus the FULL hold of every unassigned staff-pick order (never below 0). Conservative: a unit is never promised twice.';

REVOKE ALL ON FUNCTION inventory_staff_pick_free(UUID[], TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inventory_staff_pick_free(UUID[], TEXT, TEXT) TO service_role;

-- All-or-nothing reservation for one token (one active per token; a new one releases
-- the old). Raises EDITION_INACTIVE, EDITION_CHANGED (the edition is not at the
-- revision the caller validated), or SOLD_OUT:<variant ids, comma separated> (not
-- enough stock, or an item no longer eligible) and then writes nothing. Never changes
-- stock or writes movements.
CREATE OR REPLACE FUNCTION reserve_inventory(
  p_token TEXT,
  p_edition_id UUID,
  p_tier TEXT,
  p_size_upper TEXT,
  p_size_lower TEXT,
  p_edition_slots JSONB,
  p_edition_product_ids UUID[],
  p_items JSONB,
  p_expected_edition_updated_at TIMESTAMPTZ,
  p_ttl_minutes INTEGER DEFAULT 15
) RETURNS inventory_reservations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_active BOOLEAN;
  v_updated_at TIMESTAMPTZ;
  v_sold_out TEXT;
  v_row inventory_reservations;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  IF p_token IS NULL OR btrim(p_token) = '' THEN
    RAISE EXCEPTION 'INVALID_TOKEN';
  END IF;
  IF p_ttl_minutes IS NULL OR p_ttl_minutes < 1 OR p_ttl_minutes > 1440 THEN
    RAISE EXCEPTION 'INVALID_TTL';
  END IF;
  IF p_edition_slots IS NULL OR jsonb_typeof(p_edition_slots) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_SLOTS';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0
     OR EXISTS (
       SELECT 1
       FROM jsonb_array_elements(p_items) AS e
       WHERE jsonb_typeof(e) <> 'object'
          OR COALESCE(e->>'variant_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR COALESCE(e->>'quantity', '') !~ '^[1-9][0-9]{0,5}$'
     )
  THEN
    RAISE EXCEPTION 'INVALID_ITEMS';
  END IF;

  SELECT is_active, updated_at INTO v_active, v_updated_at
  FROM editions WHERE id = p_edition_id FOR SHARE;
  IF NOT FOUND OR NOT v_active THEN
    RAISE EXCEPTION 'EDITION_INACTIVE';
  END IF;
  IF p_expected_edition_updated_at IS NULL OR v_updated_at <> p_expected_edition_updated_at THEN
    RAISE EXCEPTION 'EDITION_CHANGED';
  END IF;

  PERFORM 1
  FROM inventory_variants v
  JOIN inventory_products p ON p.id = v.product_id
  JOIN inventory_categories c ON c.id = p.category_id
  WHERE v.id IN (SELECT (e->>'variant_id')::UUID FROM jsonb_array_elements(p_items) AS e)
  ORDER BY c.id, p.id, v.id
  FOR SHARE OF c, p, v;

  UPDATE inventory_reservations
  SET status = 'released'
  WHERE token = p_token AND status = 'active';

  SELECT string_agg(it.variant_id::TEXT, ',' ORDER BY it.variant_id)
  INTO v_sold_out
  FROM (
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
  ) it
  LEFT JOIN inventory_variants v ON v.id = it.variant_id
  LEFT JOIN inventory_products p ON p.id = v.product_id
  LEFT JOIN inventory_categories c ON c.id = p.category_id
  LEFT JOIN inventory_variant_availability(NULL) a ON a.variant_id = it.variant_id
  WHERE v.id IS NULL
     OR NOT v.is_active
     OR NOT p.is_active
     OR NOT c.is_active
     OR NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(p_edition_slots) AS s WHERE s->>'category_id' = c.id::TEXT
     )
     OR (p_edition_product_ids IS NOT NULL AND NOT (p.id = ANY (p_edition_product_ids)))
     OR (c.is_sized AND (
           p.garment_part IS NULL
           OR v.size IS DISTINCT FROM (CASE p.garment_part WHEN 'top' THEN p_size_upper ELSE p_size_lower END)
         ))
     OR COALESCE(a.available, 0) < it.quantity;

  -- Categories whose requested units exceed what is left once the capacity held
  -- back by unassigned staff-pick orders is taken out: every requested variant of
  -- such a category is reported as sold out.
  IF v_sold_out IS NULL THEN
    WITH it AS (
      SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
      FROM jsonb_array_elements(p_items) AS e
      GROUP BY 1
    ),
    requested AS (
      SELECT p.category_id, SUM(it.quantity) AS quantity
      FROM it
      JOIN inventory_variants v ON v.id = it.variant_id
      JOIN inventory_products p ON p.id = v.product_id
      GROUP BY p.category_id
    ),
    short AS (
      SELECT r.category_id
      FROM requested r
      LEFT JOIN inventory_category_availability(NULL, NULL) ca ON ca.category_id = r.category_id
      WHERE r.quantity > COALESCE(ca.available, 0)
    )
    SELECT string_agg(it.variant_id::TEXT, ',' ORDER BY it.variant_id)
    INTO v_sold_out
    FROM it
    JOIN inventory_variants v ON v.id = it.variant_id
    JOIN inventory_products p ON p.id = v.product_id
    WHERE p.category_id IN (SELECT s.category_id FROM short s);
  END IF;

  IF v_sold_out IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SOLD_OUT:' || v_sold_out;
  END IF;

  INSERT INTO inventory_reservations (
    token, edition_id, tier, size_upper, size_lower,
    edition_slots, edition_product_ids, status, expires_at
  ) VALUES (
    p_token, p_edition_id, p_tier, p_size_upper, p_size_lower,
    p_edition_slots, p_edition_product_ids, 'active', now() + make_interval(mins => p_ttl_minutes)
  )
  RETURNING * INTO v_row;

  INSERT INTO inventory_reservation_items (reservation_id, variant_id, quantity)
  SELECT v_row.id, (e->>'variant_id')::UUID, SUM((e->>'quantity')::INTEGER)::INTEGER
  FROM jsonb_array_elements(p_items) AS e
  GROUP BY (e->>'variant_id')::UUID;

  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION reserve_inventory IS 'All-or-nothing reservation for a token (one active per token, a new one releases the old). Checks the edition is active and still at p_expected_edition_updated_at (EDITION_CHANGED), that every item is still eligible and in stock, and that each category in the request still has the units once the capacity held back by unassigned staff-pick orders is taken out (SOLD_OUT:<variant ids>). Raises EDITION_INACTIVE. Never changes stock or writes movements.';

REVOKE ALL ON FUNCTION reserve_inventory(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, UUID[], JSONB, TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_inventory(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, UUID[], JSONB, TIMESTAMPTZ, INTEGER) TO service_role;

-- Releases the token's active reservation only if it was made for p_edition_id
-- (otherwise a no-op); returns whether one was released
-- (migration 20261201162000_scope_reservation_release).
CREATE OR REPLACE FUNCTION release_inventory_reservation(p_token TEXT, p_edition_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_released INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  UPDATE inventory_reservations
  SET status = 'released'
  WHERE token = p_token AND status = 'active' AND edition_id = p_edition_id;

  GET DIAGNOSTICS v_released = ROW_COUNT;
  RETURN v_released > 0;
END;
$$;

COMMENT ON FUNCTION release_inventory_reservation IS 'Releases the token''s active reservation only if it was made for p_edition_id; otherwise a no-op. Returns whether one was released.';

REVOKE ALL ON FUNCTION release_inventory_reservation(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION release_inventory_reservation(TEXT, UUID) TO service_role;

-- Immediate orders (migration 20261201150000_immediate_orders).
-- create_immediate_order turns the token's active reservation into an
-- immediate-self-pick order in ONE transaction, under the global inventory lock:
-- order, item lines (snapshot), stock movements (reason 'order'), consumed
-- reservation, first status history row. Raises RESERVATION_NOT_FOUND (no active
-- reservation of this token with this id / edition / tier) or SOLD_OUT:<variant ids>
-- (an item is no longer in stock, or no longer eligible as reserved), and then
-- writes nothing. An expired active reservation is still accepted: stock is
-- re-checked with the visitor's own reservation excluded.
-- Lock order: advisory lock first; never SELECT ... FOR UPDATE an orders row while
-- holding it.
CREATE OR REPLACE FUNCTION create_immediate_order(
  p_order JSONB,
  p_reservation_token TEXT,
  p_reservation_id UUID
) RETURNS orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res inventory_reservations;
  v_unavailable TEXT;
  v_order orders;
  v_user_id UUID;
  v_item RECORD;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  IF p_order IS NULL OR jsonb_typeof(p_order) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;

  SELECT r.* INTO v_res
  FROM inventory_reservations r
  WHERE r.token = p_reservation_token
    AND r.status = 'active'
    AND r.id = p_reservation_id
    AND r.edition_id::TEXT = lower(COALESCE(p_order->>'edition_id', ''))
    AND r.tier = p_order->>'tier'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESERVATION_NOT_FOUND';
  END IF;

  IF p_order->>'box_type' IS DISTINCT FROM ('onetime-' || v_res.tier) THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;

  PERFORM 1
  FROM inventory_variants v
  JOIN inventory_products p ON p.id = v.product_id
  JOIN inventory_categories c ON c.id = p.category_id
  WHERE v.id IN (SELECT i.variant_id FROM inventory_reservation_items i WHERE i.reservation_id = v_res.id)
  ORDER BY c.id, p.id, v.id
  FOR SHARE OF c, p, v;

  SELECT string_agg(ri.variant_id::TEXT, ',' ORDER BY ri.variant_id)
  INTO v_unavailable
  FROM inventory_reservation_items ri
  LEFT JOIN inventory_variants v ON v.id = ri.variant_id
  LEFT JOIN inventory_products p ON p.id = v.product_id
  LEFT JOIN inventory_categories c ON c.id = p.category_id
  LEFT JOIN inventory_variant_availability(p_reservation_token) a ON a.variant_id = ri.variant_id
  WHERE ri.reservation_id = v_res.id
    AND (
      v.id IS NULL
      OR NOT v.is_active
      OR NOT p.is_active
      OR NOT c.is_active
      OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_res.edition_slots) AS s WHERE s->>'category_id' = c.id::TEXT
      )
      OR (v_res.edition_product_ids IS NOT NULL AND NOT (p.id = ANY (v_res.edition_product_ids)))
      OR (c.is_sized AND (
            p.garment_part IS NULL
            OR v.size IS DISTINCT FROM (CASE p.garment_part WHEN 'top' THEN v_res.size_upper ELSE v_res.size_lower END)
          ))
      OR COALESCE(a.available, 0) < ri.quantity
    );

  -- 3b. Per category: the reserved units must still fit once the capacity held
  -- back by unassigned staff-pick orders is taken out (the visitor's own
  -- reservation is excluded, like in the check above)
  IF v_unavailable IS NULL THEN
    WITH requested AS (
      SELECT p.category_id, SUM(ri.quantity) AS quantity
      FROM inventory_reservation_items ri
      JOIN inventory_variants v ON v.id = ri.variant_id
      JOIN inventory_products p ON p.id = v.product_id
      WHERE ri.reservation_id = v_res.id
      GROUP BY p.category_id
    ),
    short AS (
      SELECT r.category_id
      FROM requested r
      LEFT JOIN inventory_category_availability(p_reservation_token, NULL) ca ON ca.category_id = r.category_id
      WHERE r.quantity > COALESCE(ca.available, 0)
    )
    SELECT string_agg(ri.variant_id::TEXT, ',' ORDER BY ri.variant_id)
    INTO v_unavailable
    FROM inventory_reservation_items ri
    JOIN inventory_variants v ON v.id = ri.variant_id
    JOIN inventory_products p ON p.id = v.product_id
    WHERE ri.reservation_id = v_res.id
      AND p.category_id IN (SELECT s.category_id FROM short s);
  END IF;

  IF v_unavailable IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SOLD_OUT:' || v_unavailable;
  END IF;

  v_user_id := NULLIF(p_order->>'user_id', '')::UUID;

  INSERT INTO orders (
    user_id, customer_email, customer_first_name, customer_last_name, customer_phone,
    shipping_address, address_id, delivery_method, box_type,
    wants_personalization, size_upper, size_lower, additional_notes,
    promo_code, discount_percent, original_price_eur, final_price_eur, delivery_fee_eur,
    delivery_cycle_id, order_type,
    edition_id, ship_by_date, deliver_by_date, edition_slots, edition_product_ids
  ) VALUES (
    v_user_id,
    p_order->>'customer_email',
    p_order->>'customer_first_name',
    p_order->>'customer_last_name',
    NULLIF(p_order->>'customer_phone', ''),
    p_order->'shipping_address',
    NULLIF(p_order->>'address_id', '')::UUID,
    COALESCE(NULLIF(p_order->>'delivery_method', ''), 'address'),
    p_order->>'box_type',
    false,
    v_res.size_upper,
    v_res.size_lower,
    NULLIF(p_order->>'additional_notes', ''),
    NULLIF(p_order->>'promo_code', ''),
    (p_order->>'discount_percent')::NUMERIC,
    (p_order->>'original_price_eur')::NUMERIC,
    (p_order->>'final_price_eur')::NUMERIC,
    COALESCE((p_order->>'delivery_fee_eur')::NUMERIC, 0),
    NULL,
    'immediate-self-pick',
    v_res.edition_id,
    (p_order->>'ship_by_date')::DATE,
    (p_order->>'deliver_by_date')::DATE,
    v_res.edition_slots,
    v_res.edition_product_ids
  )
  RETURNING * INTO v_order;

  INSERT INTO order_items (
    order_id, variant_id, product_id, category_id,
    category_name, product_name, variant_label, size, colour_hex,
    quantity, source
  )
  SELECT
    v_order.id, v.id, p.id, c.id,
    c.name, p.name, v.label, v.size, v.colour_hex,
    ri.quantity, 'customer'
  FROM inventory_reservation_items ri
  JOIN inventory_variants v ON v.id = ri.variant_id
  JOIN inventory_products p ON p.id = v.product_id
  JOIN inventory_categories c ON c.id = p.category_id
  WHERE ri.reservation_id = v_res.id;

  FOR v_item IN
    SELECT ri.variant_id, ri.quantity
    FROM inventory_reservation_items ri
    WHERE ri.reservation_id = v_res.id
    ORDER BY ri.variant_id
  LOOP
    PERFORM record_inventory_movement(v_item.variant_id, -v_item.quantity, 'order', NULL, v_order.id, v_user_id);
  END LOOP;

  UPDATE inventory_reservations
  SET status = 'consumed', order_id = v_order.id
  WHERE id = v_res.id;

  INSERT INTO order_status_history (order_id, from_status, to_status)
  VALUES (v_order.id, NULL, 'pending');

  RETURN v_order;
END;
$$;

COMMENT ON FUNCTION create_immediate_order IS 'Turns the token''s active reservation into an immediate-self-pick order in one transaction: order, item lines, stock movements, consumed reservation, status history. Checks every item and, per category, the capacity left after the hold-back of unassigned staff-pick orders. Raises RESERVATION_NOT_FOUND or SOLD_OUT:<variant ids>; then nothing is written.';

REVOKE ALL ON FUNCTION create_immediate_order(JSONB, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_immediate_order(JSONB, TEXT, UUID) TO service_role;

-- Restock on cancellation: each item line of a cancelled immediate order goes back
-- to stock once (restocked_at). A refund after delivery does not restock.
CREATE OR REPLACE FUNCTION restock_cancelled_immediate_order()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item RECORD;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  FOR v_item IN
    SELECT oi.id, oi.variant_id, oi.quantity
    FROM order_items oi
    WHERE oi.order_id = NEW.id
      AND oi.variant_id IS NOT NULL
      AND oi.restocked_at IS NULL
    ORDER BY oi.variant_id, oi.id
    FOR UPDATE OF oi
  LOOP
    PERFORM record_inventory_movement(v_item.variant_id, v_item.quantity, 'cancellation', NULL, NEW.id, NULL);
    UPDATE order_items SET restocked_at = now() WHERE id = v_item.id;
  END LOOP;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION restock_cancelled_immediate_order IS 'Trigger: returns the stock of each not yet restocked item line of an immediate order that was just cancelled';

REVOKE ALL ON FUNCTION restock_cancelled_immediate_order() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trigger_orders_restock_on_cancel
  AFTER UPDATE OF status ON orders
  FOR EACH ROW
  WHEN (
    NEW.status = 'cancelled'
    AND OLD.status IS DISTINCT FROM 'cancelled'
    AND NEW.order_type IN ('immediate-self-pick', 'immediate-staff-pick')
  )
  EXECUTE FUNCTION restock_cancelled_immediate_order();

-- Status guard on immediate orders (migrations 20261201151000_immediate_orders_guards
-- and 20261201152000_immediate_order_transitions): only the forward transitions of
-- lib/order/transitions.ts are allowed (INVALID_TRANSITION), a cancelled order never
-- changes status again (ORDER_CANCELLED), and cancelling from shipped or later is
-- refused (ORDER_NOT_CANCELLABLE): cancelling returns the stock, so a stale
-- cancellation after the order shipped must not do that. OLD is the real row under
-- the row lock, so this holds for every writer and whatever it read.
-- A staff-pick order whose items were never assigned cannot become shipped or delivered
-- (NOT_ASSIGNED; migration 20261201160000_staff_pick_orders): without that,
-- processing -> shipped would silently drop the hold-back of an unfilled order.
CREATE OR REPLACE FUNCTION guard_cancelled_immediate_order_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'ORDER_CANCELLED';
  END IF;

  IF NEW.status = 'cancelled' AND OLD.status NOT IN ('pending', 'confirmed', 'processing') THEN
    RAISE EXCEPTION 'ORDER_NOT_CANCELLABLE';
  END IF;

  IF NOT (
    CASE OLD.status
      WHEN 'pending' THEN NEW.status IN ('confirmed', 'cancelled')
      WHEN 'confirmed' THEN NEW.status IN ('processing', 'cancelled')
      WHEN 'processing' THEN NEW.status IN ('shipped', 'cancelled')
      WHEN 'shipped' THEN NEW.status = 'delivered'
      WHEN 'delivered' THEN NEW.status = 'refunded'
      ELSE false
    END
  ) THEN
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;

  -- A staff-pick order whose items were never assigned cannot ship or be delivered
  IF OLD.order_type = 'immediate-staff-pick'
     AND NEW.status IN ('shipped', 'delivered')
     AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = OLD.id)
  THEN
    RAISE EXCEPTION 'NOT_ASSIGNED';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION guard_cancelled_immediate_order_status IS 'Trigger on immediate orders: only the forward transitions of lib/order/transitions.ts are allowed (INVALID_TRANSITION); a cancelled order never changes status (ORDER_CANCELLED); cancelling from shipped or later is refused (ORDER_NOT_CANCELLABLE); a staff-pick order without items cannot become shipped or delivered (NOT_ASSIGNED)';

REVOKE ALL ON FUNCTION guard_cancelled_immediate_order_status() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trigger_orders_cancelled_immediate_guard
  BEFORE UPDATE OF status ON orders
  FOR EACH ROW
  WHEN (
    NEW.status IS DISTINCT FROM OLD.status
    AND OLD.order_type IN ('immediate-self-pick', 'immediate-staff-pick')
  )
  EXECUTE FUNCTION guard_cancelled_immediate_order_status();

-- "Остави избора на нас" orders (migration 20261201160000_staff_pick_orders).
-- create_staff_pick_order: the order WITHOUT items, under the inventory lock; it holds
-- back its slots' capacity (inventory_category_holdback) until staff assign items.
-- p_order carries the order as the route built it plus expected_edition_updated_at,
-- size_upper, size_lower, edition_slots and edition_product_ids.
-- Raises EDITION_INACTIVE, EDITION_CHANGED, or CAPACITY:<category ids, comma separated>
-- (too little in a slot category, among the edition's eligible products, or in the
-- customer's size for the part); then nothing is written.
CREATE OR REPLACE FUNCTION create_staff_pick_order(p_order JSONB)
RETURNS orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uuid_pattern CONSTANT TEXT := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_edition_id UUID;
  v_active BOOLEAN;
  v_modes TEXT[];
  v_updated_at TIMESTAMPTZ;
  v_slots JSONB;
  v_product_ids UUID[];
  v_size_upper TEXT;
  v_size_lower TEXT;
  v_user_id UUID;
  v_short TEXT[] := ARRAY[]::TEXT[];
  v_slot RECORD;
  v_cat_active BOOLEAN;
  v_is_sized BOOLEAN;
  v_needs_sizes BOOLEAN := false;
  v_free INTEGER;
  v_order orders;
BEGIN
  -- Global inventory lock first (transaction-level, re-entrant), before any row lock
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  IF p_order IS NULL OR jsonb_typeof(p_order) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;

  IF p_order->>'box_type' IS NULL OR p_order->>'box_type' NOT IN ('onetime-standard', 'onetime-premium') THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;

  v_slots := p_order->'edition_slots';
  IF jsonb_typeof(v_slots) IS DISTINCT FROM 'array' OR jsonb_array_length(v_slots) = 0 OR EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_slots) AS s
    WHERE jsonb_typeof(s) <> 'object'
       OR COALESCE(s->>'category_id', '') !~* v_uuid_pattern
       OR COALESCE(s->>'quantity', '') !~ '^[1-9][0-9]{0,3}$'
  ) THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;

  IF COALESCE(p_order->>'edition_id', '') !~* v_uuid_pattern THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;
  v_edition_id := (p_order->>'edition_id')::UUID;

  IF jsonb_typeof(p_order->'edition_product_ids') = 'array'
     AND jsonb_array_length(p_order->'edition_product_ids') > 0 THEN
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(p_order->'edition_product_ids') AS t
      WHERE t !~* v_uuid_pattern
    ) THEN
      RAISE EXCEPTION 'INVALID_ORDER';
    END IF;
    v_product_ids := ARRAY(SELECT t::UUID FROM jsonb_array_elements_text(p_order->'edition_product_ids') AS t);
  END IF;

  -- The edition's switch and revision, under a share lock, so a concurrent save
  -- or switch-off is either seen here or waits for this order to commit
  SELECT is_active, modes, updated_at INTO v_active, v_modes, v_updated_at
  FROM editions WHERE id = v_edition_id FOR SHARE;
  IF NOT FOUND OR NOT v_active OR NOT ('staff_pick' = ANY (v_modes)) THEN
    RAISE EXCEPTION 'EDITION_INACTIVE';
  END IF;
  IF NULLIF(p_order->>'expected_edition_updated_at', '') IS NULL
     OR v_updated_at <> (p_order->>'expected_edition_updated_at')::TIMESTAMPTZ THEN
    RAISE EXCEPTION 'EDITION_CHANGED';
  END IF;

  v_size_upper := NULLIF(p_order->>'size_upper', '');
  v_size_lower := NULLIF(p_order->>'size_lower', '');

  -- Keep the rows that contribute to the capacity from being switched off or changed
  -- while it is decided: the slot categories, then their products and variants, each
  -- in id order (the catalogue edits of the inventory admin take no advisory lock)
  PERFORM 1
  FROM inventory_categories c
  WHERE c.id IN (SELECT (s->>'category_id')::UUID FROM jsonb_array_elements(v_slots) AS s)
  ORDER BY c.id
  FOR SHARE;

  PERFORM 1
  FROM inventory_products p
  JOIN inventory_variants v ON v.product_id = p.id
  WHERE p.category_id IN (SELECT (s->>'category_id')::UUID FROM jsonb_array_elements(v_slots) AS s)
  ORDER BY p.id, v.id
  FOR SHARE OF p, v;

  -- Capacity per slot category (a category listed twice counts once, with the sum)
  FOR v_slot IN
    SELECT (s->>'category_id')::UUID AS category_id, SUM((s->>'quantity')::INTEGER)::INTEGER AS quantity
    FROM jsonb_array_elements(v_slots) AS s
    GROUP BY 1
    ORDER BY 1
  LOOP
    SELECT c.is_active, c.is_sized INTO v_cat_active, v_is_sized
    FROM inventory_categories c WHERE c.id = v_slot.category_id;

    IF NOT FOUND OR NOT v_cat_active THEN
      v_short := v_short || v_slot.category_id::TEXT;
      CONTINUE;
    END IF;

    IF v_is_sized THEN
      v_needs_sizes := true;
      IF v_size_upper IS NULL OR v_size_lower IS NULL THEN
        RAISE EXCEPTION 'INVALID_ORDER';
      END IF;
    END IF;

    -- Eligible units (edition's products, customer's sizes) minus the FULL hold of
    -- every unassigned staff-pick order in the category
    SELECT f.free INTO v_free
    FROM inventory_staff_pick_free(v_product_ids, v_size_upper, v_size_lower) f
    WHERE f.category_id = v_slot.category_id;

    IF COALESCE(v_free, 0) < v_slot.quantity THEN
      v_short := v_short || v_slot.category_id::TEXT;
    END IF;
  END LOOP;

  IF cardinality(v_short) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CAPACITY:' || array_to_string(v_short, ',');
  END IF;

  v_user_id := NULLIF(p_order->>'user_id', '')::UUID;

  INSERT INTO orders (
    user_id, customer_email, customer_first_name, customer_last_name, customer_phone,
    shipping_address, address_id, delivery_method, box_type,
    wants_personalization, size_upper, size_lower, additional_notes,
    promo_code, discount_percent, original_price_eur, final_price_eur, delivery_fee_eur,
    delivery_cycle_id, order_type,
    edition_id, ship_by_date, deliver_by_date, edition_slots, edition_product_ids
  ) VALUES (
    v_user_id,
    p_order->>'customer_email',
    p_order->>'customer_first_name',
    p_order->>'customer_last_name',
    NULLIF(p_order->>'customer_phone', ''),
    p_order->'shipping_address',
    NULLIF(p_order->>'address_id', '')::UUID,
    COALESCE(NULLIF(p_order->>'delivery_method', ''), 'address'),
    p_order->>'box_type',
    false,
    CASE WHEN v_needs_sizes THEN v_size_upper END,
    CASE WHEN v_needs_sizes THEN v_size_lower END,
    NULLIF(p_order->>'additional_notes', ''),
    NULLIF(p_order->>'promo_code', ''),
    (p_order->>'discount_percent')::NUMERIC,
    (p_order->>'original_price_eur')::NUMERIC,
    (p_order->>'final_price_eur')::NUMERIC,
    COALESCE((p_order->>'delivery_fee_eur')::NUMERIC, 0),
    NULL,
    'immediate-staff-pick',
    v_edition_id,
    (p_order->>'ship_by_date')::DATE,
    (p_order->>'deliver_by_date')::DATE,
    v_slots,
    v_product_ids
  )
  RETURNING * INTO v_order;

  INSERT INTO order_status_history (order_id, from_status, to_status)
  VALUES (v_order.id, NULL, 'pending');

  RETURN v_order;
END;
$$;

COMMENT ON FUNCTION create_staff_pick_order IS 'Creates an immediate-staff-pick order WITHOUT items and its first status history entry, under the inventory lock and FOR SHARE locks on the contributing catalogue rows. Raises EDITION_INACTIVE, EDITION_CHANGED, or CAPACITY:<category ids> when, for a slot category, the eligible units (edition''s products, customer''s sizes) minus the full hold of all unassigned staff-pick orders are fewer than the slot''s quantity; then nothing is written. The order holds back its slots'' capacity until items are assigned.';

REVOKE ALL ON FUNCTION create_staff_pick_order(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_staff_pick_order(JSONB) TO service_role;

-- assign_order_items: staff fill the slots of an unassigned staff-pick order from stock,
-- under the inventory lock. p_items: [{ "variant_id": uuid, "quantity": int }].
-- NOT_ASSIGNABLE (not a staff-pick order, not pending / confirmed / processing, or it
-- already has items), INVALID_ITEMS (slots not filled exactly per category, or an item
-- not eligible: inactive, outside the slot categories or the edition's product limit,
-- a garment not in the customer's size), SOLD_OUT:<variant ids> (per variant, and per
-- category with THIS order's hold-back excluded); then nothing is written. Stock is
-- taken here: one 'assignment' movement per variant with p_actor.
CREATE OR REPLACE FUNCTION assign_order_items(
  p_order_id UUID,
  p_items JSONB,
  p_actor UUID
) RETURNS SETOF order_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order orders;
  v_invalid BOOLEAN;
  v_sold_out TEXT;
  v_item RECORD;
BEGIN
  -- Global inventory lock first (transaction-level, re-entrant), before any row lock
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  -- The order, with a plain read: never FOR UPDATE on an orders row inside the lock
  SELECT * INTO v_order FROM orders WHERE id = p_order_id;
  IF NOT FOUND
     OR v_order.order_type <> 'immediate-staff-pick'
     OR v_order.status NOT IN ('pending', 'confirmed', 'processing')
     OR jsonb_typeof(v_order.edition_slots) IS DISTINCT FROM 'array'
     OR EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = p_order_id)
  THEN
    RAISE EXCEPTION 'NOT_ASSIGNABLE';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0
     OR EXISTS (
       SELECT 1
       FROM jsonb_array_elements(p_items) AS e
       WHERE jsonb_typeof(e) <> 'object'
          OR COALESCE(e->>'variant_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR COALESCE(e->>'quantity', '') !~ '^[1-9][0-9]{0,5}$'
     )
  THEN
    RAISE EXCEPTION 'INVALID_ITEMS';
  END IF;

  -- Keep the rows that contribute to the capacity from being switched off or changed
  -- while this assignment is decided: the slot categories, then their products and
  -- variants, each in id order
  PERFORM 1
  FROM inventory_categories c
  WHERE c.id IN (SELECT (s->>'category_id')::UUID FROM jsonb_array_elements(v_order.edition_slots) AS s)
  ORDER BY c.id
  FOR SHARE;

  PERFORM 1
  FROM inventory_products p
  JOIN inventory_variants v ON v.product_id = p.id
  WHERE p.category_id IN (SELECT (s->>'category_id')::UUID FROM jsonb_array_elements(v_order.edition_slots) AS s)
  ORDER BY p.id, v.id
  FOR SHARE OF p, v;

  -- Eligibility and exact fill of the slots
  WITH it AS (
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
  ),
  slots AS (
    SELECT (s->>'category_id')::UUID AS category_id, SUM((s->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(v_order.edition_slots) AS s
    GROUP BY 1
  ),
  lines AS (
    SELECT it.variant_id, it.quantity,
           v.id AS v_id, v.is_active AS v_active, v.size AS v_size,
           p.id AS p_id, p.is_active AS p_active, p.garment_part,
           c.id AS c_id, c.is_active AS c_active, c.is_sized
    FROM it
    LEFT JOIN inventory_variants v ON v.id = it.variant_id
    LEFT JOIN inventory_products p ON p.id = v.product_id
    LEFT JOIN inventory_categories c ON c.id = p.category_id
  )
  SELECT
    EXISTS (
      SELECT 1 FROM lines l
      WHERE l.v_id IS NULL
         OR NOT l.v_active
         OR NOT l.p_active
         OR NOT l.c_active
         OR NOT EXISTS (SELECT 1 FROM slots s WHERE s.category_id = l.c_id)
         OR (v_order.edition_product_ids IS NOT NULL AND NOT (l.p_id = ANY (v_order.edition_product_ids)))
         OR (l.is_sized AND (
               l.garment_part IS NULL
               OR l.v_size IS DISTINCT FROM (CASE l.garment_part WHEN 'top' THEN v_order.size_upper ELSE v_order.size_lower END)
             ))
    )
    OR EXISTS (
      SELECT 1 FROM slots s
      WHERE s.quantity <> COALESCE((SELECT SUM(l.quantity) FROM lines l WHERE l.c_id = s.category_id), 0)
    )
  INTO v_invalid;

  IF v_invalid THEN
    RAISE EXCEPTION 'INVALID_ITEMS';
  END IF;

  -- Availability per variant (every active reservation counts) ...
  SELECT string_agg(it.variant_id::TEXT, ',' ORDER BY it.variant_id)
  INTO v_sold_out
  FROM (
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
  ) it
  LEFT JOIN inventory_variant_availability(NULL) a ON a.variant_id = it.variant_id
  WHERE COALESCE(a.available, 0) < it.quantity;

  -- ... and per category, with THIS order's hold-back excluded (other orders' stays)
  IF v_sold_out IS NULL THEN
    WITH it AS (
      SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
      FROM jsonb_array_elements(p_items) AS e
      GROUP BY 1
    ),
    requested AS (
      SELECT p.category_id, SUM(it.quantity) AS quantity
      FROM it
      JOIN inventory_variants v ON v.id = it.variant_id
      JOIN inventory_products p ON p.id = v.product_id
      GROUP BY p.category_id
    ),
    short AS (
      SELECT r.category_id
      FROM requested r
      LEFT JOIN inventory_category_availability(NULL, p_order_id) ca ON ca.category_id = r.category_id
      WHERE r.quantity > COALESCE(ca.available, 0)
    )
    SELECT string_agg(it.variant_id::TEXT, ',' ORDER BY it.variant_id)
    INTO v_sold_out
    FROM it
    JOIN inventory_variants v ON v.id = it.variant_id
    JOIN inventory_products p ON p.id = v.product_id
    WHERE p.category_id IN (SELECT s.category_id FROM short s);
  END IF;

  IF v_sold_out IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SOLD_OUT:' || v_sold_out;
  END IF;

  -- One item line per variant, with a snapshot of the product as it is now
  INSERT INTO order_items (
    order_id, variant_id, product_id, category_id,
    category_name, product_name, variant_label, size, colour_hex,
    quantity, source, added_by
  )
  SELECT
    p_order_id, v.id, p.id, c.id,
    c.name, p.name, v.label, v.size, v.colour_hex,
    it.quantity::INTEGER, 'staff', p_actor
  FROM (
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
  ) it
  JOIN inventory_variants v ON v.id = it.variant_id
  JOIN inventory_products p ON p.id = v.product_id
  JOIN inventory_categories c ON c.id = p.category_id;

  -- Take the stock, one movement per variant (fixed order); the staff member is the actor
  FOR v_item IN
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER)::INTEGER AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
    ORDER BY 1
  LOOP
    PERFORM record_inventory_movement(v_item.variant_id, -v_item.quantity, 'assignment', NULL, p_order_id, p_actor);
  END LOOP;

  RETURN QUERY
  SELECT oi.* FROM order_items oi
  WHERE oi.order_id = p_order_id
  ORDER BY oi.category_name, oi.product_name, oi.variant_label;
END;
$$;

COMMENT ON FUNCTION assign_order_items IS 'Staff fill the slots of an unassigned immediate-staff-pick order from stock, under the inventory lock and FOR SHARE locks on the contributing catalogue rows: item lines (source staff) and one assignment movement per variant, in one transaction. Raises NOT_ASSIGNABLE, INVALID_ITEMS or SOLD_OUT:<variant ids>; then nothing is written. The order''s own capacity hold-back is released by the items appearing.';

REVOKE ALL ON FUNCTION assign_order_items(UUID, JSONB, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION assign_order_items(UUID, JSONB, UUID) TO service_role;


-- ============================================================================
-- 4b. Storage buckets
-- ============================================================================

-- inventory-images: public bucket (5 MB; jpeg, png, webp) for product/variant photos.
-- Uploads go through a server route with the service role.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('inventory-images', 'inventory-images', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']);

CREATE POLICY "inventory_images_public_read"
  ON storage.objects FOR SELECT TO anon
  USING (bucket_id = 'inventory-images');

CREATE POLICY "inventory_images_auth_read"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'inventory-images');

CREATE POLICY "inventory_images_service_role"
  ON storage.objects FOR ALL TO service_role
  USING (bucket_id = 'inventory-images')
  WITH CHECK (bucket_id = 'inventory-images');

-- Save an order edit and its order_changes rows in one transaction.
-- Returns no row when the order is no longer pending/confirmed, was changed
-- since it was read, has (or is getting) a waybill for delivery edits, or the
-- thank-you personalization token no longer matches.
CREATE OR REPLACE FUNCTION apply_order_change(
  p_order_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_updates JSONB,
  p_changes JSONB,
  p_requires_no_shipment BOOLEAN DEFAULT false,
  p_personalization_token UUID DEFAULT NULL
)
RETURNS SETOF orders
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_row orders;
  v_new orders;
BEGIN
  SELECT * INTO v_row FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_row.status NOT IN ('pending', 'confirmed') THEN RETURN; END IF;
  IF v_row.updated_at IS DISTINCT FROM p_expected_updated_at THEN RETURN; END IF;
  IF p_requires_no_shipment AND (
    v_row.speedy_waybill_id IS NOT NULL
    OR (v_row.speedy_shipment_started_at IS NOT NULL
        AND v_row.speedy_shipment_started_at > NOW() - INTERVAL '15 minutes')
  ) THEN RETURN; END IF;
  IF p_personalization_token IS NOT NULL AND (
    v_row.personalization_token IS DISTINCT FROM p_personalization_token
    OR v_row.personalization_token_expires_at IS NULL
    OR v_row.personalization_token_expires_at < NOW()
  ) THEN RETURN; END IF;

  v_new := jsonb_populate_record(v_row, COALESCE(p_updates, '{}'::jsonb));

  UPDATE orders SET
    customer_first_name = v_new.customer_first_name,
    customer_last_name = v_new.customer_last_name,
    customer_phone = v_new.customer_phone,
    shipping_address = v_new.shipping_address,
    address_id = v_new.address_id,
    delivery_method = v_new.delivery_method,
    delivery_fee_eur = v_new.delivery_fee_eur,
    wants_personalization = v_new.wants_personalization,
    sports = v_new.sports,
    sport_other = v_new.sport_other,
    colors = v_new.colors,
    flavors = v_new.flavors,
    flavor_other = v_new.flavor_other,
    dietary = v_new.dietary,
    dietary_other = v_new.dietary_other,
    size_upper = v_new.size_upper,
    size_lower = v_new.size_lower,
    additional_notes = v_new.additional_notes,
    personalization_token = v_new.personalization_token,
    personalization_token_expires_at = v_new.personalization_token_expires_at
  WHERE id = p_order_id
  RETURNING * INTO v_new;

  INSERT INTO order_changes (
    order_id, change_type, lines, old_values, new_values,
    author_type, author_user_id, author_name, author_email, applied_to_subscription_id
  )
  SELECT
    p_order_id, c->>'change_type',
    COALESCE(c->'lines', '[]'::jsonb), COALESCE(c->'old_values', '{}'::jsonb), COALESCE(c->'new_values', '{}'::jsonb),
    c->>'author_type', NULLIF(c->>'author_user_id', '')::uuid, c->>'author_name', c->>'author_email',
    NULLIF(c->>'applied_to_subscription_id', '')::uuid
  FROM jsonb_array_elements(COALESCE(p_changes, '[]'::jsonb)) AS c;

  RETURN NEXT v_new;
END;
$$;

REVOKE EXECUTE ON FUNCTION apply_order_change(UUID, TIMESTAMPTZ, JSONB, JSONB, BOOLEAN, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION apply_order_change(UUID, TIMESTAMPTZ, JSONB, JSONB, BOOLEAN, UUID) TO service_role;

-- Update an order status and its history row under one row lock.
CREATE OR REPLACE FUNCTION transition_order_status(
  p_order_id UUID,
  p_new_status order_status,
  p_changed_by UUID,
  p_notes TEXT,
  p_expected_status order_status,
  p_require_no_shipment BOOLEAN
)
RETURNS SETOF orders
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_order orders;
  v_from_status order_status;
BEGIN
  SELECT * INTO v_order
  FROM orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN RETURN; END IF;

  v_from_status := v_order.status;
  IF p_expected_status IS NOT NULL AND v_from_status <> p_expected_status THEN RETURN; END IF;

  IF p_require_no_shipment AND (
    v_order.speedy_waybill_id IS NOT NULL
    OR (
      v_order.speedy_shipment_started_at IS NOT NULL
      AND v_order.speedy_shipment_started_at > NOW() - INTERVAL '15 minutes'
    )
  ) THEN RETURN; END IF;

  UPDATE orders
  SET status = p_new_status,
      shipped_at = CASE WHEN p_new_status = 'shipped' THEN NOW() ELSE shipped_at END
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO order_status_history (
    order_id, from_status, to_status, changed_by, notes
  ) VALUES (
    p_order_id, v_from_status, p_new_status, p_changed_by, p_notes
  );

  RETURN NEXT v_order;
END;
$$;

REVOKE EXECUTE ON FUNCTION transition_order_status(UUID, order_status, UUID, TEXT, order_status, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION transition_order_status(UUID, order_status, UUID, TEXT, order_status, BOOLEAN)
  TO service_role;


-- ============================================================================
-- 5. Seed Data (reference only - DO NOT run directly)
-- ============================================================================

-- Box types:
--   ('monthly-standard',         'Месечна - Стандартна',                    24.90, subscription, standard, monthly)
--   ('monthly-premium',          'Месечна - Премиум',                      34.90, subscription, premium,  monthly)
--   ('monthly-premium-monthly',  'Месечна - Премиум (всеки месец)',        34.90, subscription, premium,  monthly)
--   ('monthly-premium-seasonal', 'Месечна - Премиум (всеки 3 месеца)',     34.90, subscription, premium,  seasonal)
--   ('onetime-standard',         'Еднократна - Стандартна',                29.90, one-time,     standard)
--   ('onetime-premium',          'Еднократна - Премиум',                   39.90, one-time,     premium)

-- Promo codes:
--   FITFLOW10 - 10% discount
--   FITFLOW25 - 25% discount

-- Site config:
--   EUR_TO_BGN_RATE             = 1.9558
--   FREE_SHIPPING_THRESHOLD_EUR = 0
--   PREORDER_ENABLED            = false (deprecated)
--   ORDER_ENABLED               = true
--   SUBSCRIPTION_DELIVERY_DAY   = 5
--   FIRST_DELIVERY_DATE         = 2026-03-08
--   SUBSCRIPTION_ENABLED        = true
--   REVEALED_BOX_ENABLED        = false

-- Delivery cycles:
--   2026-03-08 - Март 2026 кутия (upcoming, first delivery)

-- Options: sports (7), colors (10), flavors (6), dietary (5), sizes (5)
-- See migration 20251228120002_create_options.sql for full seed data.
