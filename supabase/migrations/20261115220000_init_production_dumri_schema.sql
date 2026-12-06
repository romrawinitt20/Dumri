-- ============================================================================
-- DUm-Ri Production Database Schema & Migration Script
-- Project: DUm-Ri (yenzejmpdxbocgqpvogu) | Region: ap-southeast-1 (Singapore)
-- Fully synchronized with codebase TypeScript definitions and business rules
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Custom Types & Enums
-- ----------------------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role') THEN
    CREATE TYPE public.user_role AS ENUM ('customer', 'rider', 'merchant', 'admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_status') THEN
    CREATE TYPE public.user_status AS ENUM ('pending', 'active', 'suspended', 'banned');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'order_status') THEN
    CREATE TYPE public.order_status AS ENUM ('pending_payment', 'placed', 'merchant_accepted', 'merchant_rejected', 'preparing', 'ready_for_pickup', 'rider_assigned', 'picked_up', 'delivering', 'delivered', 'cancelled');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_method') THEN
    CREATE TYPE public.payment_method AS ENUM ('cash', 'transfer', 'promptpay', 'card');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_status') THEN
    CREATE TYPE public.payment_status AS ENUM ('unpaid', 'paid', 'refunded', 'failed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'assign_status') THEN
    CREATE TYPE public.assign_status AS ENUM ('offered', 'accepted', 'rejected', 'expired', 'cancelled');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'complaint_category') THEN
    CREATE TYPE public.complaint_category AS ENUM ('food_quality', 'late_delivery', 'wrong_order', 'rider_behavior', 'merchant_behavior', 'payment', 'app_bug', 'other');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'complaint_status') THEN
    CREATE TYPE public.complaint_status AS ENUM ('open', 'in_progress', 'resolved', 'rejected', 'closed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'notif_type') THEN
    CREATE TYPE public.notif_type AS ENUM ('order', 'payment', 'approval', 'promo', 'complaint', 'system');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'review_target') THEN
    CREATE TYPE public.review_target AS ENUM ('merchant', 'rider');
  END IF;
END $$;


-- ----------------------------------------------------------------------------
-- 2. Base Tables Creation (42 Tables)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.addresses (
  id BIGINT DEFAULT nextval('addresses_id_seq'::regclass) NOT NULL,
  user_id BIGINT NOT NULL,
  label varchar(40),
  address_text TEXT NOT NULL,
  detail varchar(255),
  contact_name varchar(120),
  contact_phone varchar(20),
  lat NUMERIC NOT NULL,
  lng NUMERIC NOT NULL,
  is_default BOOLEAN DEFAULT false NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.admin_access_audit (
  id BIGINT NOT NULL,
  actor_id BIGINT NOT NULL,
  target_user_id BIGINT NOT NULL,
  action TEXT NOT NULL,
  old_permissions JSONB,
  new_permissions JSONB,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id BIGINT DEFAULT nextval('admin_audit_logs_id_seq'::regclass) NOT NULL,
  admin_id BIGINT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id BIGINT,
  details TEXT,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_profiles (
  user_id BIGINT NOT NULL,
  admin_level varchar(20) DEFAULT 'staff'::character varying NOT NULL,
  permissions JSONB DEFAULT '{}'::jsonb NOT NULL,
  is_active BOOLEAN DEFAULT true NOT NULL
);

CREATE TABLE IF NOT EXISTS public.app_settings (
  key varchar(60) NOT NULL,
  value TEXT NOT NULL,
  description TEXT,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGINT DEFAULT nextval('audit_logs_id_seq'::regclass) NOT NULL,
  admin_id BIGINT NOT NULL,
  action varchar(80) NOT NULL,
  target_type varchar(40),
  target_id BIGINT,
  old_value JSONB,
  new_value JSONB,
  ip_address varchar(45),
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.company_expenses (
  id BIGINT NOT NULL,
  expense_date DATE NOT NULL,
  category TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  vendor TEXT,
  reference_no TEXT,
  note TEXT,
  status TEXT DEFAULT 'submitted'::text NOT NULL,
  created_by BIGINT NOT NULL,
  reviewed_by BIGINT,
  reviewed_at timestamptz,
  review_note TEXT,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.complaint_messages (
  id BIGINT DEFAULT nextval('complaint_messages_id_seq'::regclass) NOT NULL,
  complaint_id BIGINT NOT NULL,
  sender_id BIGINT NOT NULL,
  message TEXT NOT NULL,
  images text[] DEFAULT '{}'::text[] NOT NULL,
  is_internal BOOLEAN DEFAULT false NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.complaints (
  id BIGINT DEFAULT nextval('complaints_id_seq'::regclass) NOT NULL,
  ticket_code varchar(20) NOT NULL,
  order_id BIGINT,
  reporter_id BIGINT NOT NULL,
  against_id BIGINT,
  category public.complaint_category DEFAULT 'other'::complaint_category NOT NULL,
  subject varchar(200) NOT NULL,
  detail TEXT NOT NULL,
  images text[] DEFAULT '{}'::text[] NOT NULL,
  status public.complaint_status DEFAULT 'open'::complaint_status NOT NULL,
  priority SMALLINT DEFAULT 2 NOT NULL,
  assigned_to BIGINT,
  resolution TEXT,
  refund_amount NUMERIC DEFAULT 0 NOT NULL,
  resolved_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.customer_profiles (
  user_id BIGINT NOT NULL,
  total_orders INTEGER DEFAULT 0 NOT NULL,
  total_spent NUMERIC DEFAULT 0 NOT NULL,
  is_blacklisted BOOLEAN DEFAULT false NOT NULL,
  blacklist_note TEXT
);

CREATE TABLE IF NOT EXISTS public.gp_tiers (
  id BIGINT DEFAULT nextval('gp_tiers_id_seq'::regclass) NOT NULL,
  name varchar(60) NOT NULL,
  min_monthly_orders INTEGER DEFAULT 0 NOT NULL,
  gp_percent NUMERIC NOT NULL,
  is_active BOOLEAN DEFAULT true NOT NULL
);

CREATE TABLE IF NOT EXISTS public.menu_categories (
  id BIGINT DEFAULT nextval('menu_categories_id_seq'::regclass) NOT NULL,
  merchant_id BIGINT NOT NULL,
  name varchar(100) NOT NULL,
  sort_order INTEGER DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS public.menu_items (
  id BIGINT DEFAULT nextval('menu_items_id_seq'::regclass) NOT NULL,
  merchant_id BIGINT NOT NULL,
  category_id BIGINT,
  name varchar(150) NOT NULL,
  description TEXT,
  price NUMERIC NOT NULL,
  image_url TEXT,
  is_available BOOLEAN DEFAULT true NOT NULL,
  sort_order INTEGER DEFAULT 0 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.merchant_hours (
  id BIGINT DEFAULT nextval('merchant_hours_id_seq'::regclass) NOT NULL,
  merchant_id BIGINT NOT NULL,
  weekday SMALLINT NOT NULL,
  open_time time NOT NULL,
  close_time time NOT NULL
);

CREATE TABLE IF NOT EXISTS public.merchant_invoice_orders (
  id BIGINT NOT NULL,
  invoice_id BIGINT NOT NULL,
  order_id BIGINT NOT NULL,
  merchant_id BIGINT NOT NULL,
  order_subtotal NUMERIC NOT NULL,
  gp_percent NUMERIC NOT NULL,
  gp_amount NUMERIC NOT NULL,
  merchant_payout NUMERIC NOT NULL,
  delivered_at timestamptz NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.merchant_invoices (
  id BIGINT DEFAULT nextval('merchant_invoices_id_seq'::regclass) NOT NULL,
  merchant_id BIGINT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  total_orders INTEGER NOT NULL,
  total_sales NUMERIC NOT NULL,
  gp_amount NUMERIC NOT NULL,
  status varchar(20) DEFAULT 'unpaid'::character varying NOT NULL,
  paid_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  merchant_payout NUMERIC DEFAULT 0 NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  payout_reference TEXT,
  payout_note TEXT
);

CREATE TABLE IF NOT EXISTS public.merchant_profiles (
  user_id BIGINT NOT NULL,
  shop_name varchar(150) NOT NULL,
  shop_slug varchar(160) NOT NULL,
  category varchar(60),
  description TEXT,
  phone varchar(20) NOT NULL,
  address_text TEXT NOT NULL,
  lat NUMERIC NOT NULL,
  lng NUMERIC NOT NULL,
  zone_id BIGINT,
  gp_tier_id BIGINT,
  cover_url TEXT,
  is_open BOOLEAN DEFAULT false NOT NULL,
  is_verified BOOLEAN DEFAULT false NOT NULL,
  prep_time_min INTEGER DEFAULT 15 NOT NULL,
  rating_avg NUMERIC DEFAULT 5.00 NOT NULL,
  rating_count INTEGER DEFAULT 0 NOT NULL,
  bank_name varchar(60),
  bank_account varchar(30),
  approved_by BIGINT,
  approved_at timestamptz,
  storefront_image_url TEXT
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id BIGINT DEFAULT nextval('notifications_id_seq'::regclass) NOT NULL,
  user_id BIGINT NOT NULL,
  type public.notif_type DEFAULT 'system'::notif_type NOT NULL,
  title varchar(150) NOT NULL,
  body TEXT,
  data JSONB DEFAULT '{}'::jsonb NOT NULL,
  is_read BOOLEAN DEFAULT false NOT NULL,
  read_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.option_groups (
  id BIGINT DEFAULT nextval('option_groups_id_seq'::regclass) NOT NULL,
  item_id BIGINT NOT NULL,
  name varchar(100) NOT NULL,
  is_required BOOLEAN DEFAULT false NOT NULL,
  min_select INTEGER DEFAULT 0 NOT NULL,
  max_select INTEGER DEFAULT 1 NOT NULL
);

CREATE TABLE IF NOT EXISTS public.options (
  id BIGINT DEFAULT nextval('options_id_seq'::regclass) NOT NULL,
  group_id BIGINT NOT NULL,
  name varchar(100) NOT NULL,
  extra_price NUMERIC DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS public.order_assignments (
  id BIGINT DEFAULT nextval('order_assignments_id_seq'::regclass) NOT NULL,
  order_id BIGINT NOT NULL,
  rider_id BIGINT NOT NULL,
  status public.assign_status DEFAULT 'offered'::assign_status NOT NULL,
  offered_at timestamptz DEFAULT now() NOT NULL,
  responded_at timestamptz,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS public.order_item_options (
  id BIGINT DEFAULT nextval('order_item_options_id_seq'::regclass) NOT NULL,
  order_item_id BIGINT NOT NULL,
  option_name varchar(100) NOT NULL,
  extra_price NUMERIC DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS public.order_items (
  id BIGINT DEFAULT nextval('order_items_id_seq'::regclass) NOT NULL,
  order_id BIGINT NOT NULL,
  item_id BIGINT,
  item_name varchar(150) NOT NULL,
  unit_price NUMERIC NOT NULL,
  quantity INTEGER NOT NULL,
  line_total NUMERIC NOT NULL,
  note varchar(255)
);

CREATE TABLE IF NOT EXISTS public.order_status_history (
  id BIGINT DEFAULT nextval('order_status_history_id_seq'::regclass) NOT NULL,
  order_id BIGINT NOT NULL,
  from_status public.order_status,
  to_status public.order_status NOT NULL,
  changed_by BIGINT,
  note TEXT,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.orders (
  id BIGINT DEFAULT nextval('orders_id_seq'::regclass) NOT NULL,
  order_no varchar(20),
  customer_id BIGINT NOT NULL,
  merchant_id BIGINT NOT NULL,
  rider_id BIGINT,
  status public.order_status DEFAULT 'placed'::order_status NOT NULL,
  pickup_lat NUMERIC NOT NULL,
  pickup_lng NUMERIC NOT NULL,
  pickup_address TEXT NOT NULL,
  drop_lat NUMERIC NOT NULL,
  drop_lng NUMERIC NOT NULL,
  drop_address TEXT NOT NULL,
  drop_detail varchar(255),
  contact_phone varchar(20),
  distance_km NUMERIC NOT NULL,
  pricing_version INTEGER DEFAULT 1 NOT NULL,
  delivery_fee INTEGER NOT NULL,
  subtotal NUMERIC NOT NULL,
  platform_fee INTEGER DEFAULT 0 NOT NULL,
  total_amount NUMERIC NOT NULL,
  gp_percent NUMERIC DEFAULT 0 NOT NULL,
  gp_amount NUMERIC DEFAULT 0 NOT NULL,
  merchant_payout NUMERIC DEFAULT 0 NOT NULL,
  rider_payout INTEGER NOT NULL,
  payment_method public.payment_method DEFAULT 'cash'::payment_method NOT NULL,
  payment_status public.payment_status DEFAULT 'unpaid'::payment_status NOT NULL,
  note TEXT,
  cancel_reason TEXT,
  cancelled_by BIGINT,
  placed_at timestamptz DEFAULT now() NOT NULL,
  accepted_at timestamptz,
  ready_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  gp_excluded BOOLEAN DEFAULT false NOT NULL,
  gp_exclusion_reason TEXT,
  payment_plan TEXT DEFAULT 'full'::text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.payments (
  id BIGINT DEFAULT nextval('payments_id_seq'::regclass) NOT NULL,
  order_id BIGINT NOT NULL,
  method public.payment_method NOT NULL,
  amount NUMERIC NOT NULL,
  status TEXT DEFAULT 'pending'::text NOT NULL,
  slip_url TEXT,
  verified_by BIGINT,
  paid_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  payment_part TEXT DEFAULT 'full'::text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.platform_fee_rules (
  id BIGINT DEFAULT nextval('platform_fee_rules_id_seq'::regclass) NOT NULL,
  min_subtotal NUMERIC NOT NULL,
  max_subtotal NUMERIC,
  fee_amount INTEGER NOT NULL,
  is_active BOOLEAN DEFAULT true NOT NULL
);

CREATE TABLE IF NOT EXISTS public.platform_finance_setting_changes (
  id BIGINT NOT NULL,
  old_tax_reserve_percent NUMERIC,
  new_tax_reserve_percent NUMERIC,
  qualifying_orders_reprocessed INTEGER DEFAULT 0 NOT NULL,
  changed_by BIGINT,
  changed_at timestamptz DEFAULT now() NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS public.platform_finance_settings (
  id SMALLINT DEFAULT 1 NOT NULL,
  tax_reserve_percent NUMERIC,
  updated_at timestamptz DEFAULT now() NOT NULL,
  updated_by BIGINT
);

CREATE TABLE IF NOT EXISTS public.platform_financial_ledger (
  id BIGINT NOT NULL,
  order_id BIGINT,
  account_code TEXT NOT NULL,
  entry_type TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  description TEXT NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  created_by BIGINT
);

CREATE TABLE IF NOT EXISTS public.platform_order_financials (
  order_id BIGINT NOT NULL,
  gp_recorded NUMERIC DEFAULT 0 NOT NULL,
  wallet_recorded NUMERIC DEFAULT 0 NOT NULL,
  tax_reserve_recorded NUMERIC DEFAULT 0 NOT NULL,
  unallocated_recorded NUMERIC DEFAULT 0 NOT NULL,
  last_synced_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.pricing_tiers (
  id BIGINT DEFAULT nextval('pricing_tiers_id_seq'::regclass) NOT NULL,
  version INTEGER DEFAULT 1 NOT NULL,
  min_km NUMERIC NOT NULL,
  max_km NUMERIC,
  base_fare NUMERIC NOT NULL,
  base_at_km NUMERIC,
  per_km_rate NUMERIC DEFAULT 0 NOT NULL,
  is_active BOOLEAN DEFAULT true NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.refund_requests (
  id BIGINT NOT NULL,
  order_id BIGINT NOT NULL,
  payment_id BIGINT NOT NULL,
  customer_id BIGINT NOT NULL,
  amount NUMERIC NOT NULL,
  reason TEXT NOT NULL,
  status TEXT DEFAULT 'requested'::text NOT NULL,
  requested_at timestamptz DEFAULT now() NOT NULL,
  resolved_at timestamptz,
  resolved_by BIGINT,
  external_reference TEXT,
  admin_note TEXT
);

CREATE TABLE IF NOT EXISTS public.reviews (
  id BIGINT DEFAULT nextval('reviews_id_seq'::regclass) NOT NULL,
  order_id BIGINT NOT NULL,
  customer_id BIGINT NOT NULL,
  target_type public.review_target NOT NULL,
  target_id BIGINT NOT NULL,
  rating SMALLINT NOT NULL,
  comment TEXT,
  tags text[] DEFAULT '{}'::text[] NOT NULL,
  is_hidden BOOLEAN DEFAULT false NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.rider_bonus_orders (
  id BIGINT NOT NULL,
  bonus_period_id BIGINT NOT NULL,
  rider_id BIGINT NOT NULL,
  order_id BIGINT NOT NULL,
  delivered_at timestamptz NOT NULL,
  order_total NUMERIC NOT NULL,
  daily_order_number INTEGER NOT NULL,
  bonus_amount NUMERIC DEFAULT 0.50 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.rider_bonus_periods (
  id BIGINT NOT NULL,
  rider_id BIGINT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  qualifying_order_count INTEGER DEFAULT 0 NOT NULL,
  bonus_amount NUMERIC DEFAULT 0 NOT NULL,
  status TEXT DEFAULT 'draft'::text NOT NULL,
  paid_at timestamptz,
  payout_reference TEXT,
  payout_note TEXT,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  created_by BIGINT,
  paid_by BIGINT
);

CREATE TABLE IF NOT EXISTS public.rider_locations (
  id BIGINT DEFAULT nextval('rider_locations_id_seq'::regclass) NOT NULL,
  rider_id BIGINT NOT NULL,
  order_id BIGINT,
  lat NUMERIC NOT NULL,
  lng NUMERIC NOT NULL,
  recorded_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rider_profiles (
  user_id BIGINT NOT NULL,
  national_id varchar(20) NOT NULL,
  license_no varchar(30),
  vehicle_plate varchar(20) NOT NULL,
  vehicle_type varchar(20) DEFAULT 'motorcycle'::character varying NOT NULL,
  bank_name varchar(60),
  bank_account varchar(30),
  zone_id BIGINT,
  is_online BOOLEAN DEFAULT false NOT NULL,
  is_verified BOOLEAN DEFAULT false NOT NULL,
  rating_avg NUMERIC DEFAULT 5.00 NOT NULL,
  rating_count INTEGER DEFAULT 0 NOT NULL,
  completed_jobs INTEGER DEFAULT 0 NOT NULL,
  total_earned NUMERIC DEFAULT 0 NOT NULL,
  approved_by BIGINT,
  approved_at timestamptz,
  id_card varchar(20),
  zone varchar(50),
  vehicle_photo_url TEXT,
  id_card_photo_url TEXT,
  driver_license_photo_url TEXT,
  vehicle_model TEXT
);

CREATE TABLE IF NOT EXISTS public.rider_wallet_accounts (
  rider_id BIGINT NOT NULL,
  balance NUMERIC DEFAULT 0 NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.rider_wallet_transactions (
  id BIGINT NOT NULL,
  rider_id BIGINT NOT NULL,
  order_id BIGINT,
  transaction_type TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  balance_after NUMERIC NOT NULL,
  description TEXT NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  created_by BIGINT,
  external_reference TEXT
);

CREATE TABLE IF NOT EXISTS public.users (
  id BIGINT DEFAULT nextval('users_id_seq'::regclass) NOT NULL,
  phone varchar(20) NOT NULL,
  email varchar(120),
  password_hash varchar(255) DEFAULT ''::character varying NOT NULL,
  full_name varchar(120) NOT NULL,
  role public.user_role NOT NULL,
  status public.user_status DEFAULT 'pending'::user_status NOT NULL,
  avatar_url TEXT,
  last_login_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  auth_uid UUID
);

CREATE TABLE IF NOT EXISTS public.zones (
  id BIGINT DEFAULT nextval('zones_id_seq'::regclass) NOT NULL,
  name varchar(80) NOT NULL,
  center_lat NUMERIC,
  center_lng NUMERIC,
  is_active BOOLEAN DEFAULT true NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL
);


-- ----------------------------------------------------------------------------
-- 3. Constraints (Primary Keys, Foreign Keys, Unique, Check)
-- ----------------------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_access_audit_action_check') THEN
    ALTER TABLE admin_access_audit ADD CONSTRAINT admin_access_audit_action_check CHECK ((action = ANY (ARRAY['ADMIN_GRANTED'::text, 'ADMIN_PERMISSIONS_UPDATED'::text, 'ADMIN_REVOKED'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_note_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_note_check CHECK (((note IS NULL) OR (length(note) <= 2000)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_check CHECK ((((status = 'submitted'::text) AND (reviewed_by IS NULL) AND (reviewed_at IS NULL)) OR ((status = ANY (ARRAY['approved'::text, 'rejected'::text])) AND (reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL))));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_review_note_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_review_note_check CHECK (((review_note IS NULL) OR (length(review_note) <= 1000)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_reference_no_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_reference_no_check CHECK (((reference_no IS NULL) OR (length(reference_no) <= 200)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_vendor_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_vendor_check CHECK (((vendor IS NULL) OR (length(vendor) <= 200)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_status_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'approved'::text, 'rejected'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_amount_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_amount_check CHECK (((amount > (0)::numeric) AND (amount <= (100000000)::numeric)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_category_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_category_check CHECK (((length(btrim(category)) >= 2) AND (length(btrim(category)) <= 100)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_priority_check') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_priority_check CHECK (((priority >= 1) AND (priority <= 3)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_items_price_check') THEN
    ALTER TABLE menu_items ADD CONSTRAINT menu_items_price_check CHECK ((price >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_hours_weekday_check') THEN
    ALTER TABLE merchant_hours ADD CONSTRAINT merchant_hours_weekday_check CHECK (((weekday >= 0) AND (weekday <= 6)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_order_subtotal_check') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_order_subtotal_check CHECK ((order_subtotal >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_gp_amount_check') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_gp_amount_check CHECK ((gp_amount >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_merchant_payout_check') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_merchant_payout_check CHECK ((merchant_payout >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_gp_percent_check') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_gp_percent_check CHECK (((gp_percent >= (0)::numeric) AND (gp_percent <= (100)::numeric)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_quantity_check') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_quantity_check CHECK ((quantity > 0));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_subtotal_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_subtotal_check CHECK ((subtotal >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_distance_km_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_distance_km_check CHECK ((distance_km >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_delivery_fee_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_delivery_fee_check CHECK ((delivery_fee >= 0));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_payment_plan_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_payment_plan_check CHECK ((payment_plan = ANY (ARRAY['full'::text, 'deposit'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rider_full_payout') THEN
    ALTER TABLE orders ADD CONSTRAINT chk_rider_full_payout CHECK ((rider_payout = delivery_fee));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_payment_part_check') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_payment_part_check CHECK ((payment_part = ANY (ARRAY['full'::text, 'deposit'::text, 'balance'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_setting_cha_qualifying_orders_reprocesse_check') THEN
    ALTER TABLE platform_finance_setting_changes ADD CONSTRAINT platform_finance_setting_cha_qualifying_orders_reprocesse_check CHECK ((qualifying_orders_reprocessed >= 0));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_settings_tax_reserve_percent_check') THEN
    ALTER TABLE platform_finance_settings ADD CONSTRAINT platform_finance_settings_tax_reserve_percent_check CHECK (((tax_reserve_percent IS NULL) OR ((tax_reserve_percent >= (0)::numeric) AND (tax_reserve_percent <= (100)::numeric))));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_settings_id_check') THEN
    ALTER TABLE platform_finance_settings ADD CONSTRAINT platform_finance_settings_id_check CHECK ((id = 1));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_amount_check') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_amount_check CHECK ((amount <> (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_account_code_check') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_account_code_check CHECK ((account_code = ANY (ARRAY['platform_wallet'::text, 'tax_reserve'::text, 'gp_pending_allocation'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_entry_type_check') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_entry_type_check CHECK ((entry_type = ANY (ARRAY['gp_allocation'::text, 'gp_reversal'::text, 'allocation_adjustment'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_gp_recorded_check') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_gp_recorded_check CHECK ((gp_recorded >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_tax_reserve_recorded_check') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_tax_reserve_recorded_check CHECK ((tax_reserve_recorded >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_unallocated_recorded_check') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_unallocated_recorded_check CHECK ((unallocated_recorded >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_wallet_recorded_check') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_wallet_recorded_check CHECK ((wallet_recorded >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_reason_check') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_reason_check CHECK (((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 500)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_resolution_consistency') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_resolution_consistency CHECK ((((status = 'requested'::text) AND (resolved_at IS NULL) AND (resolved_by IS NULL) AND (external_reference IS NULL)) OR ((status = 'rejected'::text) AND (resolved_at IS NOT NULL) AND (resolved_by IS NOT NULL)) OR ((status = 'refunded'::text) AND (resolved_at IS NOT NULL) AND (resolved_by IS NOT NULL) AND (external_reference IS NOT NULL) AND (length(btrim(external_reference)) >= 5))));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_status_check') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'refunded'::text, 'rejected'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_amount_check') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_amount_check CHECK ((amount > (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_rating_check') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_order_total_check') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_order_total_check CHECK ((order_total >= (100)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_bonus_amount_check') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_bonus_amount_check CHECK ((bonus_amount = 0.50));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_daily_order_number_check') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_daily_order_number_check CHECK ((daily_order_number > 20));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_period_paid_fields') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_period_paid_fields CHECK ((((status = 'draft'::text) AND (paid_at IS NULL) AND (paid_by IS NULL)) OR ((status = 'paid'::text) AND (paid_at IS NOT NULL) AND (paid_by IS NOT NULL) AND (payout_reference IS NOT NULL))));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_bonus_amount_check') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_bonus_amount_check CHECK ((bonus_amount >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_status_check') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'paid'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_period_dates_valid') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_period_dates_valid CHECK ((period_end >= period_start));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_qualifying_order_count_check') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_qualifying_order_count_check CHECK ((qualifying_order_count >= 0));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_transaction_type_check') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_transaction_type_check CHECK ((transaction_type = ANY (ARRAY['cash_order_gp_debit'::text, 'manual_adjustment'::text, 'wallet_topup'::text, 'gp_reversal'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_amount_check') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_amount_check CHECK ((amount <> (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addresses_user_id_fkey') THEN
    ALTER TABLE addresses ADD CONSTRAINT addresses_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_access_audit_target_user_id_fkey') THEN
    ALTER TABLE admin_access_audit ADD CONSTRAINT admin_access_audit_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_access_audit_actor_id_fkey') THEN
    ALTER TABLE admin_access_audit ADD CONSTRAINT admin_access_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_audit_logs_admin_id_fkey') THEN
    ALTER TABLE admin_audit_logs ADD CONSTRAINT admin_audit_logs_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_profiles_user_id_fkey') THEN
    ALTER TABLE admin_profiles ADD CONSTRAINT admin_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_admin_id_fkey') THEN
    ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_reviewed_by_fkey') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_created_by_fkey') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaint_messages_sender_id_fkey') THEN
    ALTER TABLE complaint_messages ADD CONSTRAINT complaint_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaint_messages_complaint_id_fkey') THEN
    ALTER TABLE complaint_messages ADD CONSTRAINT complaint_messages_complaint_id_fkey FOREIGN KEY (complaint_id) REFERENCES complaints(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_reporter_id_fkey') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_against_id_fkey') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_against_id_fkey FOREIGN KEY (against_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_assigned_to_fkey') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_order_id_fkey') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_profiles_user_id_fkey') THEN
    ALTER TABLE customer_profiles ADD CONSTRAINT customer_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_categories_merchant_id_fkey') THEN
    ALTER TABLE menu_categories ADD CONSTRAINT menu_categories_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_items_merchant_id_fkey') THEN
    ALTER TABLE menu_items ADD CONSTRAINT menu_items_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_items_category_id_fkey') THEN
    ALTER TABLE menu_items ADD CONSTRAINT menu_items_category_id_fkey FOREIGN KEY (category_id) REFERENCES menu_categories(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_hours_merchant_id_fkey') THEN
    ALTER TABLE merchant_hours ADD CONSTRAINT merchant_hours_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_order_id_fkey') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_invoice_id_fkey') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES merchant_invoices(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_merchant_id_fkey') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoices_merchant_id_fkey') THEN
    ALTER TABLE merchant_invoices ADD CONSTRAINT merchant_invoices_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_user_id_fkey') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_approved_by_fkey') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_gp_tier_id_fkey') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_gp_tier_id_fkey FOREIGN KEY (gp_tier_id) REFERENCES gp_tiers(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_zone_id_fkey') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_user_id_fkey') THEN
    ALTER TABLE notifications ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'option_groups_item_id_fkey') THEN
    ALTER TABLE option_groups ADD CONSTRAINT option_groups_item_id_fkey FOREIGN KEY (item_id) REFERENCES menu_items(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'options_group_id_fkey') THEN
    ALTER TABLE options ADD CONSTRAINT options_group_id_fkey FOREIGN KEY (group_id) REFERENCES option_groups(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_assignments_order_id_fkey') THEN
    ALTER TABLE order_assignments ADD CONSTRAINT order_assignments_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_assignments_rider_id_fkey') THEN
    ALTER TABLE order_assignments ADD CONSTRAINT order_assignments_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_item_options_order_item_id_fkey') THEN
    ALTER TABLE order_item_options ADD CONSTRAINT order_item_options_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_item_id_fkey') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_item_id_fkey FOREIGN KEY (item_id) REFERENCES menu_items(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_order_id_fkey') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_status_history_changed_by_fkey') THEN
    ALTER TABLE order_status_history ADD CONSTRAINT order_status_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_status_history_order_id_fkey') THEN
    ALTER TABLE order_status_history ADD CONSTRAINT order_status_history_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_customer_id_fkey') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_cancelled_by_fkey') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_rider_id_fkey') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_merchant_id_fkey') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_verified_by_fkey') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_order_id_fkey') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_setting_changes_changed_by_fkey') THEN
    ALTER TABLE platform_finance_setting_changes ADD CONSTRAINT platform_finance_setting_changes_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_settings_updated_by_fkey') THEN
    ALTER TABLE platform_finance_settings ADD CONSTRAINT platform_finance_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_created_by_fkey') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_order_id_fkey') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_order_id_fkey') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_customer_id_fkey') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_order_id_fkey') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_resolved_by_fkey') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_payment_id_fkey') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_target_id_fkey') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_target_id_fkey FOREIGN KEY (target_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_order_id_fkey') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_customer_id_fkey') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_bonus_period_id_fkey') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_bonus_period_id_fkey FOREIGN KEY (bonus_period_id) REFERENCES rider_bonus_periods(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_rider_id_fkey') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_order_id_fkey') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_rider_id_fkey') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_paid_by_fkey') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_created_by_fkey') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_locations_rider_id_fkey') THEN
    ALTER TABLE rider_locations ADD CONSTRAINT rider_locations_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_locations_order_id_fkey') THEN
    ALTER TABLE rider_locations ADD CONSTRAINT rider_locations_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_profiles_approved_by_fkey') THEN
    ALTER TABLE rider_profiles ADD CONSTRAINT rider_profiles_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_profiles_user_id_fkey') THEN
    ALTER TABLE rider_profiles ADD CONSTRAINT rider_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_profiles_zone_id_fkey') THEN
    ALTER TABLE rider_profiles ADD CONSTRAINT rider_profiles_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_accounts_rider_id_fkey') THEN
    ALTER TABLE rider_wallet_accounts ADD CONSTRAINT rider_wallet_accounts_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_created_by_fkey') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_rider_id_fkey') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_order_id_fkey') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addresses_pkey') THEN
    ALTER TABLE addresses ADD CONSTRAINT addresses_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_access_audit_pkey') THEN
    ALTER TABLE admin_access_audit ADD CONSTRAINT admin_access_audit_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_audit_logs_pkey') THEN
    ALTER TABLE admin_audit_logs ADD CONSTRAINT admin_audit_logs_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_profiles_pkey') THEN
    ALTER TABLE admin_profiles ADD CONSTRAINT admin_profiles_pkey PRIMARY KEY (user_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_settings_pkey') THEN
    ALTER TABLE app_settings ADD CONSTRAINT app_settings_pkey PRIMARY KEY (key);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_pkey') THEN
    ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_pkey') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaint_messages_pkey') THEN
    ALTER TABLE complaint_messages ADD CONSTRAINT complaint_messages_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_pkey') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_profiles_pkey') THEN
    ALTER TABLE customer_profiles ADD CONSTRAINT customer_profiles_pkey PRIMARY KEY (user_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gp_tiers_pkey') THEN
    ALTER TABLE gp_tiers ADD CONSTRAINT gp_tiers_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_categories_pkey') THEN
    ALTER TABLE menu_categories ADD CONSTRAINT menu_categories_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_items_pkey') THEN
    ALTER TABLE menu_items ADD CONSTRAINT menu_items_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_hours_pkey') THEN
    ALTER TABLE merchant_hours ADD CONSTRAINT merchant_hours_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_pkey') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoices_pkey') THEN
    ALTER TABLE merchant_invoices ADD CONSTRAINT merchant_invoices_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_pkey') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_pkey PRIMARY KEY (user_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_pkey') THEN
    ALTER TABLE notifications ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'option_groups_pkey') THEN
    ALTER TABLE option_groups ADD CONSTRAINT option_groups_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'options_pkey') THEN
    ALTER TABLE options ADD CONSTRAINT options_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_assignments_pkey') THEN
    ALTER TABLE order_assignments ADD CONSTRAINT order_assignments_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_item_options_pkey') THEN
    ALTER TABLE order_item_options ADD CONSTRAINT order_item_options_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_pkey') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_status_history_pkey') THEN
    ALTER TABLE order_status_history ADD CONSTRAINT order_status_history_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_pkey') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_pkey') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_fee_rules_pkey') THEN
    ALTER TABLE platform_fee_rules ADD CONSTRAINT platform_fee_rules_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_setting_changes_pkey') THEN
    ALTER TABLE platform_finance_setting_changes ADD CONSTRAINT platform_finance_setting_changes_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_settings_pkey') THEN
    ALTER TABLE platform_finance_settings ADD CONSTRAINT platform_finance_settings_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_pkey') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_pkey') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_pkey PRIMARY KEY (order_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pricing_tiers_pkey') THEN
    ALTER TABLE pricing_tiers ADD CONSTRAINT pricing_tiers_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_pkey') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_pkey') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_pkey') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_pkey') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_locations_pkey') THEN
    ALTER TABLE rider_locations ADD CONSTRAINT rider_locations_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_profiles_pkey') THEN
    ALTER TABLE rider_profiles ADD CONSTRAINT rider_profiles_pkey PRIMARY KEY (user_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_accounts_pkey') THEN
    ALTER TABLE rider_wallet_accounts ADD CONSTRAINT rider_wallet_accounts_pkey PRIMARY KEY (rider_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_pkey') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_pkey') THEN
    ALTER TABLE users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zones_pkey') THEN
    ALTER TABLE zones ADD CONSTRAINT zones_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_ticket_code_key') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_ticket_code_key UNIQUE (ticket_code);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_order_id_key') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_order_id_key UNIQUE (order_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_shop_slug_key') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_shop_slug_key UNIQUE (shop_slug);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_order_no_key') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_order_no_key UNIQUE (order_no);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_order_id_target_type_key') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_order_id_target_type_key UNIQUE (order_id, target_type);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_order_id_key') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_order_id_key UNIQUE (order_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_rider_bonus_period') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT uq_rider_bonus_period UNIQUE (rider_id, period_start, period_end);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_profiles_national_id_key') THEN
    ALTER TABLE rider_profiles ADD CONSTRAINT rider_profiles_national_id_key UNIQUE (national_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_phone_key') THEN
    ALTER TABLE users ADD CONSTRAINT users_phone_key UNIQUE (phone);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_auth_uid_key') THEN
    ALTER TABLE users ADD CONSTRAINT users_auth_uid_key UNIQUE (auth_uid);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_email_key') THEN
    ALTER TABLE users ADD CONSTRAINT users_email_key UNIQUE (email);
  END IF;
END $$;


-- ----------------------------------------------------------------------------
-- 4. Indexes
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_addresses_user ON public.addresses USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_admin_access_audit_actor_id ON public.admin_access_audit USING btree (actor_id);
CREATE INDEX IF NOT EXISTS idx_admin_access_audit_target_user_id ON public.admin_access_audit USING btree (target_user_id);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_admin_id ON public.admin_audit_logs USING btree (admin_id);
CREATE INDEX IF NOT EXISTS idx_audit_time ON public.admin_audit_logs USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_admin_id ON public.audit_logs USING btree (admin_id);
CREATE INDEX IF NOT EXISTS idx_company_expenses_created_by ON public.company_expenses USING btree (created_by);
CREATE INDEX IF NOT EXISTS idx_company_expenses_date_status ON public.company_expenses USING btree (expense_date, status);
CREATE INDEX IF NOT EXISTS idx_company_expenses_reviewed_by ON public.company_expenses USING btree (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_cmsg_complaint ON public.complaint_messages USING btree (complaint_id, created_at);
CREATE INDEX IF NOT EXISTS idx_complaint_messages_sender_id ON public.complaint_messages USING btree (sender_id);
CREATE UNIQUE INDEX IF NOT EXISTS complaints_ticket_code_key ON public.complaints USING btree (ticket_code);
CREATE INDEX IF NOT EXISTS idx_complaints_against_id ON public.complaints USING btree (against_id);
CREATE INDEX IF NOT EXISTS idx_complaints_assigned_to ON public.complaints USING btree (assigned_to);
CREATE INDEX IF NOT EXISTS idx_complaints_order_id ON public.complaints USING btree (order_id);
CREATE INDEX IF NOT EXISTS idx_complaints_reporter ON public.complaints USING btree (reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON public.complaints USING btree (status, priority, created_at);
CREATE INDEX IF NOT EXISTS idx_menu_categories_merchant_sort ON public.menu_categories USING btree (merchant_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_menu_items_category_id ON public.menu_items USING btree (category_id);
CREATE INDEX IF NOT EXISTS idx_menu_merchant ON public.menu_items USING btree (merchant_id, is_available);
CREATE INDEX IF NOT EXISTS idx_merchant_hours_merchant_weekday ON public.merchant_hours USING btree (merchant_id, weekday);
CREATE INDEX IF NOT EXISTS idx_merchant_invoice_orders_invoice ON public.merchant_invoice_orders USING btree (invoice_id);
CREATE INDEX IF NOT EXISTS idx_merchant_invoice_orders_merchant_delivered ON public.merchant_invoice_orders USING btree (merchant_id, delivered_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS merchant_invoice_orders_order_id_key ON public.merchant_invoice_orders USING btree (order_id);
CREATE INDEX IF NOT EXISTS idx_merchant_invoices_merchant_period ON public.merchant_invoices USING btree (merchant_id, period_start DESC, period_end DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_merchant_invoice_period ON public.merchant_invoices USING btree (merchant_id, period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_merchant_geo ON public.merchant_profiles USING btree (lat, lng);
CREATE INDEX IF NOT EXISTS idx_merchant_open ON public.merchant_profiles USING btree (is_open, is_verified);
CREATE INDEX IF NOT EXISTS idx_merchant_profiles_approved_by ON public.merchant_profiles USING btree (approved_by);
CREATE INDEX IF NOT EXISTS idx_merchant_profiles_gp_tier_id ON public.merchant_profiles USING btree (gp_tier_id);
CREATE INDEX IF NOT EXISTS idx_merchant_profiles_zone_id ON public.merchant_profiles USING btree (zone_id);
CREATE UNIQUE INDEX IF NOT EXISTS merchant_profiles_shop_slug_key ON public.merchant_profiles USING btree (shop_slug);
CREATE INDEX IF NOT EXISTS idx_notif_user_unread ON public.notifications USING btree (user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_option_groups_item ON public.option_groups USING btree (item_id);
CREATE INDEX IF NOT EXISTS idx_options_group ON public.options USING btree (group_id);
CREATE INDEX IF NOT EXISTS idx_order_assignments_rider_status ON public.order_assignments USING btree (rider_id, status, offered_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_assign ON public.order_assignments USING btree (order_id) WHERE (status = 'accepted'::assign_status);
CREATE INDEX IF NOT EXISTS idx_order_item_options_item ON public.order_item_options USING btree (order_item_id);
CREATE INDEX IF NOT EXISTS idx_order_items ON public.order_items USING btree (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_item_id ON public.order_items USING btree (item_id);
CREATE INDEX IF NOT EXISTS idx_order_status_history_changed_by ON public.order_status_history USING btree (changed_by);
CREATE INDEX IF NOT EXISTS idx_order_status_history_order_time ON public.order_status_history USING btree (order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_cancelled_by ON public.orders USING btree (cancelled_by);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON public.orders USING btree (customer_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_gp_qualifying_month ON public.orders USING btree (merchant_id, delivered_at) WHERE ((status = 'delivered'::order_status) AND (payment_status = 'paid'::payment_status) AND (gp_excluded = false));
CREATE INDEX IF NOT EXISTS idx_orders_merchant ON public.orders USING btree (merchant_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_ready_queue ON public.orders USING btree (ready_at, id) WHERE ((status = 'ready_for_pickup'::order_status) AND (rider_id IS NULL));
CREATE INDEX IF NOT EXISTS idx_orders_rider ON public.orders USING btree (rider_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders USING btree (status);
CREATE UNIQUE INDEX IF NOT EXISTS orders_order_no_key ON public.orders USING btree (order_no);
CREATE INDEX IF NOT EXISTS idx_payments_order_status ON public.payments USING btree (order_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_verified_by ON public.payments USING btree (verified_by);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_one_active_per_order_part ON public.payments USING btree (order_id, payment_part) WHERE (status = ANY (ARRAY['pending'::text, 'paid'::text]));
CREATE INDEX IF NOT EXISTS idx_platform_finance_setting_changes_changed_by ON public.platform_finance_setting_changes USING btree (changed_by);
CREATE INDEX IF NOT EXISTS idx_platform_finance_settings_updated_by ON public.platform_finance_settings USING btree (updated_by);
CREATE INDEX IF NOT EXISTS idx_platform_ledger_account_created ON public.platform_financial_ledger USING btree (account_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_ledger_created_by ON public.platform_financial_ledger USING btree (created_by);
CREATE INDEX IF NOT EXISTS idx_platform_ledger_order_created ON public.platform_financial_ledger USING btree (order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refund_requests_customer_id ON public.refund_requests USING btree (customer_id);
CREATE INDEX IF NOT EXISTS idx_refund_requests_payment_id ON public.refund_requests USING btree (payment_id);
CREATE INDEX IF NOT EXISTS idx_refund_requests_resolved_by ON public.refund_requests USING btree (resolved_by);
CREATE UNIQUE INDEX IF NOT EXISTS uq_refund_request_per_order ON public.refund_requests USING btree (order_id) WHERE (status <> 'rejected'::text);
CREATE UNIQUE INDEX IF NOT EXISTS uq_refund_requests_one_open_per_order ON public.refund_requests USING btree (order_id) WHERE (status = 'requested'::text);
CREATE INDEX IF NOT EXISTS idx_reviews_customer_id ON public.reviews USING btree (customer_id);
CREATE INDEX IF NOT EXISTS idx_reviews_order ON public.reviews USING btree (order_id);
CREATE INDEX IF NOT EXISTS idx_reviews_target ON public.reviews USING btree (target_type, target_id, is_hidden);
CREATE INDEX IF NOT EXISTS idx_reviews_target_id ON public.reviews USING btree (target_id);
CREATE UNIQUE INDEX IF NOT EXISTS reviews_order_id_target_type_key ON public.reviews USING btree (order_id, target_type);
CREATE INDEX IF NOT EXISTS idx_rider_bonus_orders_period ON public.rider_bonus_orders USING btree (bonus_period_id);
CREATE INDEX IF NOT EXISTS idx_rider_bonus_orders_rider_delivered ON public.rider_bonus_orders USING btree (rider_id, delivered_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS rider_bonus_orders_order_id_key ON public.rider_bonus_orders USING btree (order_id);
CREATE INDEX IF NOT EXISTS idx_rider_bonus_periods_created_by ON public.rider_bonus_periods USING btree (created_by);
CREATE INDEX IF NOT EXISTS idx_rider_bonus_periods_paid_by ON public.rider_bonus_periods USING btree (paid_by);
CREATE INDEX IF NOT EXISTS idx_rider_bonus_periods_rider_status ON public.rider_bonus_periods USING btree (rider_id, status, period_start DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rider_bonus_period ON public.rider_bonus_periods USING btree (rider_id, period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_rider_loc_order ON public.rider_locations USING btree (order_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_rider_loc_rider ON public.rider_locations USING btree (rider_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_rider_online ON public.rider_profiles USING btree (is_online, is_verified);
CREATE INDEX IF NOT EXISTS idx_rider_profiles_approved_by ON public.rider_profiles USING btree (approved_by);
CREATE INDEX IF NOT EXISTS idx_rider_profiles_zone_id ON public.rider_profiles USING btree (zone_id);
CREATE UNIQUE INDEX IF NOT EXISTS rider_profiles_national_id_key ON public.rider_profiles USING btree (national_id);
CREATE INDEX IF NOT EXISTS idx_rider_wallet_transactions_created_by ON public.rider_wallet_transactions USING btree (created_by);
CREATE INDEX IF NOT EXISTS idx_rider_wallet_transactions_rider_created ON public.rider_wallet_transactions USING btree (rider_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rider_wallet_cash_gp_per_order ON public.rider_wallet_transactions USING btree (order_id) WHERE ((order_id IS NOT NULL) AND (transaction_type = 'cash_order_gp_debit'::text));
CREATE UNIQUE INDEX IF NOT EXISTS uq_rider_wallet_topup_reference ON public.rider_wallet_transactions USING btree (external_reference) WHERE ((transaction_type = 'wallet_topup'::text) AND (external_reference IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_users_auth_uid ON public.users USING btree (auth_uid);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON public.users USING btree (role, status);
CREATE UNIQUE INDEX IF NOT EXISTS users_auth_uid_key ON public.users USING btree (auth_uid);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON public.users USING btree (email);
CREATE UNIQUE INDEX IF NOT EXISTS users_phone_key ON public.users USING btree (phone);

-- ----------------------------------------------------------------------------
-- 5. Functions & Procedures (106 Functions)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_accounting_expense_category_summary(p_period_start date, p_period_end date)
 RETURNS TABLE(category text, approved_total numeric, pending_total numeric, rejected_total numeric, item_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start
     OR p_period_end - p_period_start > 366 THEN
    RAISE EXCEPTION 'ช่วงวันที่ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT e.category,
    COALESCE(sum(e.amount) FILTER (WHERE e.status='approved'),0)::numeric,
    COALESCE(sum(e.amount) FILTER (WHERE e.status='submitted'),0)::numeric,
    COALESCE(sum(e.amount) FILTER (WHERE e.status='rejected'),0)::numeric,
    count(*)::bigint
  FROM public.company_expenses e
  WHERE e.expense_date BETWEEN p_period_start AND p_period_end
  GROUP BY e.category
  ORDER BY e.category;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_expenses(p_period_start date, p_period_end date, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 200)
 RETURNS TABLE(expense_id bigint, expense_date date, category text, amount numeric, vendor text, reference_no text, note text, status text, created_by bigint, created_by_name character varying, reviewed_by bigint, reviewed_by_name character varying, reviewed_at timestamp with time zone, review_note text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start
     OR p_period_end - p_period_start > 366 THEN
    RAISE EXCEPTION 'ช่วงวันที่ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('submitted','approved','rejected') THEN
    RAISE EXCEPTION 'สถานะรายจ่ายไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'limit ต้องอยู่ระหว่าง 1 ถึง 500' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT e.id,e.expense_date,e.category,e.amount,e.vendor,e.reference_no,e.note,e.status,
         e.created_by,creator.full_name,e.reviewed_by,reviewer.full_name,e.reviewed_at,e.review_note,e.created_at
  FROM public.company_expenses e
  JOIN public.users creator ON creator.id=e.created_by
  LEFT JOIN public.users reviewer ON reviewer.id=e.reviewed_by
  WHERE e.expense_date BETWEEN p_period_start AND p_period_end
    AND (p_status IS NULL OR e.status=p_status)
  ORDER BY e.expense_date DESC,e.id DESC LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_export_orders(p_period_start date, p_period_end date, p_limit integer DEFAULT 5000)
 RETURNS TABLE(order_no character varying, delivered_local timestamp without time zone, merchant_name character varying, payment_method text, subtotal numeric, delivery_fee numeric, platform_fee numeric, customer_total numeric, gp_percent numeric, gp_amount numeric, merchant_payout numeric, rider_payout numeric, tax_reserve_recorded numeric, platform_wallet_recorded numeric, gp_excluded boolean, gp_exclusion_reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start
     OR p_period_end - p_period_start > 366 THEN
    RAISE EXCEPTION 'ช่วงวันที่ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 5000 THEN
    RAISE EXCEPTION 'จำนวนแถวต้องอยู่ระหว่าง 1 ถึง 5000' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT o.order_no,
    o.delivered_at AT TIME ZONE 'Asia/Bangkok',
    m.shop_name,
    o.payment_method::text,
    o.subtotal,
    o.delivery_fee::numeric,
    o.platform_fee::numeric,
    o.total_amount,
    o.gp_percent,
    o.gp_amount,
    o.merchant_payout,
    o.rider_payout::numeric,
    COALESCE(f.tax_reserve_recorded,0),
    COALESCE(f.wallet_recorded,0),
    COALESCE(o.gp_excluded,false),
    o.gp_exclusion_reason
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id=o.merchant_id
  LEFT JOIN public.platform_order_financials f ON f.order_id=o.id
  WHERE o.delivered_at >= (p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND o.delivered_at < ((p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND o.status='delivered'::public.order_status
    AND o.payment_status='paid'::public.payment_status
  ORDER BY o.delivered_at,o.id
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_monthly_summary(p_year integer)
 RETURNS TABLE(report_year integer, report_month integer, month_start date, month_end date, delivered_orders bigint, gross_food_sales numeric, platform_fee_revenue numeric, gp_revenue_gross numeric, gp_reversals numeric, gp_revenue_net numeric, approved_expenses numeric, pending_expenses numeric, estimated_operating_result numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_year IS NULL OR p_year < 2000 OR p_year > 2200 THEN
    RAISE EXCEPTION 'ปีที่ระบุต้องอยู่ระหว่าง 2000 ถึง 2200' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT p_year, extract(month from d)::integer, d::date, (d + interval '1 month - 1 day')::date,
         r.delivered_orders,r.gross_food_sales,r.platform_fee_revenue,r.gp_revenue_gross,
         r.gp_reversals,r.gp_revenue_net,r.approved_expenses,r.pending_expenses,r.estimated_operating_result
  FROM generate_series(make_date(p_year,1,1)::timestamp,make_date(p_year,12,1)::timestamp,interval '1 month') d
  CROSS JOIN LATERAL public.fn_admin_accounting_report(d::date,(d + interval '1 month - 1 day')::date) r
  ORDER BY extract(month from d);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_report(p_period_start date, p_period_end date)
 RETURNS TABLE(period_start date, period_end date, delivered_orders bigint, gross_food_sales numeric, platform_fee_revenue numeric, gp_revenue_gross numeric, gp_reversals numeric, gp_revenue_net numeric, approved_expenses numeric, pending_expenses numeric, estimated_operating_result numeric, tax_reserve_percent numeric, tax_reserve_allocated numeric, platform_wallet_allocated numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start
     OR p_period_end - p_period_start > 366 THEN
    RAISE EXCEPTION 'กรุณาระบุช่วงวันที่ถูกต้อง ไม่เกิน 367 วัน' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH order_rev AS (
    SELECT
      count(*)::bigint AS order_count,
      COALESCE(sum(o.subtotal),0)::numeric AS food_sales,
      COALESCE(sum(o.platform_fee),0)::numeric AS platform_fees,
      COALESCE(sum(o.gp_amount),0)::numeric AS gp_gross
    FROM public.orders o
    WHERE o.delivered_at >= (p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND o.delivered_at < ((p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND o.status = 'delivered'::public.order_status
      AND o.payment_status = 'paid'::public.payment_status
      AND COALESCE(o.gp_excluded,false) = false
  ),
  ledger_rev AS (
    SELECT
      COALESCE(sum(CASE WHEN l.entry_type='gp_reversal' THEN abs(l.amount) ELSE 0 END),0)::numeric AS reversals,
      COALESCE(sum(CASE WHEN l.account_code='tax_reserve' AND l.entry_type='gp_allocation' THEN l.amount ELSE 0 END),0)::numeric AS tax_allocated,
      COALESCE(sum(CASE WHEN l.account_code='platform_wallet' AND l.entry_type='gp_allocation' THEN l.amount ELSE 0 END),0)::numeric AS wallet_allocated
    FROM public.platform_financial_ledger l
    WHERE l.created_at >= (p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND l.created_at < ((p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')
  ),
  expense_totals AS (
    SELECT
      COALESCE(sum(e.amount) FILTER (WHERE e.status='approved'),0)::numeric AS approved_total,
      COALESCE(sum(e.amount) FILTER (WHERE e.status='submitted'),0)::numeric AS pending_total
    FROM public.company_expenses e
    WHERE e.expense_date BETWEEN p_period_start AND p_period_end
  ),
  setting AS (
    SELECT tax_reserve_percent FROM public.platform_finance_settings WHERE id=1
  )
  SELECT
    p_period_start,p_period_end,r.order_count,r.food_sales,r.platform_fees,r.gp_gross,
    l.reversals,(r.gp_gross-l.reversals)::numeric,
    e.approved_total,e.pending_total,
    (r.platform_fees+r.gp_gross-l.reversals-e.approved_total)::numeric,
    s.tax_reserve_percent,l.tax_allocated,l.wallet_allocated
  FROM order_rev r CROSS JOIN ledger_rev l CROSS JOIN expense_totals e CROSS JOIN setting s;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_yearly_summary(p_year integer)
 RETURNS TABLE(report_year integer, delivered_orders bigint, gross_food_sales numeric, platform_fee_revenue numeric, gp_revenue_gross numeric, gp_reversals numeric, gp_revenue_net numeric, approved_expenses numeric, pending_expenses numeric, estimated_operating_result numeric, tax_reserve_percent numeric, tax_reserve_allocated numeric, platform_wallet_allocated numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_year IS NULL OR p_year < 2000 OR p_year > 2200 THEN
    RAISE EXCEPTION 'ปีที่ระบุต้องอยู่ระหว่าง 2000 ถึง 2200' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT p_year,r.delivered_orders,r.gross_food_sales,r.platform_fee_revenue,
         r.gp_revenue_gross,r.gp_reversals,r.gp_revenue_net,r.approved_expenses,
         r.pending_expenses,r.estimated_operating_result,r.tax_reserve_percent,
         r.tax_reserve_allocated,r.platform_wallet_allocated
  FROM public.fn_admin_accounting_report(make_date(p_year,1,1),make_date(p_year,12,31)) r;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_adjust_rider_wallet(p_rider_id bigint, p_amount numeric, p_reason text)
 RETURNS TABLE(rider_id bigint, balance numeric, transaction_id bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_balance numeric(12,2);
  v_tx_id bigint;
  v_reason text := btrim(COALESCE(p_reason,''));
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_rider_id IS NULL OR p_amount IS NULL OR p_amount = 0 OR abs(p_amount) > 100000 THEN
    RAISE EXCEPTION 'invalid wallet adjustment' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 8 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'เหตุผลต้องมีความยาว 8 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.rider_profiles rp
    JOIN public.users u ON u.id = rp.user_id
    WHERE rp.user_id = p_rider_id AND u.role = 'rider'::public.user_role
  ) THEN
    RAISE EXCEPTION 'ไม่พบไรเดอร์';
  END IF;

  INSERT INTO public.rider_wallet_accounts(rider_id,balance)
  VALUES (p_rider_id,0)
  ON CONFLICT (rider_id) DO NOTHING;

  SELECT a.balance INTO v_balance
  FROM public.rider_wallet_accounts a
  WHERE a.rider_id = p_rider_id
  FOR UPDATE;

  UPDATE public.rider_wallet_accounts
  SET balance = balance + ROUND(p_amount,2), updated_at = now()
  WHERE rider_wallet_accounts.rider_id = p_rider_id
  RETURNING rider_wallet_accounts.balance INTO v_balance;

  INSERT INTO public.rider_wallet_transactions(
    rider_id, order_id, transaction_type, amount, balance_after, description, created_by
  )
  VALUES (
    p_rider_id, NULL, 'manual_adjustment', ROUND(p_amount,2), v_balance, v_reason, v_me
  )
  RETURNING id INTO v_tx_id;

  RETURN QUERY SELECT p_rider_id, v_balance, v_tx_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_assign_rider(p_order_id bigint, p_rider_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
      BEGIN
        IF NOT fn_is_admin() THEN
          RAISE EXCEPTION 'ACCESS_DENIED: ฟังก์ชันนี้สำหรับแอดมินเท่านั้น';
        END IF;
        PERFORM public.fn_admin_assign_rider_raw(p_order_id, p_rider_id);
      END; $function$;

CREATE OR REPLACE FUNCTION public.fn_admin_assign_rider_raw(p_order_id bigint, p_rider_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_assert_admin(); v_busy INT;
BEGIN
  SELECT COUNT(*) INTO v_busy FROM orders
   WHERE rider_id = p_rider_id AND status IN ('rider_assigned','picked_up','delivering');
  IF v_busy > 0 THEN RAISE EXCEPTION 'ไรเดอร์รายนี้มีงานค้างอยู่'; END IF;

  UPDATE orders SET rider_id = p_rider_id, status = 'rider_assigned'
   WHERE id = p_order_id AND status = 'ready_for_pickup';
  IF NOT FOUND THEN RAISE EXCEPTION 'ออเดอร์นี้ไม่อยู่ในสถานะรอไรเดอร์'; END IF;

  INSERT INTO notifications (user_id, title, body, order_id)
  VALUES (p_rider_id, 'ได้รับมอบหมายงานใหม่', 'แอดมินจ่ายงานให้คุณ กรุณาตรวจสอบหน้างานปัจจุบัน', p_order_id);

  PERFORM fn_log('ASSIGN_RIDER','order',p_order_id,'จ่ายงานให้ไรเดอร์ ID ' || p_rider_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_cancel_order(p_order_id bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('orders.cancel');
  v_o public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason,''));
BEGIN
  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิก 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.status IN ('delivered'::public.order_status,'cancelled'::public.order_status) THEN
    RAISE EXCEPTION 'ออเดอร์ส่งสำเร็จหรือถูกยกเลิกแล้ว ไม่สามารถยกเลิกซ้ำได้';
  END IF;
  IF v_o.payment_status = 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์ชำระเงินแล้ว ห้ามยกเลิกโดยตรง ต้องมีขั้นตอนคืนเงินที่ตรวจสอบได้ก่อน';
  END IF;
  UPDATE public.orders SET status='cancelled'::public.order_status,cancel_reason=v_reason,
    cancelled_by=v_me,cancelled_at=now() WHERE id=p_order_id;
  UPDATE public.payments SET status='rejected',paid_at=NULL WHERE order_id=p_order_id AND status='pending';
  INSERT INTO public.notifications(user_id,title,body,order_id)
  SELECT uid,'ออเดอร์ถูกยกเลิกโดยผู้ดูแลระบบ','เหตุผล: '||v_reason,p_order_id
  FROM unnest(ARRAY[v_o.customer_id,v_o.merchant_id,v_o.rider_id]) AS uid
  WHERE uid IS NOT NULL;
  PERFORM public.fn_log('CANCEL_ORDER','order',p_order_id,COALESCE(v_o.order_no,p_order_id::text)||' : '||v_reason);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_chart(p_days integer DEFAULT 7)
 RETURNS TABLE(d date, orders integer, gmv numeric, revenue numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin();
  RETURN QUERY
  SELECT g.day::date, COUNT(o.id)::integer,
         COALESCE(SUM(o.total_amount),0), COALESCE(SUM(o.platform_fee + o.gp_amount),0)
  FROM generate_series(
    CURRENT_DATE - (GREATEST(1,LEAST(COALESCE(p_days,7),90)) - 1),
    CURRENT_DATE, interval '1 day'
  ) AS g(day)
  LEFT JOIN public.orders o
    ON (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date = g.day::date
   AND o.status = 'delivered'
  GROUP BY g.day ORDER BY g.day;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_complaint_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v JSONB;
BEGIN
  IF NOT fn_is_admin() THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
  SELECT jsonb_build_object(
    'open',        COUNT(*) FILTER (WHERE status = 'open'),
    'in_progress', COUNT(*) FILTER (WHERE status = 'in_progress'),
    'resolved',    COUNT(*) FILTER (WHERE status = 'resolved'),
    'rejected',    COUNT(*) FILTER (WHERE status = 'rejected'),
    'closed',      COUNT(*) FILTER (WHERE status = 'closed'),
    'urgent',      COUNT(*) FILTER (WHERE priority = 1 AND status IN ('open','in_progress')),
    'today',       COUNT(*) FILTER (WHERE created_at >= date_trunc('day', now())),
    'refund_total',COALESCE(SUM(refund_amount), 0)
  ) INTO v FROM complaints;
  RETURN v;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_admin_complaints(p_status complaint_status DEFAULT NULL::complaint_status)
 RETURNS TABLE(id bigint, ticket_code character varying, subject character varying, category complaint_category, status complaint_status, priority smallint, reporter_name character varying, order_id bigint, created_at timestamp with time zone, msg_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT fn_is_admin() THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
  RETURN QUERY
    SELECT c.id, c.ticket_code, c.subject, c.category, c.status, c.priority,
           u.full_name, c.order_id, c.created_at,
           (SELECT COUNT(*)::INT FROM complaint_messages m WHERE m.complaint_id = c.id)
    FROM complaints c
    JOIN users u ON u.id = c.reporter_id
    WHERE (p_status IS NULL OR c.status = p_status)
    ORDER BY c.priority ASC, c.created_at DESC;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_admin_financial_reconciliation()
 RETURNS TABLE(check_name text, expected_amount numeric, recorded_amount numeric, difference numeric, check_status text, details text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin();
BEGIN
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH platform_ledger AS (
    SELECT
      COALESCE(SUM(amount) FILTER (WHERE account_code='platform_wallet'),0)::numeric AS wallet,
      COALESCE(SUM(amount) FILTER (WHERE account_code='tax_reserve'),0)::numeric AS tax,
      COALESCE(SUM(amount) FILTER (WHERE account_code='gp_pending_allocation'),0)::numeric AS pending
    FROM public.platform_financial_ledger
  ),
  financial_snapshots AS (
    SELECT
      COALESCE(SUM(wallet_recorded),0)::numeric AS wallet,
      COALESCE(SUM(tax_reserve_recorded),0)::numeric AS tax,
      COALESCE(SUM(unallocated_recorded),0)::numeric AS pending,
      COALESCE(SUM(gp_recorded),0)::numeric AS gp
    FROM public.platform_order_financials
  ),
  qualifying_orders AS (
    SELECT COALESCE(SUM(GREATEST(ROUND(gp_amount,2),0)),0)::numeric AS gp
    FROM public.orders
    WHERE status='delivered'::public.order_status
      AND payment_status='paid'::public.payment_status
      AND gp_excluded=false
  ),
  rider_wallets AS (
    SELECT COALESCE(SUM(balance),0)::numeric AS balance
    FROM public.rider_wallet_accounts
  ),
  rider_transactions AS (
    SELECT COALESCE(SUM(amount),0)::numeric AS balance
    FROM public.rider_wallet_transactions
  ),
  duplicate_cash_debits AS (
    SELECT COUNT(*)::numeric AS n
    FROM (
      SELECT order_id
      FROM public.rider_wallet_transactions
      WHERE transaction_type='cash_order_gp_debit'
      GROUP BY order_id
      HAVING COUNT(*) > 1
    ) d
  ),
  missing_finance_snapshots AS (
    SELECT COUNT(*)::numeric AS n
    FROM public.orders o
    LEFT JOIN public.platform_order_financials f ON f.order_id=o.id
    WHERE o.status='delivered'::public.order_status
      AND o.payment_status='paid'::public.payment_status
      AND o.gp_excluded=false
      AND f.order_id IS NULL
  ),
  rows_to_check AS (
    SELECT 'platform_wallet_ledger_vs_snapshots'::text AS name,
           s.wallet AS expected, l.wallet AS actual,
           'บริษัท: ยอดบัญชีแยกประเภทเทียบยอดสแนปช็อต'::text AS note
    FROM platform_ledger l CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'tax_reserve_ledger_vs_snapshots', s.tax, l.tax,
           'ภาษี: ยอดบัญชีแยกประเภทเทียบยอดสแนปช็อต'
    FROM platform_ledger l CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'pending_gp_ledger_vs_snapshots', s.pending, l.pending,
           'GP รอจัดสรร: ยอดบัญชีแยกประเภทเทียบยอดสแนปช็อต'
    FROM platform_ledger l CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'qualifying_gp_vs_financial_snapshots', q.gp, s.gp,
           'GP จากออเดอร์ที่เข้าเงื่อนไขเทียบยอดที่บันทึก'
    FROM qualifying_orders q CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'rider_wallet_accounts_vs_transactions', t.balance, w.balance,
           'ยอดกระเป๋าไรเดอร์เทียบผลรวมรายการเคลื่อนไหว'
    FROM rider_wallets w CROSS JOIN rider_transactions t
  )
  SELECT c.name, c.expected, c.actual,
         ROUND(c.actual-c.expected,2),
         CASE WHEN ABS(c.actual-c.expected) <= 0.01 THEN 'ok' ELSE 'mismatch' END,
         c.note
  FROM rows_to_check c
  UNION ALL
  SELECT 'duplicate_cash_gp_debits', 0, d.n, d.n,
         CASE WHEN d.n=0 THEN 'ok' ELSE 'mismatch' END,
         'จำนวนออเดอร์ที่มีรายการหัก GP เงินสดซ้ำ'
  FROM duplicate_cash_debits d
  UNION ALL
  SELECT 'missing_financial_snapshots', 0, m.n, m.n,
         CASE WHEN m.n=0 THEN 'ok' ELSE 'mismatch' END,
         'จำนวนออเดอร์ที่เข้าเงื่อนไขแต่ไม่มีสแนปช็อตการเงิน'
  FROM missing_finance_snapshots m
  ORDER BY 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_generate_merchant_invoices(p_period_start date, p_period_end date)
 RETURNS TABLE(invoice_id bigint, merchant_id bigint, total_orders integer, total_sales numeric, gp_amount numeric, merchant_payout numeric, status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role;
BEGIN
  SELECT public.fn_my_role() INTO v_role;
  IF v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start THEN
    RAISE EXCEPTION 'invalid invoice period' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.merchant_invoices (
    merchant_id, period_start, period_end, total_orders, total_sales,
    gp_amount, merchant_payout, status
  )
  SELECT o.merchant_id, p_period_start, p_period_end, 0, 0, 0, 0, 'unpaid'
  FROM public.orders o
  WHERE o.status = 'delivered'::public.order_status
    AND o.payment_status = 'paid'::public.payment_status
    AND o.gp_excluded = false
    AND o.delivered_at IS NOT NULL
    AND (o.delivered_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN p_period_start AND p_period_end
    AND NOT EXISTS (
      SELECT 1 FROM public.merchant_invoice_orders mio WHERE mio.order_id = o.id
    )
  GROUP BY o.merchant_id
  ON CONFLICT (merchant_id, period_start, period_end) DO NOTHING;

  INSERT INTO public.merchant_invoice_orders (
    invoice_id, order_id, merchant_id, order_subtotal, gp_percent,
    gp_amount, merchant_payout, delivered_at
  )
  SELECT mi.id, o.id, o.merchant_id, GREATEST(o.subtotal,0),
         GREATEST(o.gp_percent,0), GREATEST(o.gp_amount,0),
         GREATEST(o.merchant_payout,0), o.delivered_at
  FROM public.orders o
  JOIN public.merchant_invoices mi
    ON mi.merchant_id = o.merchant_id
   AND mi.period_start = p_period_start
   AND mi.period_end = p_period_end
   AND mi.status <> 'paid'
  WHERE o.status = 'delivered'::public.order_status
    AND o.payment_status = 'paid'::public.payment_status
    AND o.gp_excluded = false
    AND o.delivered_at IS NOT NULL
    AND (o.delivered_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN p_period_start AND p_period_end
    AND NOT EXISTS (
      SELECT 1 FROM public.merchant_invoice_orders mio WHERE mio.order_id = o.id
    )
  ON CONFLICT (order_id) DO NOTHING;

  UPDATE public.merchant_invoices mi
  SET total_orders = totals.total_orders,
      total_sales = totals.total_sales,
      gp_amount = totals.gp_amount,
      merchant_payout = totals.merchant_payout,
      updated_at = now()
  FROM (
    SELECT mio.invoice_id,
           count(*)::integer AS total_orders,
           COALESCE(sum(mio.order_subtotal),0)::numeric(12,2) AS total_sales,
           COALESCE(sum(mio.gp_amount),0)::numeric(12,2) AS gp_amount,
           COALESCE(sum(mio.merchant_payout),0)::numeric(12,2) AS merchant_payout
    FROM public.merchant_invoice_orders mio
    JOIN public.merchant_invoices mi2 ON mi2.id = mio.invoice_id
    WHERE mi2.period_start = p_period_start AND mi2.period_end = p_period_end
    GROUP BY mio.invoice_id
  ) totals
  WHERE mi.id = totals.invoice_id AND mi.status <> 'paid';

  RETURN QUERY
  SELECT mi.id, mi.merchant_id, mi.total_orders, mi.total_sales,
         mi.gp_amount, mi.merchant_payout, mi.status::text
  FROM public.merchant_invoices mi
  WHERE mi.period_start = p_period_start AND mi.period_end = p_period_end
  ORDER BY mi.merchant_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_generate_rider_monthly_bonuses(p_period_start date, p_period_end date)
 RETURNS TABLE(period_id bigint, rider_id bigint, qualifying_order_count integer, bonus_amount numeric, status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start THEN
    RAISE EXCEPTION 'ช่วงวันที่ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_period_start <> date_trunc('month', p_period_start)::date
     OR p_period_end <> (date_trunc('month', p_period_start) + interval '1 month - 1 day')::date THEN
    RAISE EXCEPTION 'กรุณาระบุช่วงเต็มเดือนปฏิทิน' USING ERRCODE = '22023';
  END IF;

  v_start := p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok';
  v_end := (p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok';

  -- Create one draft period per rider. Never modify a period already marked paid.
  INSERT INTO public.rider_bonus_periods(rider_id, period_start, period_end, created_by)
  SELECT rp.user_id, p_period_start, p_period_end, v_me
  FROM public.rider_profiles rp
  JOIN public.users u ON u.id = rp.user_id AND u.role = 'rider'::public.user_role
  ON CONFLICT (rider_id, period_start, period_end) DO NOTHING;

  -- For each rider, rank all paid, delivered orders per local calendar day.
  -- Only orders 21+ of that day with total >= 100 THB qualify for a 0.50 THB bonus.
  WITH ranked AS (
    SELECT o.id AS order_id, o.rider_id, o.delivered_at, o.total_amount,
           row_number() OVER (
             PARTITION BY o.rider_id, (o.delivered_at AT TIME ZONE 'Asia/Bangkok')::date
             ORDER BY o.delivered_at, o.id
           )::integer AS daily_order_number
    FROM public.orders o
    WHERE o.status = 'delivered'::public.order_status
      AND o.payment_status = 'paid'::public.payment_status
      AND o.rider_id IS NOT NULL
      AND o.delivered_at >= v_start AND o.delivered_at < v_end
  ),
  eligible AS (
    SELECT r.* FROM ranked r
    JOIN public.rider_bonus_periods bp
      ON bp.rider_id = r.rider_id
     AND bp.period_start = p_period_start AND bp.period_end = p_period_end
     AND bp.status = 'draft'
    WHERE r.daily_order_number > 20 AND r.total_amount >= 100
      AND NOT EXISTS (
        SELECT 1 FROM public.rider_bonus_orders bo WHERE bo.order_id = r.order_id
      )
  )
  INSERT INTO public.rider_bonus_orders(
    bonus_period_id, rider_id, order_id, delivered_at, order_total, daily_order_number, bonus_amount
  )
  SELECT bp.id, e.rider_id, e.order_id, e.delivered_at, e.total_amount, e.daily_order_number, 0.50
  FROM eligible e
  JOIN public.rider_bonus_periods bp
    ON bp.rider_id = e.rider_id
   AND bp.period_start = p_period_start AND bp.period_end = p_period_end
   AND bp.status = 'draft'
  ON CONFLICT (order_id) DO NOTHING;

  UPDATE public.rider_bonus_periods bp
  SET qualifying_order_count = x.cnt,
      bonus_amount = x.total,
      updated_at = now()
  FROM (
    SELECT bp2.id,
           count(bo.id)::integer AS cnt,
           COALESCE(sum(bo.bonus_amount),0)::numeric(12,2) AS total
    FROM public.rider_bonus_periods bp2
    LEFT JOIN public.rider_bonus_orders bo ON bo.bonus_period_id = bp2.id
    WHERE bp2.period_start = p_period_start AND bp2.period_end = p_period_end
      AND bp2.status = 'draft'
    GROUP BY bp2.id
  ) x
  WHERE bp.id = x.id AND bp.status = 'draft';

  RETURN QUERY
  SELECT bp.id, bp.rider_id, bp.qualifying_order_count, bp.bonus_amount, bp.status
  FROM public.rider_bonus_periods bp
  WHERE bp.period_start = p_period_start AND bp.period_end = p_period_end
  ORDER BY bp.rider_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_list_refund_requests(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS TABLE(refund_id bigint, order_id bigint, order_no character varying, payment_id bigint, customer_id bigint, customer_name character varying, amount numeric, reason text, refund_status text, requested_at timestamp with time zone, resolved_at timestamp with time zone, resolved_by bigint, external_reference text, admin_note text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('refunds.view');
  IF p_status IS NOT NULL AND p_status NOT IN ('requested','refunded','rejected') THEN
    RAISE EXCEPTION 'สถานะคำขอคืนเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'จำนวนรายการต้องอยู่ระหว่าง 1 ถึง 200' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT rr.id,rr.order_id,o.order_no,rr.payment_id,rr.customer_id,u.full_name,
         rr.amount,rr.reason,rr.status,rr.requested_at,rr.resolved_at,
         rr.resolved_by,rr.external_reference,rr.admin_note
  FROM public.refund_requests rr
  JOIN public.orders o ON o.id=rr.order_id
  JOIN public.users u ON u.id=rr.customer_id
  WHERE p_status IS NULL OR rr.status=p_status
  ORDER BY rr.requested_at DESC,rr.id DESC LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_mark_merchant_invoice_paid(p_invoice_id bigint, p_payout_reference text, p_note text DEFAULT NULL::text)
 RETURNS merchant_invoices
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role;
  v_invoice public.merchant_invoices%ROWTYPE;
BEGIN
  SELECT public.fn_my_role() INTO v_role;
  IF v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_invoice_id IS NULL OR NULLIF(btrim(p_payout_reference), '') IS NULL THEN
    RAISE EXCEPTION 'invoice id and payout reference are required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_invoice
  FROM public.merchant_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_invoice.status = 'paid' THEN
    RAISE EXCEPTION 'invoice already marked paid' USING ERRCODE = '55000';
  END IF;

  IF v_invoice.total_orders <= 0 THEN
    RAISE EXCEPTION 'cannot pay an empty invoice' USING ERRCODE = '22023';
  END IF;

  UPDATE public.merchant_invoices
  SET status = 'paid',
      paid_at = now(),
      payout_reference = btrim(p_payout_reference),
      payout_note = NULLIF(btrim(p_note), ''),
      updated_at = now()
  WHERE id = p_invoice_id
  RETURNING * INTO v_invoice;

  RETURN v_invoice;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_mark_rider_bonus_paid(p_period_id bigint, p_payout_reference text, p_note text DEFAULT NULL::text)
 RETURNS TABLE(period_id bigint, rider_id bigint, qualifying_order_count integer, bonus_amount numeric, status text, paid_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_period public.rider_bonus_periods%ROWTYPE;
  v_ref text := btrim(COALESCE(p_payout_reference,''));
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_period_id IS NULL OR length(v_ref) < 3 OR length(v_ref) > 200 THEN
    RAISE EXCEPTION 'ต้องระบุรหัสอ้างอิงการจ่ายที่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกินไป' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_period
  FROM public.rider_bonus_periods
  WHERE id = p_period_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรอบโบนัสนี้'; END IF;
  IF v_period.status = 'paid' THEN RAISE EXCEPTION 'รอบโบนัสนี้ถูกทำเครื่องหมายว่าจ่ายแล้ว'; END IF;
  IF v_period.qualifying_order_count = 0 OR v_period.bonus_amount <= 0 THEN
    RAISE EXCEPTION 'รอบโบนัสนี้ไม่มียอดที่ต้องจ่าย';
  END IF;

  UPDATE public.rider_bonus_periods
  SET status = 'paid', paid_at = now(), paid_by = v_me,
      payout_reference = v_ref, payout_note = p_note, updated_at = now()
  WHERE id = p_period_id;

  RETURN QUERY
  SELECT bp.id, bp.rider_id, bp.qualifying_order_count, bp.bonus_amount, bp.status, bp.paid_at
  FROM public.rider_bonus_periods bp WHERE bp.id = p_period_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_orders(p_q text DEFAULT ''::text, p_status text DEFAULT ''::text)
 RETURNS TABLE(id bigint, order_no character varying, status order_status, shop_name character varying, customer_name character varying, rider_name character varying, subtotal numeric, delivery_fee numeric, platform_fee numeric, gp_amount numeric, merchant_payout numeric, rider_payout numeric, total_amount numeric, distance_km numeric, payment_method character varying, payment_status character varying, placed_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('orders.view');
  RETURN QUERY
  SELECT o.id, o.order_no, o.status, m.shop_name, c.full_name, r.full_name,
         o.subtotal, o.delivery_fee, o.platform_fee, o.gp_amount,
         o.merchant_payout, o.rider_payout, o.total_amount, o.distance_km,
         o.payment_method::varchar, o.payment_status::varchar, o.placed_at
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users c ON c.id = o.customer_id
  LEFT JOIN public.users r ON r.id = o.rider_id
  WHERE (COALESCE(p_q,'') = '' OR o.order_no ILIKE '%'||p_q||'%' OR m.shop_name ILIKE '%'||p_q||'%'
         OR c.full_name ILIKE '%'||p_q||'%' OR c.phone ILIKE '%'||p_q||'%')
    AND (COALESCE(p_status,'') = '' OR o.status::text = p_status)
  ORDER BY o.placed_at DESC LIMIT 100;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_pending()
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, role user_role, created_at timestamp with time zone, title text, info text, bank text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('users.verify');
  RETURN QUERY
  SELECT u.id, u.full_name, u.phone, u.role, u.created_at,
    COALESCE(m.shop_name, u.full_name)::text,
    CASE WHEN u.role='merchant'
      THEN 'หมวด: ' || COALESCE(m.category,'-') || ' · ' || COALESCE(m.address_text,'-')
      ELSE 'บัตร ' || COALESCE(r.id_card,'-') || ' · ' || COALESCE(r.vehicle_type,'-')
           || ' ' || COALESCE(r.vehicle_plate,'-') || ' · โซน ' || COALESCE(r.zone,'-')
    END::text,
    (COALESCE(m.bank_name, r.bank_name,'-') || ' ' ||
     COALESCE(m.bank_account, r.bank_account,'-'))::text
  FROM public.users u
  LEFT JOIN public.merchant_profiles m ON m.user_id = u.id
  LEFT JOIN public.rider_profiles r ON r.user_id = u.id
  WHERE u.status = 'pending' AND u.role IN ('merchant','rider')
  ORDER BY u.created_at ASC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_pending_payments(p_limit integer DEFAULT 100)
 RETURNS TABLE(payment_id bigint, order_id bigint, order_no character varying, customer_name character varying, payment_method text, amount numeric, slip_object_path text, submitted_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('payments.verify');
  IF p_limit IS NULL OR p_limit<1 OR p_limit>200 THEN RAISE EXCEPTION 'limit must be between 1 and 200' USING ERRCODE='22023'; END IF;
  RETURN QUERY
  SELECT p.id,o.id,o.order_no,u.full_name,p.method::text || ' / ' || p.payment_part,p.amount,p.slip_url,p.created_at
  FROM public.payments p JOIN public.orders o ON o.id=p.order_id JOIN public.users u ON u.id=o.customer_id
  WHERE p.status='pending'
    AND ((p.payment_part='full' AND o.payment_status='unpaid'::public.payment_status)
      OR (p.payment_part='deposit' AND o.payment_plan='deposit' AND o.payment_status='unpaid'::public.payment_status
          AND NOT EXISTS(SELECT 1 FROM public.payments d WHERE d.order_id=o.id AND d.payment_part='deposit' AND d.status='paid'))
      OR (p.payment_part='balance' AND o.payment_plan='deposit' AND o.payment_status='unpaid'::public.payment_status
          AND EXISTS(SELECT 1 FROM public.payments d WHERE d.order_id=o.id AND d.payment_part='deposit' AND d.status='paid')))
    AND o.status IN ('pending_payment'::public.order_status,'placed'::public.order_status)
    AND o.payment_method <> 'cash'::public.payment_method
  ORDER BY p.created_at ASC,p.id ASC LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_platform_finance_ledger(p_limit integer DEFAULT 50, p_account_code text DEFAULT NULL::text)
 RETURNS TABLE(ledger_id bigint, order_id bigint, account_code text, entry_type text, amount numeric, description text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role := public.fn_my_role();
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit,50),1),100);
BEGIN
  IF public.fn_my_user_id() IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_account_code IS NOT NULL AND p_account_code NOT IN
    ('platform_wallet','tax_reserve','gp_pending_allocation') THEN
    RAISE EXCEPTION 'invalid account code' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT l.id, l.order_id, l.account_code, l.entry_type, l.amount, l.description, l.created_at
  FROM public.platform_financial_ledger l
  WHERE p_account_code IS NULL OR l.account_code = p_account_code
  ORDER BY l.created_at DESC, l.id DESC
  LIMIT v_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_platform_finance_summary()
 RETURNS TABLE(tax_reserve_percent numeric, platform_wallet_balance numeric, tax_reserve_balance numeric, gp_pending_allocation_balance numeric, total_gp_recorded numeric, last_ledger_entry_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role := public.fn_my_role();
BEGIN
  IF public.fn_my_user_id() IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    s.tax_reserve_percent,
    COALESCE(a.platform_wallet_balance,0)::numeric,
    COALESCE(a.tax_reserve_balance,0)::numeric,
    COALESCE(a.gp_pending_balance,0)::numeric,
    COALESCE(f.total_gp_recorded,0)::numeric,
    a.last_ledger_entry_at
  FROM public.platform_finance_settings s
  CROSS JOIN LATERAL (
    SELECT
      SUM(l.amount) FILTER (WHERE l.account_code = 'platform_wallet') AS platform_wallet_balance,
      SUM(l.amount) FILTER (WHERE l.account_code = 'tax_reserve') AS tax_reserve_balance,
      SUM(l.amount) FILTER (WHERE l.account_code = 'gp_pending_allocation') AS gp_pending_balance,
      MAX(l.created_at) AS last_ledger_entry_at
    FROM public.platform_financial_ledger l
  ) a
  CROSS JOIN LATERAL (
    SELECT SUM(pof.gp_recorded) AS total_gp_recorded
    FROM public.platform_order_financials pof
  ) f
  WHERE s.id = 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_record_rider_wallet_topup(p_rider_id bigint, p_amount numeric, p_reference text, p_note text DEFAULT NULL::text)
 RETURNS TABLE(rider_id bigint, balance numeric, transaction_id bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_balance numeric(12,2);
  v_tx_id bigint;
  v_reference text := btrim(COALESCE(p_reference,''));
  v_note text := btrim(COALESCE(p_note,''));
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_rider_id IS NULL OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 100000 THEN
    RAISE EXCEPTION 'ยอดเติมเงินต้องมากกว่า 0 และไม่เกิน 100000 บาท' USING ERRCODE = '22023';
  END IF;

  IF length(v_reference) < 3 OR length(v_reference) > 200 THEN
    RAISE EXCEPTION 'เลขอ้างอิงต้องมีความยาว 3 ถึง 200 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'หมายเหตุต้องไม่เกิน 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.rider_profiles rp
    JOIN public.users u ON u.id = rp.user_id
    WHERE rp.user_id = p_rider_id
      AND u.role = 'rider'::public.user_role
  ) THEN
    RAISE EXCEPTION 'ไม่พบไรเดอร์';
  END IF;

  INSERT INTO public.rider_wallet_accounts(rider_id,balance)
  VALUES (p_rider_id,0)
  ON CONFLICT (rider_id) DO NOTHING;

  SELECT a.balance INTO v_balance
  FROM public.rider_wallet_accounts a
  WHERE a.rider_id = p_rider_id
  FOR UPDATE;

  UPDATE public.rider_wallet_accounts a
  SET balance = a.balance + ROUND(p_amount,2),
      updated_at = now()
  WHERE a.rider_id = p_rider_id
  RETURNING a.balance INTO v_balance;

  INSERT INTO public.rider_wallet_transactions(
    rider_id, order_id, transaction_type, amount, balance_after,
    description, created_by, external_reference
  )
  VALUES (
    p_rider_id, NULL, 'wallet_topup', ROUND(p_amount,2), v_balance,
    CASE WHEN v_note = '' THEN 'บันทึกเติมเงินโดยแอดมิน อ้างอิง: ' || v_reference
         ELSE 'บันทึกเติมเงินโดยแอดมิน อ้างอิง: ' || v_reference || ' | ' || v_note
    END,
    v_me, v_reference
  )
  RETURNING id INTO v_tx_id;

  RETURN QUERY SELECT p_rider_id, v_balance, v_tx_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_resolve_refund(p_refund_id bigint, p_refunded boolean, p_external_reference text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin_permission('refunds.resolve');
  v_refund public.refund_requests%ROWTYPE;
  v_reference text := btrim(COALESCE(p_external_reference,''));
  v_note text := btrim(COALESCE(p_note,''));
BEGIN
  IF p_refund_id IS NULL OR p_refunded IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลการดำเนินการคืนเงินไม่ครบ' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกิน 1000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_refund FROM public.refund_requests WHERE id=p_refund_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบคำขอคืนเงิน'; END IF;
  IF v_refund.status <> 'requested' THEN RAISE EXCEPTION 'คำขอคืนเงินนี้ถูกดำเนินการไปแล้ว'; END IF;

  IF p_refunded THEN
    IF length(v_reference) < 5 OR length(v_reference) > 250 THEN
      RAISE EXCEPTION 'ต้องบันทึกเลขอ้างอิงการโอนคืนเงินที่ตรวจสอบย้อนหลังได้';
    END IF;
    UPDATE public.refund_requests
    SET status='refunded', resolved_at=now(), resolved_by=v_admin_id,
        external_reference=v_reference, admin_note=NULLIF(v_note,'')
    WHERE id=p_refund_id;
    UPDATE public.payments SET status='refunded'
    WHERE id=v_refund.payment_id AND status='paid';
    IF NOT FOUND THEN RAISE EXCEPTION 'สถานะรายการชำระเงินเปลี่ยนไปแล้ว ไม่สามารถบันทึกคืนเงินได้'; END IF;
    UPDATE public.orders SET payment_status='refunded'::public.payment_status
    WHERE id=v_refund.order_id AND payment_status='paid'::public.payment_status;
    IF NOT FOUND THEN RAISE EXCEPTION 'สถานะออเดอร์ไม่ตรงกับรายการชำระเงิน'; END IF;
    PERFORM public.fn_log('REFUND_RECORDED','refund_request',p_refund_id,'บันทึกคืนเงินภายนอกแล้ว เลขอ้างอิง: ' || v_reference);
  ELSE
    IF length(v_note) < 3 THEN RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธอย่างน้อย 3 ตัวอักษร'; END IF;
    UPDATE public.refund_requests
    SET status='rejected', resolved_at=now(), resolved_by=v_admin_id, admin_note=v_note
    WHERE id=p_refund_id;
    PERFORM public.fn_log('REFUND_REJECTED','refund_request',p_refund_id,v_note);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_set_gp_exclusion(p_order_id bigint, p_excluded boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin();
  v_order public.orders%ROWTYPE;
BEGIN
  IF COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลสำหรับการเปลี่ยนสถานะการนับ GP';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;

  UPDATE public.orders
  SET gp_excluded = p_excluded,
      gp_exclusion_reason = trim(p_reason)
  WHERE id = p_order_id;

  PERFORM public.fn_log(
    CASE WHEN p_excluded THEN 'GP_ORDER_EXCLUDED' ELSE 'GP_ORDER_INCLUDED' END,
    'order',
    p_order_id,
    trim(p_reason)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_set_user_status(p_user_id bigint, p_status user_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT fn_is_admin() THEN
    RAISE EXCEPTION 'ACCESS_DENIED: สำหรับแอดมินเท่านั้น';
  END IF;
  UPDATE users SET status = p_status, updated_at = now() WHERE id = p_user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_set_user_status_raw(p_user_id bigint, p_status user_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_assert_admin();
BEGIN
  IF p_user_id = v_me THEN RAISE EXCEPTION 'ไม่สามารถเปลี่ยนสถานะบัญชีตัวเองได้'; END IF;
  UPDATE users SET status = p_status WHERE id = p_user_id;
  IF p_status <> 'active' THEN
    UPDATE rider_profiles SET is_online=false WHERE user_id = p_user_id;
    UPDATE merchant_profiles SET is_open=false WHERE user_id = p_user_id;
  END IF;
  PERFORM fn_log('SET_STATUS','user',p_user_id,'เปลี่ยนสถานะเป็น ' || p_status);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_stats()
 RETURNS TABLE(today_orders integer, today_gmv numeric, today_revenue numeric, month_gmv numeric, month_revenue numeric, online_riders integer, open_merchants integer, pending_approvals integer, problem_orders integer, unpaid_slips integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin();
  RETURN QUERY
  SELECT
    COUNT(*) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date = (now() AT TIME ZONE 'Asia/Bangkok')::date)::integer,
    COALESCE(SUM(total_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date = (now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    COALESCE(SUM(platform_fee + gp_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date = (now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    COALESCE(SUM(total_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date >= date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    COALESCE(SUM(platform_fee + gp_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date >= date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    (SELECT COUNT(*)::integer FROM public.rider_profiles WHERE is_online AND is_verified),
    (SELECT COUNT(*)::integer FROM public.merchant_profiles WHERE is_open AND is_verified),
    (SELECT COUNT(*)::integer FROM public.users WHERE status='pending'),
    COUNT(*) FILTER (WHERE status='ready_for_pickup' AND ready_at < now() - interval '15 minutes')::integer,
    (SELECT COUNT(*)::integer FROM public.payments WHERE status='pending' AND slip_url IS NOT NULL)
  FROM public.orders;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_submit_company_expense(p_expense_date date, p_category text, p_amount numeric, p_vendor text DEFAULT NULL::text, p_reference_no text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor bigint := public.fn_assert_admin_permission('finance.expenses.manage');
  v_id bigint;
BEGIN
  IF p_expense_date IS NULL OR p_expense_date > current_date + 31 OR p_expense_date < current_date - 3660 THEN
    RAISE EXCEPTION 'วันที่รายจ่ายไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_category IS NULL OR length(btrim(p_category)) NOT BETWEEN 2 AND 100 THEN
    RAISE EXCEPTION 'หมวดรายจ่ายต้องมี 2 ถึง 100 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 100000000 THEN
    RAISE EXCEPTION 'ยอดรายจ่ายไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_vendor IS NOT NULL AND length(p_vendor)>200 OR
     p_reference_no IS NOT NULL AND length(p_reference_no)>200 OR
     p_note IS NOT NULL AND length(p_note)>2000 THEN
    RAISE EXCEPTION 'ข้อมูลรายจ่ายยาวเกินกำหนด' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.company_expenses(expense_date,category,amount,vendor,reference_no,note,created_by)
  VALUES (p_expense_date,btrim(p_category),round(p_amount,2),NULLIF(btrim(p_vendor),''),NULLIF(btrim(p_reference_no),''),NULLIF(btrim(p_note),''),v_actor)
  RETURNING id INTO v_id;
  PERFORM public.fn_log('COMPANY_EXPENSE_SUBMITTED','company_expense',v_id,'บันทึกรายจ่ายบริษัทเพื่อรอตรวจสอบ');
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_tax_reserve_change_history(p_limit integer DEFAULT 50)
 RETURNS TABLE(change_id bigint, old_rate numeric, new_rate numeric, orders_reprocessed integer, changed_by bigint, changed_at timestamp with time zone, note text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin();
BEGIN
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'limit must be between 1 and 200' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT a.id, a.old_tax_reserve_percent, a.new_tax_reserve_percent,
         a.qualifying_orders_reprocessed, a.changed_by, a.changed_at, a.note
  FROM public.platform_finance_setting_changes a
  ORDER BY a.changed_at DESC, a.id DESC
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_verify_payment(p_payment_id bigint, p_ok boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('payments.verify');
  v_payment public.payments%ROWTYPE;
  v_order public.orders%ROWTYPE;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE='42501'; END IF;
  IF p_payment_id IS NULL OR p_ok IS NULL THEN RAISE EXCEPTION 'ข้อมูลตรวจสอบการชำระเงินไม่ครบ' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_payment FROM public.payments WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการชำระเงิน'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id=v_payment.order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์ที่ผูกกับรายการชำระเงิน'; END IF;
  IF v_payment.status <> 'pending' THEN RAISE EXCEPTION 'รายการชำระเงินนี้ถูกตรวจสอบไปแล้ว'; END IF;

  IF p_ok THEN
    IF v_order.status IN ('cancelled'::public.order_status,'merchant_rejected'::public.order_status,'delivered'::public.order_status) THEN
      RAISE EXCEPTION 'ไม่สามารถยืนยันการชำระเงินของออเดอร์ที่ยกเลิก ร้านปฏิเสธ หรือส่งสำเร็จแล้ว';
    END IF;
    IF v_order.payment_method='cash'::public.payment_method THEN RAISE EXCEPTION 'ออเดอร์เงินสดไม่ควรยืนยันผ่านรายการโอนเงิน'; END IF;
    IF v_payment.method IS DISTINCT FROM v_order.payment_method THEN RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์'; END IF;
    IF v_order.payment_status <> 'unpaid'::public.payment_status THEN RAISE EXCEPTION 'สถานะการชำระเงินของออเดอร์ไม่ใช่รอชำระ'; END IF;

    IF v_payment.payment_part='full' THEN
      IF round(v_payment.amount,2)<>round(v_order.total_amount,2) OR v_order.payment_plan<>'full' THEN
        RAISE EXCEPTION 'ยอดชำระหรือแผนการชำระเงินไม่ตรงกับออเดอร์';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      UPDATE public.orders SET payment_status='paid'::public.payment_status,
        status=CASE WHEN status='pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END
      WHERE id=v_order.id;
    ELSIF v_payment.payment_part='deposit' THEN
      IF v_order.payment_plan<>'deposit' OR round(v_payment.amount,2)<>round(v_order.total_amount/2,2) THEN
        RAISE EXCEPTION 'ยอดมัดจำไม่ตรงกับออเดอร์';
      END IF;
      IF EXISTS(SELECT 1 FROM public.payments WHERE order_id=v_order.id AND payment_part='deposit' AND status='paid') THEN
        RAISE EXCEPTION 'ออเดอร์นี้ชำระมัดจำแล้ว';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      -- Keep order unpaid and unavailable to merchant/rider until balance is confirmed.
    ELSIF v_payment.payment_part='balance' THEN
      IF v_order.payment_plan<>'deposit'
        OR round(v_payment.amount,2)<>round(v_order.total_amount - round(v_order.total_amount/2,2),2)
        OR NOT EXISTS(SELECT 1 FROM public.payments WHERE order_id=v_order.id AND payment_part='deposit' AND status='paid') THEN
        RAISE EXCEPTION 'ยอดคงเหลือไม่ถูกต้อง หรือยังไม่ยืนยันมัดจำ';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      UPDATE public.orders SET payment_status='paid'::public.payment_status,
        status=CASE WHEN status='pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END
      WHERE id=v_order.id;
    ELSE
      RAISE EXCEPTION 'ประเภทการชำระเงินไม่ถูกต้อง';
    END IF;
  ELSE
    UPDATE public.payments SET status='rejected',verified_by=v_me,paid_at=NULL WHERE id=p_payment_id;
  END IF;
  PERFORM public.fn_log(CASE WHEN p_ok THEN 'VERIFY_PAYMENT' ELSE 'REJECT_PAYMENT' END,
    'payment',p_payment_id,'ออเดอร์ ID '||v_order.id||' งวด '||v_payment.payment_part);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_verify_user(p_user_id bigint, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('users.verify');
  v_role public.user_role;
BEGIN
  IF p_user_id IS NULL OR p_approve IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลอนุมัติไม่ครบ' USING ERRCODE = '22023';
  END IF;
  SELECT role INTO v_role FROM public.users WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบผู้ใช้รายนี้'; END IF;
  IF v_role = 'merchant'::public.user_role THEN
    IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles WHERE user_id=p_user_id) THEN
      RAISE EXCEPTION 'ร้านต้องกรอกข้อมูลร้านก่อนอนุมัติ';
    END IF;
  ELSIF v_role = 'rider'::public.user_role THEN
    IF NOT EXISTS (SELECT 1 FROM public.rider_profiles WHERE user_id=p_user_id) THEN
      RAISE EXCEPTION 'ผู้ส่งอาหารต้องกรอกข้อมูลก่อนอนุมัติ';
    END IF;
  ELSE
    RAISE EXCEPTION 'อนุมัติได้เฉพาะร้านอาหารหรือไรเดอร์';
  END IF;

  IF p_approve THEN
    UPDATE public.users SET status='active'::public.user_status, updated_at=now() WHERE id=p_user_id;
    IF v_role='merchant'::public.user_role THEN
      UPDATE public.merchant_profiles SET is_verified=true WHERE user_id=p_user_id;
    ELSE
      UPDATE public.rider_profiles SET is_verified=true WHERE user_id=p_user_id;
    END IF;
    INSERT INTO public.notifications(user_id,title,body)
    VALUES (p_user_id,'บัญชีได้รับการอนุมัติแล้ว','ยินดีต้อนรับสู่ Dumri เริ่มใช้งานได้ทันที');
  ELSE
    UPDATE public.users SET status='suspended'::public.user_status, updated_at=now() WHERE id=p_user_id;
    INSERT INTO public.notifications(user_id,title,body)
    VALUES (p_user_id,'บัญชีไม่ผ่านการตรวจสอบ','กรุณาติดต่อผู้ดูแลระบบเพื่อขอข้อมูลเพิ่มเติม');
  END IF;
  PERFORM public.fn_log(CASE WHEN p_approve THEN 'APPROVE' ELSE 'REJECT' END,v_role::text,p_user_id,'ตรวจสอบสมาชิกใหม่');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_verify_user_raw(p_user_id bigint, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_assert_admin(); v_role user_role;
BEGIN
  SELECT role INTO v_role FROM users WHERE id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบผู้ใช้รายนี้'; END IF;

  IF p_approve THEN
    UPDATE users SET status='active' WHERE id = p_user_id;
    IF v_role='merchant' THEN
      UPDATE merchant_profiles SET is_verified=true WHERE user_id = p_user_id;
    ELSIF v_role='rider' THEN
      UPDATE rider_profiles SET is_verified=true WHERE user_id = p_user_id;
    END IF;
    INSERT INTO notifications (user_id, title, body)
    VALUES (p_user_id, 'บัญชีได้รับการอนุมัติแล้ว', 'ยินดีต้อนรับสู่ดำริ เริ่มใช้งานได้ทันที');
  ELSE
    UPDATE users SET status='suspended' WHERE id = p_user_id;
    INSERT INTO notifications (user_id, title, body)
    VALUES (p_user_id, 'บัญชีไม่ผ่านการตรวจสอบ', 'กรุณาติดต่อผู้ดูแลระบบเพื่อขอข้อมูลเพิ่มเติม');
  END IF;

  PERFORM fn_log(CASE WHEN p_approve THEN 'APPROVE' ELSE 'REJECT' END,
                 v_role::TEXT, p_user_id, 'ตรวจสอบสมาชิกใหม่');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_assert_admin()
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: owner login required' USING ERRCODE = '42501';
  END IF;
  SELECT u.id INTO v_me
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
    AND ap.is_active = true
    AND ap.admin_level = 'owner'
    AND COALESCE(ap.permissions->>'all','false') = 'true'
  LIMIT 1;
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'forbidden: owner permission required' USING ERRCODE = '42501';
  END IF;
  RETURN v_me;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_assert_admin_permission(p_permission text)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint;
  v_permissions jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_permission IS NULL OR length(btrim(p_permission)) = 0 THEN
    RAISE EXCEPTION 'forbidden: authenticated admin permission required' USING ERRCODE = '42501';
  END IF;

  SELECT u.id, ap.permissions
    INTO v_me, v_permissions
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
    AND ap.is_active = true
  LIMIT 1;

  IF v_me IS NULL OR NOT (
    COALESCE(v_permissions->>'all','false') = 'true'
    OR COALESCE(v_permissions->>p_permission,'false') = 'true'
  ) THEN
    RAISE EXCEPTION 'forbidden: missing admin permission %', p_permission USING ERRCODE = '42501';
  END IF;
  RETURN v_me;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_assert_owner()
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: owner login required' USING ERRCODE = '42501';
  END IF;

  v_me := public.fn_my_user_id();

  IF v_me IS DISTINCT FROM 1
     OR public.fn_my_role() IS DISTINCT FROM 'admin'::public.user_role
     OR NOT EXISTS (
       SELECT 1
       FROM public.admin_profiles ap
       JOIN public.users u ON u.id = ap.user_id
       WHERE ap.user_id = v_me
         AND ap.admin_level = 'owner'
         AND ap.is_active = true
         AND u.status = 'active'::public.user_status
         AND u.auth_uid = auth.uid()
     ) THEN
    RAISE EXCEPTION 'forbidden: owner permission required' USING ERRCODE = '42501';
  END IF;

  RETURN v_me;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_calc_subtotal(p_merchant_id bigint, p_items jsonb)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  it jsonb;
  v_item_id bigint;
  v_price numeric;
  v_extra numeric;
  v_qty integer;
  v_sum numeric := 0;
  v_option_ids jsonb;
  v_option_count integer;
  v_distinct_option_count integer;
  g record;
  v_selected_count integer;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า';
  END IF;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    IF jsonb_typeof(it) <> 'object' OR NULLIF(it->>'item_id','') IS NULL THEN
      RAISE EXCEPTION 'รูปแบบรายการอาหารไม่ถูกต้อง';
    END IF;

    v_item_id := (it->>'item_id')::bigint;
    v_qty := COALESCE((it->>'quantity')::integer, 1);
    IF v_qty < 1 OR v_qty > 99 THEN
      RAISE EXCEPTION 'จำนวนอาหารต้องอยู่ระหว่าง 1 ถึง 99';
    END IF;

    SELECT mi.price INTO v_price
    FROM public.menu_items mi
    WHERE mi.id = v_item_id
      AND mi.merchant_id = p_merchant_id
      AND mi.is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;

    v_option_ids := COALESCE(it->'option_ids', '[]'::jsonb);
    IF jsonb_typeof(v_option_ids) <> 'array' THEN
      RAISE EXCEPTION 'รูปแบบตัวเลือกอาหารไม่ถูกต้อง';
    END IF;

    SELECT COUNT(*)::integer,
           COUNT(DISTINCT value::bigint)::integer
      INTO v_option_count, v_distinct_option_count
    FROM jsonb_array_elements_text(v_option_ids) AS x(value);

    IF v_option_count <> v_distinct_option_count THEN
      RAISE EXCEPTION 'ไม่สามารถเลือกตัวเลือกเดิมซ้ำได้';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(v_option_ids) AS x(value)
      LEFT JOIN public.options o ON o.id = x.value::bigint
      LEFT JOIN public.option_groups og ON og.id = o.group_id
      WHERE o.id IS NULL OR og.id IS NULL OR og.item_id <> v_item_id
    ) THEN
      RAISE EXCEPTION 'มีตัวเลือกที่ไม่ตรงกับเมนูอาหารนี้';
    END IF;

    FOR g IN
      SELECT og.id, og.name, og.min_select, og.max_select, og.is_required
      FROM public.option_groups og
      WHERE og.item_id = v_item_id
    LOOP
      SELECT COUNT(*)::integer INTO v_selected_count
      FROM public.options o
      WHERE o.group_id = g.id
        AND o.id IN (
          SELECT value::bigint
          FROM jsonb_array_elements_text(v_option_ids) AS x(value)
        );

      IF v_selected_count < GREATEST(COALESCE(g.min_select,0), CASE WHEN g.is_required THEN 1 ELSE 0 END) THEN
        RAISE EXCEPTION 'กรุณาเลือกตัวเลือกให้ครบในกลุ่ม: %', g.name;
      END IF;

      IF g.max_select IS NOT NULL AND v_selected_count > g.max_select THEN
        RAISE EXCEPTION 'เลือกตัวเลือกเกินจำนวนที่กำหนดในกลุ่ม: %', g.name;
      END IF;
    END LOOP;

    SELECT COALESCE(SUM(o.extra_price),0) INTO v_extra
    FROM public.options o
    WHERE o.id IN (
      SELECT value::bigint
      FROM jsonb_array_elements_text(v_option_ids) AS x(value)
    );

    v_sum := v_sum + (v_price + v_extra) * v_qty;
  END LOOP;

  RETURN ROUND(v_sum, 2);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_cancel_order_by_customer(p_order_id bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_ord public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิก 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ord
  FROM public.orders
  WHERE id = p_order_id AND customer_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;

  IF v_ord.status NOT IN ('placed'::public.order_status, 'pending_payment'::public.order_status) THEN
    RAISE EXCEPTION 'ร้านค้ารับออเดอร์แล้ว หรือออเดอร์ไม่อยู่ในสถานะที่ยกเลิกได้';
  END IF;

  IF v_ord.payment_status = 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์ชำระเงินแล้ว ต้องให้แอดมินตรวจสอบการคืนเงินก่อน';
  END IF;

  UPDATE public.orders
  SET status = 'cancelled'::public.order_status,
      cancel_reason = v_reason,
      cancelled_by = v_me,
      cancelled_at = now()
  WHERE id = p_order_id;

  -- A pending slip must not remain in the admin payment queue after cancellation.
  UPDATE public.payments
  SET status = 'rejected', paid_at = NULL
  WHERE order_id = p_order_id AND status = 'pending';

  INSERT INTO public.notifications(user_id, title, body, order_id)
  VALUES (
    v_ord.merchant_id,
    'ลูกค้ายกเลิกออเดอร์',
    'ออเดอร์ ' || COALESCE(v_ord.order_no, p_order_id::text) || ' ถูกยกเลิก เหตุผล: ' || v_reason,
    p_order_id
  );

  PERFORM public.fn_log('CANCEL_ORDER', 'order', p_order_id,
    COALESCE(v_ord.order_no, p_order_id::text) || ' : ' || v_reason);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_assign(p_complaint_id bigint, p_priority smallint DEFAULT NULL::smallint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_code VARCHAR(20);
BEGIN
  IF NOT fn_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED');
  END IF;

  UPDATE complaints
     SET assigned_to = v_me,
         priority    = COALESCE(p_priority, priority),
         status      = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END,
         updated_at  = now()
   WHERE id = p_complaint_id
   RETURNING ticket_code INTO v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND');
  END IF;
  RETURN jsonb_build_object('ok', true, 'ticket_code', v_code);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_create(p_subject character varying, p_detail text, p_category complaint_category DEFAULT 'other'::complaint_category, p_order_id bigint DEFAULT NULL::bigint, p_against_id bigint DEFAULT NULL::bigint, p_images text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_code VARCHAR(20); v_id BIGINT;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  -- อ้างออเดอร์ได้เฉพาะออเดอร์ที่ตัวเองเกี่ยวข้องจริง
  IF p_order_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM orders
       WHERE id = p_order_id
         AND v_me IN (customer_id, merchant_id, rider_id)
     ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER');
  END IF;

  v_code := 'DR-' || to_char(now(),'YYMMDD') || '-' ||
            lpad((floor(random()*10000))::TEXT, 4, '0');

  INSERT INTO complaints (ticket_code, order_id, reporter_id, against_id,
                          category, subject, detail, images)
  VALUES (v_code, p_order_id, v_me, p_against_id,
          p_category, p_subject, p_detail, COALESCE(p_images,'{}'))
  RETURNING id INTO v_id;

  INSERT INTO complaint_messages (complaint_id, sender_id, message, images)
  VALUES (v_id, v_me, p_detail, COALESCE(p_images,'{}'));

  PERFORM fn_notify(v_me, 'complaint', 'รับเรื่องร้องเรียนแล้ว',
    'เลขที่ตั๋ว ' || v_code || ' ทีมงานกำลังตรวจสอบให้ครับ',
    jsonb_build_object('complaint_id', v_id, 'ticket_code', v_code));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'ticket_code', v_code);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_detail(p_complaint_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_admin BOOLEAN := fn_is_admin(); v JSONB;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  SELECT jsonb_build_object(
    'ok', true, 'is_admin_view', v_admin,
    'complaint', jsonb_build_object(
      'id', c.id, 'ticket_code', c.ticket_code, 'subject', c.subject,
      'detail', c.detail, 'category', c.category, 'status', c.status,
      'priority', c.priority, 'images', c.images,
      'order_id', c.order_id, 'order_no', o.order_no,
      'order_total',   CASE WHEN v_admin THEN o.total_amount END,
      'reporter_id',   CASE WHEN v_admin THEN c.reporter_id END,
      'reporter_name', CASE WHEN v_admin THEN ru.full_name END,
      'reporter_role', CASE WHEN v_admin THEN ru.role::TEXT END,
      'against_id',    CASE WHEN v_admin THEN c.against_id END,
      'against_name',  CASE WHEN v_admin THEN au.full_name END,
      'assigned_to',   CASE WHEN v_admin THEN c.assigned_to END,
      'resolution', c.resolution, 'refund_amount', c.refund_amount,
      'resolved_at', c.resolved_at, 'created_at', c.created_at
    ),
    'messages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', m.id, 'sender_id', m.sender_id, 'sender_name', su.full_name,
               'sender_role', su.role::TEXT, 'message', m.message,
               'images', m.images, 'is_internal', m.is_internal,
               'created_at', m.created_at
             ) ORDER BY m.created_at)
      FROM complaint_messages m
      JOIN users su ON su.id = m.sender_id
      WHERE m.complaint_id = c.id
        AND (v_admin OR m.is_internal = false)      -- 🔒 บันทึกภายในไม่หลุด
    ), '[]'::jsonb)
  ) INTO v
  FROM complaints c
  JOIN users ru ON ru.id = c.reporter_id
  LEFT JOIN users  au ON au.id = c.against_id
  LEFT JOIN orders o  ON o.id  = c.order_id
  WHERE c.id = p_complaint_id
    AND (v_admin OR c.reporter_id = v_me);          -- 🔒 ไม่ใช่ของตัวเอง = ไม่เห็น

  IF v IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED');
  END IF;
  RETURN v;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_reply(p_complaint_id bigint, p_message text, p_images text[] DEFAULT '{}'::text[], p_internal boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me BIGINT := fn_uid(); v_admin BOOLEAN := fn_is_admin();
  v_owner BIGINT; v_status complaint_status; v_assigned BIGINT; v_code VARCHAR(20);
  v_internal BOOLEAN;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;
  IF p_message IS NULL OR length(trim(p_message)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'EMPTY_MESSAGE');
  END IF;

  SELECT reporter_id, status, assigned_to, ticket_code
    INTO v_owner, v_status, v_assigned, v_code
  FROM complaints WHERE id = p_complaint_id;

  IF NOT FOUND OR NOT (v_admin OR v_owner = v_me) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED');
  END IF;
  IF NOT v_admin AND v_status IN ('resolved','rejected','closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CASE_CLOSED');
  END IF;

  v_internal := v_admin AND COALESCE(p_internal, false);   -- 🔒 ผู้ใช้ตั้ง internal ไม่ได้

  INSERT INTO complaint_messages (complaint_id, sender_id, message, images, is_internal)
  VALUES (p_complaint_id, v_me, p_message, COALESCE(p_images,'{}'), v_internal);

  UPDATE complaints
     SET status = CASE WHEN v_admin AND status = 'open' THEN 'in_progress' ELSE status END,
         updated_at = now()
   WHERE id = p_complaint_id;

  IF NOT v_internal THEN
    IF v_admin AND v_owner <> v_me THEN
      PERFORM fn_notify(v_owner, 'complaint', 'มีข้อความใหม่ในเรื่องร้องเรียน',
        'ตั๋ว ' || v_code || ' : ' || left(p_message, 80),
        jsonb_build_object('complaint_id', p_complaint_id));
    ELSIF NOT v_admin AND v_assigned IS NOT NULL THEN
      PERFORM fn_notify(v_assigned, 'complaint', 'ลูกค้าตอบกลับในเคส',
        v_code || ' : ' || left(p_message, 80),
        jsonb_build_object('complaint_id', p_complaint_id));
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_resolve(p_complaint_id bigint, p_status complaint_status, p_resolution text, p_refund numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_reporter BIGINT; v_code VARCHAR(20);
BEGIN
  IF NOT fn_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED');
  END IF;
  IF p_status NOT IN ('resolved','rejected','closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
  END IF;

  UPDATE complaints
     SET status = p_status, resolution = p_resolution,
         refund_amount = GREATEST(COALESCE(p_refund, 0), 0),
         assigned_to = v_me, resolved_at = now(), updated_at = now()
   WHERE id = p_complaint_id
   RETURNING reporter_id, ticket_code INTO v_reporter, v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND');
  END IF;

  PERFORM fn_notify(v_reporter, 'complaint', 'เรื่องร้องเรียนได้ข้อสรุปแล้ว',
    'ตั๋ว ' || v_code || ' : ' || COALESCE(p_resolution, '-'),
    jsonb_build_object('complaint_id', p_complaint_id, 'refund', p_refund));

  RETURN jsonb_build_object('ok', true);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_create_merchant_profile(p_shop_name text, p_shop_slug text, p_phone text, p_address_text text, p_lat numeric, p_lng numeric, p_category text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_zone_id bigint DEFAULT NULL::bigint)
 RETURNS merchant_profiles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id bigint;
  v_role user_role;
  v_status user_status;
  v_profile public.merchant_profiles%ROWTYPE;
  v_slug text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED: กรุณาเข้าสู่ระบบก่อน';
  END IF;

  v_user_id := public.fn_my_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND: ไม่พบบัญชีผู้ใช้ที่เชื่อมกับการเข้าสู่ระบบ';
  END IF;

  SELECT u.role, u.status
    INTO v_role, v_status
  FROM public.users u
  WHERE u.id = v_user_id
    AND u.auth_uid = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_role <> 'merchant' THEN
    RAISE EXCEPTION 'MERCHANT_ONLY: ฟังก์ชันนี้สำหรับบัญชีร้านอาหารเท่านั้น';
  END IF;

  IF v_status IN ('suspended', 'banned') THEN
    RAISE EXCEPTION 'ACCOUNT_RESTRICTED: บัญชีนี้ถูกระงับหรือแบน';
  END IF;

  IF EXISTS (SELECT 1 FROM public.merchant_profiles m WHERE m.user_id = v_user_id) THEN
    RAISE EXCEPTION 'PROFILE_EXISTS: บัญชีนี้มีโปรไฟล์ร้านแล้ว';
  END IF;

  IF length(trim(coalesce(p_shop_name, ''))) < 2 OR length(trim(p_shop_name)) > 120 THEN
    RAISE EXCEPTION 'INVALID_SHOP_NAME: ชื่อร้านต้องมี 2-120 ตัวอักษร';
  END IF;

  v_slug := lower(trim(coalesce(p_shop_slug, '')));
  IF length(v_slug) < 3 OR length(v_slug) > 80 OR v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'INVALID_SHOP_SLUG: รหัสร้านต้องเป็น a-z, 0-9 และขีดกลาง โดยไม่มีช่องว่าง';
  END IF;

  IF length(regexp_replace(coalesce(p_phone, ''), '\s', '', 'g')) < 9
     OR length(regexp_replace(coalesce(p_phone, ''), '\s', '', 'g')) > 20 THEN
    RAISE EXCEPTION 'INVALID_PHONE: กรุณากรอกเบอร์โทรร้านให้ถูกต้อง';
  END IF;

  IF length(trim(coalesce(p_address_text, ''))) < 5 OR length(trim(p_address_text)) > 500 THEN
    RAISE EXCEPTION 'INVALID_ADDRESS: ที่อยู่ร้านต้องมี 5-500 ตัวอักษร';
  END IF;

  IF p_lat IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng IS NULL OR p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'INVALID_COORDINATES: พิกัดละติจูด/ลองจิจูดไม่ถูกต้อง';
  END IF;

  IF p_category IS NOT NULL AND length(trim(p_category)) > 80 THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: หมวดหมู่ยาวเกินไป';
  END IF;
  IF p_description IS NOT NULL AND length(p_description) > 2000 THEN
    RAISE EXCEPTION 'INVALID_DESCRIPTION: รายละเอียดร้านยาวเกินไป';
  END IF;

  IF p_zone_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.zones z WHERE z.id = p_zone_id AND z.is_active = true
  ) THEN
    RAISE EXCEPTION 'INVALID_ZONE: ไม่พบโซนที่เปิดใช้งาน';
  END IF;

  INSERT INTO public.merchant_profiles (
    user_id, shop_name, shop_slug, phone, address_text, lat, lng,
    category, description, zone_id, is_open, is_verified
  ) VALUES (
    v_user_id, trim(p_shop_name), v_slug, trim(p_phone), trim(p_address_text),
    p_lat, p_lng, nullif(trim(coalesce(p_category, '')), ''),
    nullif(trim(coalesce(p_description, '')), ''), p_zone_id, false, false
  )
  RETURNING * INTO v_profile;

  RETURN v_profile;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'SHOP_SLUG_TAKEN: รหัสร้านนี้มีผู้ใช้แล้ว กรุณาเลือกชื่ออื่น';
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_create_rider_profile(p_national_id text, p_license_no text, p_vehicle_type text, p_vehicle_plate text, p_bank_name text, p_bank_account text, p_zone text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_uid bigint; v_role public.user_role; v_status public.user_status;
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  v_uid := public.fn_my_user_id();
  select role,status into v_role,v_status from public.users where id=v_uid and auth_uid=auth.uid();
  if v_uid is null or v_role is distinct from 'rider'::public.user_role then raise exception 'ฟังก์ชันนี้ใช้ได้เฉพาะบัญชีไรเดอร์'; end if;
  if v_status in ('suspended'::public.user_status,'banned'::public.user_status) then raise exception 'บัญชีนี้ถูกระงับการใช้งาน'; end if;
  if exists(select 1 from public.rider_profiles where user_id=v_uid) then raise exception 'บัญชีนี้ส่งข้อมูลไรเดอร์แล้ว'; end if;
  if coalesce(p_national_id,'') !~ '^[0-9]{13}$' then raise exception 'กรุณากรอกเลขบัตรประชาชน 13 หลัก'; end if;
  if coalesce(length(trim(p_vehicle_type)),0)<2 or coalesce(length(trim(p_vehicle_plate)),0)<2 then raise exception 'กรุณากรอกประเภทรถและทะเบียนรถ'; end if;
  if coalesce(length(trim(p_bank_name)),0)<2 or coalesce(length(trim(p_bank_account)),0)<4 then raise exception 'กรุณากรอกธนาคารและเลขบัญชีรับเงิน'; end if;
  insert into public.rider_profiles(user_id,national_id,license_no,vehicle_type,vehicle_plate,bank_name,bank_account,zone,is_online,is_verified)
  values(v_uid,p_national_id,nullif(trim(p_license_no),''),trim(p_vehicle_type),trim(p_vehicle_plate),trim(p_bank_name),trim(p_bank_account),nullif(trim(p_zone),''),false,false);
end; $function$;

CREATE OR REPLACE FUNCTION public.fn_customer_payment_due(p_order_id bigint)
 RETURNS TABLE(payment_part text, amount numeric, total_amount numeric, payment_plan text, payment_pending boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_o public.orders%ROWTYPE;
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id AND customer_id=v_me;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.payment_status='paid'::public.payment_status THEN
    RETURN QUERY SELECT 'paid'::text,0::numeric,v_o.total_amount,v_o.payment_plan,false;
    RETURN;
  END IF;
  IF v_o.payment_plan='deposit' THEN
    IF EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=v_o.id AND p.payment_part='deposit' AND p.status='paid') THEN
      v_part := 'balance';
      v_amount := round(v_o.total_amount - round(v_o.total_amount/2,2),2);
    ELSE
      v_part := 'deposit';
      v_amount := round(v_o.total_amount/2,2);
    END IF;
  ELSE
    v_part := 'full';
    v_amount := round(v_o.total_amount,2);
  END IF;
  RETURN QUERY SELECT v_part,v_amount,v_o.total_amount,v_o.payment_plan,
    EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=v_o.id AND p.payment_part=v_part AND p.status='pending');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_customer_refund_status(p_order_id bigint)
 RETURNS TABLE(refund_id bigint, order_id bigint, amount numeric, reason text, refund_status text, requested_at timestamp with time zone, resolved_at timestamp with time zone, external_reference text, admin_note text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_customer_id bigint := public.fn_my_user_id();
BEGIN
  IF v_customer_id IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = p_order_id AND o.customer_id = v_customer_id
  ) THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;

  RETURN QUERY
  SELECT rr.id, rr.order_id, rr.amount, rr.reason, rr.status,
         rr.requested_at, rr.resolved_at, rr.external_reference,
         NULL::text AS admin_note
  FROM public.refund_requests rr
  WHERE rr.order_id = p_order_id
    AND rr.customer_id = v_customer_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_customer_request_refund(p_order_id bigint, p_reason text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_customer_id bigint := public.fn_my_user_id();
  v_order public.orders%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason,''));
  v_refund_id bigint;
BEGIN
  IF v_customer_id IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และเหตุผล 3–500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id AND customer_id = v_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;

  IF v_order.payment_status <> 'paid'::public.payment_status
     OR v_order.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ขอคืนเงินได้เฉพาะออเดอร์ที่ชำระแบบไม่ใช่เงินสดและสถานะชำระแล้ว';
  END IF;

  IF v_order.status NOT IN ('cancelled'::public.order_status,'merchant_rejected'::public.order_status) THEN
    RAISE EXCEPTION 'ออเดอร์ต้องถูกยกเลิกหรือร้านค้าปฏิเสธก่อนจึงขอคืนเงินได้';
  END IF;

  SELECT * INTO v_payment
  FROM public.payments
  WHERE order_id = p_order_id AND status = 'paid'
  ORDER BY paid_at DESC NULLS LAST, id DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบรายการชำระเงินจริงที่ยืนยันแล้ว';
  END IF;

  INSERT INTO public.refund_requests(order_id,payment_id,customer_id,amount,reason)
  VALUES (p_order_id,v_payment.id,v_customer_id,v_payment.amount,v_reason)
  RETURNING id INTO v_refund_id;

  PERFORM public.fn_log('REFUND_REQUEST','refund_request',v_refund_id,
    'ลูกค้าขอคืนเงินออเดอร์ ' || COALESCE(v_order.order_no,p_order_id::text));

  RETURN v_refund_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_delivery_fee(p_distance numeric, p_version integer DEFAULT 1)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
  t   pricing_tiers%ROWTYPE;
  fee NUMERIC;
  extra_km NUMERIC;
  step_meters INTEGER;
BEGIN
  IF p_distance IS NULL OR p_distance < 0 THEN
    RAISE EXCEPTION 'ระยะทางไม่ถูกต้อง';
  END IF;

  SELECT * INTO t FROM pricing_tiers
  WHERE is_active AND version = p_version
    AND (max_km IS NULL OR p_distance <= max_km)
  ORDER BY min_km ASC LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบเรทค่าส่งสำหรับระยะ % กม.', p_distance;
  END IF;

  fee := t.base_fare;
  IF t.base_at_km IS NOT NULL THEN
    extra_km := GREATEST(p_distance - t.base_at_km, 0);
    IF t.min_km = 1.00 AND t.max_km = 1.50 THEN
      step_meters := CEIL(ROUND(extra_km * 1000) / 100.0)::INT;
      fee := fee + step_meters;
    ELSIF t.min_km = 1.50 AND t.max_km = 2.50 THEN
      step_meters := CEIL(ROUND(extra_km * 1000) / 200.0)::INT;
      fee := fee + step_meters;
    ELSE
      fee := fee + extra_km * t.per_km_rate;
    END IF;
  END IF;

  RETURN TRUNC(fee)::INT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_distance_km(a_lat numeric, a_lng numeric, b_lat numeric, b_lng numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT ROUND((6371 * acos(LEAST(1,
      cos(radians(a_lat)) * cos(radians(b_lat)) *
      cos(radians(b_lng) - radians(a_lng)) +
      sin(radians(a_lat)) * sin(radians(b_lat))
  )))::NUMERIC, 2);
$function$;

CREATE OR REPLACE FUNCTION public.fn_gen_order_no()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.order_no IS NULL OR NEW.order_no = '' THEN
    NEW.order_no := 'DR' || to_char(now() AT TIME ZONE 'Asia/Bangkok','YYMMDD')
                    || '-' || lpad(nextval('seq_order_no')::TEXT, 6, '0');
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_get_merchant_monthly_gp_rate(p_merchant_id bigint, p_check_time timestamp with time zone DEFAULT now())
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_month_start timestamptz;
  v_next_month timestamptz;
  v_order_seq integer;
  v_gp numeric;
BEGIN
  v_month_start := date_trunc('month', p_check_time AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
  v_next_month := (date_trunc('month', p_check_time AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';

  SELECT COUNT(*)::integer + 1
    INTO v_order_seq
  FROM public.orders
  WHERE merchant_id = p_merchant_id
    AND status = 'delivered'
    AND payment_status = 'paid'
    AND delivered_at >= v_month_start
    AND delivered_at < v_next_month
    AND gp_excluded = false;

  SELECT gp_percent INTO v_gp
  FROM public.gp_tiers
  WHERE is_active AND min_monthly_orders <= v_order_seq
  ORDER BY min_monthly_orders DESC
  LIMIT 1;

  IF v_gp IS NULL THEN
    SELECT gp_percent INTO v_gp
    FROM public.gp_tiers
    WHERE is_active
    ORDER BY min_monthly_orders ASC
    LIMIT 1;
  END IF;

  RETURN COALESCE(v_gp, 5.00);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_guard_high_value_cash_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.total_amount > 500 AND NEW.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์ยอดรวมเกิน 500 บาท ต้องชำระผ่านการโอน/ช่องทางออนไลน์ก่อน ไม่รองรับเงินสดปลายทาง';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.admin_profiles ap ON ap.user_id = u.id
    WHERE u.auth_uid = auth.uid()
      AND u.role = 'admin'::public.user_role
      AND u.status = 'active'::public.user_status
      AND ap.is_active = true
      AND ap.admin_level = 'owner'
      AND COALESCE(ap.permissions->>'all','false') = 'true'
  );
$function$;

CREATE OR REPLACE FUNCTION public.fn_link_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.users
     SET auth_uid = NEW.id
   WHERE auth_uid IS NULL
     AND lower(email) = lower(NEW.email);
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_list_shops(p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric)
 RETURNS TABLE(user_id bigint, shop_name character varying, shop_slug character varying, category character varying, cover_url text, is_open boolean, prep_time_min integer, rating_avg numeric, rating_count integer, distance_km numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT * FROM (
    SELECT m.user_id, m.shop_name, m.shop_slug, m.category,
           m.cover_url, m.is_open, m.prep_time_min,
           m.rating_avg, m.rating_count,
           CASE WHEN p_lat IS NULL OR p_lng IS NULL THEN NULL
                ELSE fn_distance_km(p_lat, p_lng, m.lat, m.lng) END AS distance_km
    FROM merchant_profiles m
    WHERE m.is_verified = true
  ) q
  ORDER BY q.is_open DESC, q.distance_km ASC NULLS LAST, q.rating_avg DESC;
$function$;

CREATE OR REPLACE FUNCTION public.fn_log(p_action text, p_type text, p_id bigint, p_detail text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
  VALUES (fn_my_user_id(), p_action, p_type, p_id, p_detail);
$function$;

CREATE OR REPLACE FUNCTION public.fn_log_status()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO order_status_history(order_id, from_status, to_status)
    VALUES (NEW.id, OLD.status, NEW.status);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_me()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v JSONB;
BEGIN
  SELECT jsonb_build_object(
    'ok',          true,
    'id',          u.id,
    'full_name',   u.full_name,
    'email',       u.email,
    'role',        u.role,
    'is_admin',    (u.role = 'admin'),
    'is_rider',    EXISTS (SELECT 1 FROM rider_profiles    rp WHERE rp.user_id = u.id),
    'is_merchant', EXISTS (SELECT 1 FROM merchant_profiles mp WHERE mp.user_id = u.id),
    'unread',      (SELECT COUNT(*)::INT FROM notifications n
                     WHERE n.user_id = u.id AND n.is_read = false)
  ) INTO v
  FROM public.users u
  WHERE u.auth_uid = auth.uid();

  IF v IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_LINKED');
  END IF;
  RETURN v;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_merchant_set_open(p_is_open boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id bigint;
  v_verified boolean;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;
  if public.fn_my_role() <> 'merchant'::public.user_role then
    raise exception 'เฉพาะบัญชีร้านค้าเท่านั้นที่เปลี่ยนสถานะร้านได้';
  end if;
  v_user_id := public.fn_my_user_id();
  if v_user_id is null then
    raise exception 'ไม่พบบัญชีผู้ใช้';
  end if;
  if not exists (
    select 1 from public.users u
    where u.id = v_user_id and u.status = 'active'::public.user_status
  ) then
    raise exception 'บัญชีร้านค้ายังไม่ได้รับอนุมัติหรือไม่ได้เปิดใช้งาน';
  end if;
  select m.is_verified into v_verified
  from public.merchant_profiles m where m.user_id = v_user_id;
  if coalesce(v_verified, false) = false then
    raise exception 'ร้านค้ายังไม่ได้รับการอนุมัติ';
  end if;
  update public.merchant_profiles
  set is_open = p_is_open
  where user_id = v_user_id;
  if not found then
    raise exception 'ไม่พบข้อมูลร้านค้า';
  end if;
  return p_is_open;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fn_merchant_set_order_status(p_order_id bigint, p_new order_status, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_o public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: merchant login required' USING ERRCODE = '42501';
  END IF;

  v_me := public.fn_my_user_id();
  v_role := public.fn_my_role();

  IF v_me IS NULL OR v_role IS DISTINCT FROM 'merchant'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: merchant role required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR p_new IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และสถานะใหม่' USING ERRCODE = '22023';
  END IF;

  IF p_new NOT IN (
    'merchant_accepted'::public.order_status,
    'merchant_rejected'::public.order_status,
    'preparing'::public.order_status,
    'ready_for_pickup'::public.order_status
  ) THEN
    RAISE EXCEPTION 'ร้านค้าไม่สามารถเปลี่ยนเป็นสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;

  SELECT u.status, mp.is_verified
    INTO v_user_status, v_verified
  FROM public.users u
  JOIN public.merchant_profiles mp ON mp.user_id = u.id
  WHERE u.id = v_me
    AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, mp;

  IF NOT FOUND
     OR v_user_status IS DISTINCT FROM 'active'::public.user_status
     OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีร้านค้ายังไม่ผ่านการอนุมัติหรือไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_o
  FROM public.orders
  WHERE id = p_order_id
    AND merchant_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้หรือออเดอร์ไม่ได้เป็นของร้านคุณ' USING ERRCODE = '42501';
  END IF;

  IF p_new = 'merchant_accepted' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'รับออเดอร์ได้เฉพาะออเดอร์ที่รอร้านยืนยัน';
    END IF;
    IF v_o.payment_method <> 'cash'::public.payment_method
       AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;

    UPDATE public.orders
    SET status = 'merchant_accepted'::public.order_status,
        accepted_at = now()
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (v_o.customer_id, 'ร้านค้ารับออเดอร์แล้ว', 'ร้านค้ากำลังเตรียมออเดอร์ของคุณ', p_order_id);

  ELSIF p_new = 'merchant_rejected' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'ปฏิเสธได้เฉพาะออเดอร์ที่ยังรอร้านยืนยัน';
    END IF;
    IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
      RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธ 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
    END IF;

    UPDATE public.orders
    SET status = 'merchant_rejected'::public.order_status,
        cancel_reason = v_reason,
        cancelled_by = v_me,
        cancelled_at = now()
    WHERE id = p_order_id;

    UPDATE public.payments
    SET status = 'rejected', paid_at = NULL
    WHERE order_id = p_order_id AND status = 'pending';

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (
      v_o.customer_id,
      'ร้านค้าไม่สามารถรับออเดอร์ได้',
      'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status
        THEN ' หากชำระเงินแล้ว กรุณาส่งคำขอคืนเงินในแอป' ELSE '' END,
      p_order_id
    );

    PERFORM public.fn_log('MERCHANT_REJECT_ORDER', 'order', p_order_id,
      COALESCE(v_o.order_no, p_order_id::text) || ' : ' || v_reason);

  ELSIF p_new = 'preparing' THEN
    IF v_o.status <> 'merchant_accepted'::public.order_status THEN
      RAISE EXCEPTION 'เริ่มเตรียมอาหารได้หลังจากรับออเดอร์แล้วเท่านั้น';
    END IF;

    UPDATE public.orders
    SET status = 'preparing'::public.order_status
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (v_o.customer_id, 'ร้านค้ากำลังเตรียมอาหาร', 'ร้านค้าเริ่มเตรียมออเดอร์ของคุณแล้ว', p_order_id);

  ELSIF p_new = 'ready_for_pickup' THEN
    IF v_o.status <> 'preparing'::public.order_status THEN
      RAISE EXCEPTION 'แจ้งอาหารพร้อมรับได้หลังเริ่มเตรียมอาหารแล้วเท่านั้น';
    END IF;

    UPDATE public.orders
    SET status = 'ready_for_pickup'::public.order_status,
        ready_at = now()
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (v_o.customer_id, 'อาหารพร้อมรับแล้ว', 'ร้านค้าเตรียมอาหารเสร็จแล้ว กำลังรอไรเดอร์', p_order_id);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_my_complaints(p_limit integer DEFAULT 30)
 RETURNS TABLE(id bigint, ticket_code character varying, subject character varying, category complaint_category, status complaint_status, order_id bigint, refund_amount numeric, created_at timestamp with time zone, msg_count integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT c.id, c.ticket_code, c.subject, c.category, c.status,
         c.order_id, c.refund_amount, c.created_at,
         (SELECT COUNT(*)::INT FROM complaint_messages m
           WHERE m.complaint_id = c.id AND m.is_internal = false)
  FROM complaints c
  WHERE c.reporter_id = fn_uid()
  ORDER BY c.created_at DESC
  LIMIT LEAST(COALESCE(p_limit, 30), 100);
$function$;

CREATE OR REPLACE FUNCTION public.fn_my_profile()
 RETURNS TABLE(id bigint, full_name character varying, role user_role, status user_status, auth_uid uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select u.id, u.full_name, u.role, u.status, u.auth_uid
  from public.users as u
  where u.auth_uid = auth.uid()
    and auth.uid() is not null
  limit 1
$function$;

CREATE OR REPLACE FUNCTION public.fn_my_role()
 RETURNS user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT role FROM users WHERE auth_uid = auth.uid() LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.fn_my_user_id()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT id FROM users WHERE auth_uid = auth.uid() LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify(p_user_id bigint, p_type notif_type, p_title character varying, p_body text DEFAULT NULL::text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO notifications (user_id, type, title, body, data)
  VALUES (p_user_id, p_type, p_title, p_body, COALESCE(p_data,'{}'::jsonb))
  RETURNING id;
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify_list(p_limit integer DEFAULT 30)
 RETURNS TABLE(id bigint, type notif_type, title character varying, body text, data jsonb, is_read boolean, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT n.id, n.type, n.title, n.body, n.data, n.is_read, n.created_at
  FROM notifications n
  WHERE n.user_id = fn_uid()
  ORDER BY n.created_at DESC
  LIMIT LEAST(COALESCE(p_limit, 30), 100);
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify_read(p_id bigint DEFAULT NULL::bigint)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH upd AS (
    UPDATE notifications
       SET is_read = true, read_at = now()
     WHERE user_id = fn_uid()
       AND is_read = false
       AND (p_id IS NULL OR id = p_id)
    RETURNING 1
  ) SELECT COUNT(*)::INT FROM upd;
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify_unread()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COUNT(*)::INT FROM notifications
  WHERE user_id = fn_uid() AND is_read = false;
$function$;

CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name',  m.shop_name,
      'shop_phone', m.phone,
      'shop_slug',  m.shop_slug,
      'rider_name', ru.full_name,
      'rider_phone', ru.phone,
      'rider_plate', rp.vehicle_plate,
      'has_review', EXISTS (SELECT 1 FROM reviews WHERE order_id = o.id),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name, 'quantity', oi.quantity,
          'line_total', oi.line_total, 'note', oi.note,
          'options', COALESCE((SELECT jsonb_agg(oo.option_name)
                       FROM order_item_options oo WHERE oo.order_item_id = oi.id), '[]'::jsonb)
        )) FROM order_items oi WHERE oi.order_id = o.id), '[]'::jsonb)
    )
  FROM orders o
  JOIN merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN users ru ON ru.id = o.rider_id
  LEFT JOIN rider_profiles rp ON rp.user_id = o.rider_id
  WHERE o.id = p_order_id
    AND (o.customer_id = fn_my_user_id() OR o.merchant_id = fn_my_user_id()
         OR o.rider_id = fn_my_user_id() OR fn_my_role() = 'admin');
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_admin_access_audit(p_limit integer DEFAULT 100)
 RETURNS TABLE(audit_id bigint, actor_id bigint, actor_name character varying, target_user_id bigint, target_name character varying, action text, old_permissions jsonb, new_permissions jsonb, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'limit must be between 1 and 500' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT a.id,a.actor_id,actor.full_name,a.target_user_id,target.full_name,
         a.action,a.old_permissions,a.new_permissions,a.created_at
  FROM public.admin_access_audit a
  JOIN public.users actor ON actor.id=a.actor_id
  JOIN public.users target ON target.id=a.target_user_id
  ORDER BY a.created_at DESC,a.id DESC
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_can_review_company_expenses()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_list_admins()
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, email character varying, admin_level character varying, permissions jsonb, is_active boolean, account_status user_status, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN QUERY
  SELECT u.id,u.full_name,u.phone,u.email,ap.admin_level,ap.permissions,ap.is_active,u.status,u.created_at
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id=ap.user_id
  ORDER BY CASE WHEN ap.admin_level='owner' THEN 0 ELSE 1 END, u.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_review_company_expense(p_expense_id bigint, p_approve boolean, p_review_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner bigint := public.fn_assert_owner();
  v_note text := btrim(COALESCE(p_review_note,''));
  v_expense public.company_expenses%ROWTYPE;
BEGIN
  IF p_expense_id IS NULL OR p_approve IS NULL OR length(v_note)>1000 THEN
    RAISE EXCEPTION 'ข้อมูลตรวจสอบรายจ่ายไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_expense FROM public.company_expenses WHERE id=p_expense_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการรายจ่าย' USING ERRCODE = 'P0002'; END IF;
  IF v_expense.status <> 'submitted' THEN RAISE EXCEPTION 'รายการนี้ได้รับการตรวจสอบแล้ว'; END IF;
  IF NOT p_approve AND length(v_note)<3 THEN RAISE EXCEPTION 'กรุณาระบุเหตุผลเมื่อไม่อนุมัติ'; END IF;
  UPDATE public.company_expenses
  SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
      reviewed_by=v_owner,reviewed_at=now(),review_note=NULLIF(v_note,'')
  WHERE id=p_expense_id;
  PERFORM public.fn_log(CASE WHEN p_approve THEN 'COMPANY_EXPENSE_APPROVED' ELSE 'COMPANY_EXPENSE_REJECTED' END,
    'company_expense',p_expense_id,COALESCE(NULLIF(v_note,''),'owner reviewed'));
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_revoke_admin(p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner bigint := public.fn_assert_owner();
  v_old_permissions jsonb;
BEGIN
  IF p_user_id IS NULL OR p_user_id = v_owner OR p_user_id = 1 THEN
    RAISE EXCEPTION 'ไม่สามารถถอดสิทธิ์เจ้าของระบบได้' USING ERRCODE = '42501';
  END IF;

  SELECT permissions INTO v_old_permissions
  FROM public.admin_profiles
  WHERE user_id = p_user_id AND admin_level <> 'owner' AND is_active = true
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบแอดมินที่ยังมีสิทธิ์ใช้งาน' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.admin_profiles SET is_active = false WHERE user_id = p_user_id;
  -- Revoke admin access but keep the account usable as a regular customer.
  UPDATE public.users
  SET role = 'customer'::public.user_role,
      status = 'active'::public.user_status,
      updated_at = now()
  WHERE id = p_user_id AND role = 'admin'::public.user_role;

  INSERT INTO public.admin_access_audit(actor_id,target_user_id,action,old_permissions,new_permissions)
  VALUES (v_owner,p_user_id,'ADMIN_REVOKED',v_old_permissions,NULL);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_upsert_admin(p_user_id bigint, p_permissions jsonb, p_admin_level text DEFAULT 'staff'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner bigint := public.fn_assert_owner();
  v_old_permissions jsonb;
  v_role public.user_role;
  v_status public.user_status;
  v_level text := lower(btrim(COALESCE(p_admin_level,'staff')));
  v_allowed text[] := ARRAY['users.verify','payments.verify','refunds.view','refunds.resolve','orders.view','orders.cancel','finance.read','finance.expenses.manage'];
  v_key text;
BEGIN
  IF p_user_id IS NULL OR p_user_id = v_owner THEN
    RAISE EXCEPTION 'ไม่สามารถเพิ่มหรือแก้ไขสิทธิ์เจ้าของระบบผ่านเมนูนี้ได้' USING ERRCODE = '22023';
  END IF;
  IF v_level <> 'staff' THEN
    RAISE EXCEPTION 'ระดับที่สร้างได้ต้องเป็น staff; สิทธิ์ owner มีได้เพียงเจ้าของระบบ' USING ERRCODE = '22023';
  END IF;
  IF p_permissions IS NULL OR jsonb_typeof(p_permissions) <> 'object' THEN
    RAISE EXCEPTION 'สิทธิ์ต้องอยู่ในรูปแบบ JSON object' USING ERRCODE = '22023';
  END IF;
  IF p_permissions ? 'all' THEN
    RAISE EXCEPTION 'ห้ามกำหนดสิทธิ์ all ให้พนักงาน' USING ERRCODE = '42501';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_permissions)
  LOOP
    IF NOT (v_key = ANY(v_allowed)) THEN
      RAISE EXCEPTION 'ไม่รู้จักสิทธิ์: %', v_key USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_permissions->v_key) <> 'boolean' THEN
      RAISE EXCEPTION 'ค่าสิทธิ์ต้องเป็น true/false: %', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT role, status INTO v_role, v_status
  FROM public.users
  WHERE id = p_user_id AND auth_uid IS NOT NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบผู้ใช้ที่เชื่อมกับระบบเข้าสู่ระบบแล้ว' USING ERRCODE = 'P0002';
  END IF;
  IF v_role NOT IN ('customer'::public.user_role, 'admin'::public.user_role) THEN
    RAISE EXCEPTION 'เพิ่มแอดมินได้เฉพาะบัญชีลูกค้าหรือบัญชีแอดมินเดิม เพื่อไม่กระทบโปรไฟล์ร้าน/ไรเดอร์' USING ERRCODE = '22023';
  END IF;
  IF v_status IN ('banned'::public.user_status) THEN
    RAISE EXCEPTION 'ไม่สามารถให้สิทธิ์แอดมินแก่บัญชีที่ถูกแบน' USING ERRCODE = '42501';
  END IF;

  SELECT permissions INTO v_old_permissions
  FROM public.admin_profiles WHERE user_id = p_user_id;

  UPDATE public.users
  SET role = 'admin'::public.user_role, status = 'active'::public.user_status, updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.admin_profiles(user_id, admin_level, permissions, is_active)
  VALUES (p_user_id, 'staff', p_permissions, true)
  ON CONFLICT (user_id) DO UPDATE
  SET admin_level = 'staff', permissions = EXCLUDED.permissions, is_active = true;

  INSERT INTO public.admin_access_audit(actor_id,target_user_id,action,old_permissions,new_permissions)
  VALUES (
    v_owner,p_user_id,
    CASE WHEN v_old_permissions IS NULL THEN 'ADMIN_GRANTED' ELSE 'ADMIN_PERMISSIONS_UPDATED' END,
    v_old_permissions,p_permissions
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_phone_exists(p_phone character varying)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM users WHERE phone = p_phone);
$function$;

CREATE OR REPLACE FUNCTION public.fn_place_order(p_merchant_id bigint, p_address_id bigint, p_items jsonb, p_payment_method payment_method, p_note text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_cust bigint := public.fn_uid();
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_dist numeric;
  v_fee integer;
  v_sub numeric;
  v_pf integer;
  v_gp numeric;
  v_gp_amt numeric;
  v_ver integer;
  v_status public.order_status;
  v_order_id bigint;
  v_oi_id bigint;
  it jsonb;
  v_price numeric;
  v_name varchar;
  v_qty integer;
  v_extra numeric;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_cust
      AND u.auth_uid = auth.uid()
      AND u.role = 'customer'::public.user_role
      AND u.status = 'active'::public.user_status
  ) THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า หรือรูปแบบตะกร้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method IS NULL THEN
    RAISE EXCEPTION 'กรุณาเลือกวิธีชำระเงิน' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกิน 1000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.customer_profiles
    WHERE user_id = v_cust AND is_blacklisted
  ) THEN
    RAISE EXCEPTION 'บัญชีของคุณถูกระงับการสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO m
  FROM public.merchant_profiles
  WHERE user_id = p_merchant_id;

  IF NOT FOUND OR NOT m.is_verified THEN
    RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน';
  END IF;
  IF NOT m.is_open THEN
    RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ';
  END IF;

  SELECT * INTO a
  FROM public.addresses
  WHERE id = p_address_id AND user_id = v_cust;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบที่อยู่จัดส่งของบัญชีนี้';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));

  v_ver := COALESCE(
    (SELECT value::integer FROM public.app_settings WHERE key = 'pricing_version'),
    1
  );
  v_dist := public.fn_distance_km(m.lat, m.lng, a.lat, a.lng);
  v_fee := public.fn_delivery_fee(v_dist, v_ver);
  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);
  v_pf := public.fn_platform_fee(v_sub);

  -- Cash is not allowed when the final amount exceeds the agreed 500 THB threshold.
  IF p_payment_method = 'cash'::public.payment_method
     AND round(v_sub + v_fee + v_pf, 2) > 500 THEN
    RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ต้องชำระด้วยการโอนเงินหรือพร้อมเพย์';
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := round(v_sub * v_gp / 100, 2);

  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method
      THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  INSERT INTO public.orders (
    customer_id, merchant_id, status,
    pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee,
    total_amount, gp_percent, gp_amount, merchant_payout, rider_payout,
    payment_method, payment_status, note
  ) VALUES (
    v_cust, p_merchant_id, v_status,
    m.lat, m.lng, m.address_text,
    a.lat, a.lng, a.address_text, a.detail,
    COALESCE(a.contact_phone, (SELECT u.phone FROM public.users u WHERE u.id = v_cust)),
    v_dist, v_ver, v_fee, v_sub, v_pf,
    round(v_sub + v_fee + v_pf, 2), v_gp, v_gp_amt,
    round(v_sub - v_gp_amt, 2), v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(trim(p_note), '')
  )
  RETURNING id INTO v_order_id;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price
    FROM public.menu_items mi
    WHERE mi.id = (it->>'item_id')::bigint
      AND mi.merchant_id = p_merchant_id
      AND mi.is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;

    v_qty := COALESCE((it->>'quantity')::integer, 1);
    IF v_qty < 1 OR v_qty > 99 THEN
      RAISE EXCEPTION 'จำนวนอาหารต้องอยู่ระหว่าง 1 ถึง 99' USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra
    FROM public.options o
    WHERE o.id IN (
      SELECT value::bigint
      FROM jsonb_array_elements_text(COALESCE(it->'option_ids','[]'::jsonb)) AS x(value)
    );

    INSERT INTO public.order_items (
      order_id, item_id, item_name, unit_price, quantity, line_total, note
    ) VALUES (
      v_order_id, (it->>'item_id')::bigint, v_name, v_price, v_qty,
      round((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note','')
    )
    RETURNING id INTO v_oi_id;

    INSERT INTO public.order_item_options(order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price
    FROM public.options o
    WHERE o.id IN (
      SELECT value::bigint
      FROM jsonb_array_elements_text(COALESCE(it->'option_ids','[]'::jsonb)) AS x(value)
    );
  END LOOP;

  PERFORM public.fn_notify(
    p_merchant_id,
    'order',
    'มีออเดอร์ใหม่เข้ามา',
    'ยอดสั่งซื้อ ' || round(v_sub)::text || ' บาท',
    jsonb_build_object('order_id', v_order_id)
  );

  RETURN v_order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_place_order_with_plan(p_merchant_id bigint, p_address_id bigint, p_items jsonb, p_payment_method payment_method, p_note text, p_payment_plan text DEFAULT 'full'::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_cust bigint := public.fn_uid();
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_dist numeric;
  v_fee integer;
  v_sub numeric;
  v_pf integer;
  v_gp numeric;
  v_gp_amt numeric;
  v_ver integer;
  v_status public.order_status;
  v_order_id bigint;
  v_oi_id bigint;
  it jsonb;
  v_price numeric;
  v_name varchar;
  v_qty integer;
  v_extra numeric;
  v_total numeric;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_cust AND u.auth_uid = auth.uid()
      AND u.role = 'customer'::public.user_role
      AND u.status = 'active'::public.user_status
  ) THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า หรือรูปแบบตะกร้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method IS NULL THEN RAISE EXCEPTION 'กรุณาเลือกวิธีชำระเงิน' USING ERRCODE = '22023'; END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF p_payment_plan IS NULL OR p_payment_plan NOT IN ('full','deposit') THEN
    RAISE EXCEPTION 'รูปแบบการชำระเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกิน 1000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_profiles WHERE user_id = v_cust AND is_blacklisted) THEN
    RAISE EXCEPTION 'บัญชีของคุณถูกระงับการสั่งซื้อ' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน'; END IF;
  IF NOT m.is_open THEN RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ'; END IF;
  SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบที่อยู่จัดส่งของบัญชีนี้'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));
  v_ver := COALESCE((SELECT value::integer FROM public.app_settings WHERE key = 'pricing_version'),1);
  v_dist := public.fn_distance_km(m.lat,m.lng,a.lat,a.lng);
  v_fee := public.fn_delivery_fee(v_dist,v_ver);
  v_sub := public.fn_calc_subtotal(p_merchant_id,p_items);
  v_pf := public.fn_platform_fee(v_sub);
  v_total := round(v_sub + v_fee + v_pf,2);

  IF p_payment_method = 'cash'::public.payment_method AND v_total > 500 THEN
    RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ต้องชำระด้วยการโอนเงินหรือพร้อมเพย์';
  END IF;
  IF p_payment_method = 'cash'::public.payment_method AND p_payment_plan <> 'full' THEN
    RAISE EXCEPTION 'ออเดอร์เงินสดไม่รองรับการแบ่งชำระ';
  END IF;
  IF p_payment_plan = 'deposit' AND v_total <= 500 THEN
    RAISE EXCEPTION 'มัดจำ 50%% ใช้ได้เฉพาะออเดอร์ที่ยอดรวมเกิน 500 บาท';
  END IF;
  IF p_payment_plan = 'deposit' AND p_payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์เงินสดไม่รองรับการมัดจำ';
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id,now());
  v_gp_amt := round(v_sub * v_gp / 100,2);
  v_status := CASE WHEN p_payment_method = 'cash'::public.payment_method
    THEN 'placed'::public.order_status ELSE 'pending_payment'::public.order_status END;

  INSERT INTO public.orders (
    customer_id,merchant_id,status,pickup_lat,pickup_lng,pickup_address,
    drop_lat,drop_lng,drop_address,drop_detail,contact_phone,distance_km,
    pricing_version,delivery_fee,subtotal,platform_fee,total_amount,gp_percent,
    gp_amount,merchant_payout,rider_payout,payment_method,payment_status,payment_plan,note
  ) VALUES (
    v_cust,p_merchant_id,v_status,m.lat,m.lng,m.address_text,
    a.lat,a.lng,a.address_text,a.detail,
    COALESCE(a.contact_phone,(SELECT u.phone FROM public.users u WHERE u.id=v_cust)),
    v_dist,v_ver,v_fee,v_sub,v_pf,v_total,v_gp,v_gp_amt,
    round(v_sub-v_gp_amt,2),v_fee,p_payment_method,'unpaid'::public.payment_status,
    p_payment_plan,NULLIF(trim(p_note),'')
  ) RETURNING id INTO v_order_id;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name,mi.price INTO v_name,v_price FROM public.menu_items mi
    WHERE mi.id=(it->>'item_id')::bigint AND mi.merchant_id=p_merchant_id AND mi.is_available=true;
    IF NOT FOUND THEN RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า'; END IF;
    v_qty := COALESCE((it->>'quantity')::integer,1);
    IF v_qty < 1 OR v_qty > 99 THEN RAISE EXCEPTION 'จำนวนอาหารต้องอยู่ระหว่าง 1 ถึง 99' USING ERRCODE='22023'; END IF;
    SELECT COALESCE(SUM(o.extra_price),0) INTO v_extra
    FROM public.options o
    WHERE o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids','[]'::jsonb)) AS x(value));
    INSERT INTO public.order_items(order_id,item_id,item_name,unit_price,quantity,line_total,note)
    VALUES(v_order_id,(it->>'item_id')::bigint,v_name,v_price,v_qty,
      round((v_price+v_extra)*v_qty,2),NULLIF(it->>'note','')) RETURNING id INTO v_oi_id;
    INSERT INTO public.order_item_options(order_item_id,option_name,extra_price)
    SELECT v_oi_id,o.name,o.extra_price FROM public.options o
    WHERE o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids','[]'::jsonb)) AS x(value));
  END LOOP;

  PERFORM public.fn_notify(p_merchant_id,'order','มีออเดอร์ใหม่เข้ามา',
    'ยอดสั่งซื้อ ' || round(v_sub)::text || ' บาท',jsonb_build_object('order_id',v_order_id));
  RETURN v_order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_platform_fee(p_subtotal numeric)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE v_fee INT;
BEGIN
  SELECT fee_amount INTO v_fee FROM platform_fee_rules
  WHERE is_active AND p_subtotal >= min_subtotal
    AND (max_subtotal IS NULL OR p_subtotal <= max_subtotal)
  ORDER BY min_subtotal DESC LIMIT 1;
  RETURN COALESCE(v_fee, 0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_quote_order(p_merchant_id bigint, p_address_id bigint, p_items jsonb)
 RETURNS TABLE(distance_km numeric, subtotal numeric, delivery_fee integer, platform_fee integer, total_amount numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cust BIGINT := fn_uid();
  m merchant_profiles%ROWTYPE; a addresses%ROWTYPE;
  d NUMERIC; s NUMERIC; f INT; p INT;
BEGIN
  IF v_cust IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อน'; END IF;

  SELECT * INTO m FROM merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบร้านค้า'; END IF;

  SELECT * INTO a FROM addresses
   WHERE id = p_address_id AND user_id = v_cust;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบที่อยู่จัดส่ง'; END IF;

  d := fn_distance_km(m.lat, m.lng, a.lat, a.lng);
  f := fn_delivery_fee(d, COALESCE(
        (SELECT value::INT FROM app_settings WHERE key='pricing_version'), 1));
  s := fn_calc_subtotal(p_merchant_id, p_items);
  p := fn_platform_fee(s);

  RETURN QUERY SELECT d, s, f, p, ROUND(s + f + p, 2);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_register_profile(p_phone character varying, p_full_name character varying, p_role user_role, p_email character varying DEFAULT NULL::character varying)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id BIGINT;
  v_status  user_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ไม่พบการเข้าสู่ระบบ';
  END IF;

  IF p_role = 'admin' THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้สมัครเป็นผู้ดูแลระบบ';
  END IF;

  -- ลูกค้าใช้งานได้ทันที / ร้านค้า+ไรเดอร์ต้องรออนุมัติ
  v_status := CASE WHEN p_role = 'customer' THEN 'active' ELSE 'pending' END;

  INSERT INTO users (phone, email, password_hash, full_name, role, status, auth_uid)
  VALUES (p_phone, p_email, '', p_full_name, p_role, v_status, auth.uid())
  RETURNING id INTO v_user_id;

  IF p_role = 'customer' THEN
    INSERT INTO customer_profiles (user_id) VALUES (v_user_id);
  END IF;

  RETURN v_user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_resync_platform_finance_on_tax_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_reprocessed integer := 0;
  v_actor_id bigint;
BEGIN
  IF NEW.tax_reserve_percent IS DISTINCT FROM OLD.tax_reserve_percent THEN
    UPDATE public.orders
       SET gp_amount = gp_amount
     WHERE status = 'delivered'::public.order_status
       AND payment_status = 'paid'::public.payment_status;
    GET DIAGNOSTICS v_reprocessed = ROW_COUNT;
    v_actor_id := public.fn_my_user_id();
    INSERT INTO public.platform_finance_setting_changes(
      old_tax_reserve_percent, new_tax_reserve_percent,
      qualifying_orders_reprocessed, changed_by, note
    )
    VALUES (
      OLD.tax_reserve_percent, NEW.tax_reserve_percent,
      v_reprocessed, v_actor_id,
      'Tax reserve percentage changed; qualifying paid orders were reallocated.'
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_review_sync_rating()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_target review_target;
  v_id     BIGINT;
  v_avg    NUMERIC(3,2);
  v_cnt    INT;
BEGIN
  v_target := COALESCE(NEW.target_type, OLD.target_type);
  v_id     := COALESCE(NEW.target_id,   OLD.target_id);

  SELECT ROUND(AVG(rating)::NUMERIC, 2), COUNT(*)
    INTO v_avg, v_cnt
  FROM reviews
  WHERE target_type = v_target AND target_id = v_id AND is_hidden = false;

  IF v_target = 'rider' THEN
    UPDATE rider_profiles
       SET rating_avg = COALESCE(v_avg, 5.00), rating_count = COALESCE(v_cnt, 0)
     WHERE user_id = v_id;
  ELSE
    UPDATE merchant_profiles
       SET rating_avg = COALESCE(v_avg, 5.00), rating_count = COALESCE(v_cnt, 0)
     WHERE user_id = v_id;
  END IF;

  RETURN NULL;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_reviews_list(p_target_type review_target, p_target_id bigint, p_limit integer DEFAULT 20)
 RETURNS TABLE(id bigint, rating smallint, comment text, tags text[], customer_name character varying, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    r.id,
    r.rating,
    r.comment,
    r.tags,
    'ลูกค้า Dumri'::varchar AS customer_name,
    r.created_at
  FROM public.reviews r
  WHERE r.target_type = p_target_type
    AND r.target_id = p_target_id
    AND r.is_hidden = false
  ORDER BY r.created_at DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_accept_job(p_order_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_user_status public.user_status;
  v_verified boolean;
  v_is_online boolean;
  v_o public.orders%ROWTYPE;
  v_busy integer;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL
     OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุงานที่ต้องการรับ' USING ERRCODE = '22023';
  END IF;

  SELECT u.status, rp.is_verified, rp.is_online
    INTO v_user_status, v_verified, v_is_online
  FROM public.users u
  JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;

  IF NOT FOUND
     OR v_user_status IS DISTINCT FROM 'active'::public.user_status
     OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ'
      USING ERRCODE = '42501';
  END IF;

  IF v_is_online IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'กรุณาเปิดรับงานก่อนรับออเดอร์' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_accept:' || v_me::text));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้'; END IF;

  IF v_o.status <> 'ready_for_pickup'::public.order_status OR v_o.rider_id IS NOT NULL THEN
    RAISE EXCEPTION 'งานนี้ไม่พร้อมรับ หรือถูกมอบหมายไปแล้ว';
  END IF;

  IF v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'งานนี้ยังไม่ได้ยืนยันการชำระเงิน';
  END IF;

  SELECT count(*) INTO v_busy
  FROM public.orders
  WHERE rider_id = v_me
    AND status IN ('rider_assigned'::public.order_status,
                   'picked_up'::public.order_status,
                   'delivering'::public.order_status);
  IF v_busy > 0 THEN
    RAISE EXCEPTION 'คุณมีงานค้างอยู่ กรุณาส่งงานเดิมให้เสร็จก่อน';
  END IF;

  UPDATE public.orders
  SET rider_id = v_me, status = 'rider_assigned'::public.order_status
  WHERE id = p_order_id
    AND status = 'ready_for_pickup'::public.order_status
    AND rider_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'งานนี้ถูกไรเดอร์ท่านอื่นรับไปแล้ว'; END IF;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES
    (v_o.customer_id, 'ไรเดอร์รับงานแล้ว', 'ไรเดอร์กำลังเดินทางไปรับอาหารที่ร้าน', p_order_id),
    (v_o.merchant_id, 'ไรเดอร์รับงานแล้ว', 'มีไรเดอร์รับงานจัดส่งออเดอร์นี้แล้ว', p_order_id);

  PERFORM public.fn_log('RIDER_ACCEPT_JOB', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' รับงาน');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs()
 RETURNS TABLE(id bigint, order_no character varying, shop_name character varying, shop_address text, shop_lat numeric, shop_lng numeric, drop_zone text, distance_km numeric, rider_payout numeric, total_amount numeric, payment_method character varying, item_count integer, ready_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT o.id, o.order_no, m.shop_name, m.address_text, m.lat, m.lng,
         split_part(o.drop_address, ' ', 1) || ' (พื้นที่ส่ง)',
         o.distance_km, o.rider_payout, o.total_amount, o.payment_method::varchar,
         (SELECT COUNT(*)::INT FROM public.order_items oi WHERE oi.order_id = o.id),
         o.ready_at
  FROM public.orders o
  JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  JOIN public.users rider_user ON rider_user.id = public.fn_my_user_id()
  JOIN public.rider_profiles rp ON rp.user_id = rider_user.id
  WHERE auth.uid() IS NOT NULL
    AND public.fn_my_role() = 'rider'::public.user_role
    AND rider_user.auth_uid = auth.uid()
    AND rider_user.role = 'rider'::public.user_role
    AND rider_user.status = 'active'::public.user_status
    AND rp.is_verified = true
    AND rp.is_online = true
    AND o.status = 'ready_for_pickup'::public.order_status
    AND o.rider_id IS NULL
    AND (
      o.payment_method = 'cash'::public.payment_method
      OR o.payment_status = 'paid'::public.payment_status
    )
  ORDER BY o.ready_at ASC;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_set_online(p_is_online boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_status public.user_status;
  v_verified boolean;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น' USING ERRCODE = '42501';
  END IF;
  IF p_is_online IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุสถานะออนไลน์' USING ERRCODE = '22023';
  END IF;
  SELECT u.status, rp.is_verified INTO v_status, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;
  IF NOT FOUND OR v_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;
  IF NOT p_is_online AND EXISTS (
    SELECT 1 FROM public.orders o WHERE o.rider_id = v_me
      AND o.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status)
  ) THEN
    RAISE EXCEPTION 'ยังมีงานที่กำลังดำเนินการ กรุณาส่งงานให้เสร็จก่อนปิดสถานะออนไลน์';
  END IF;
  UPDATE public.rider_profiles SET is_online = p_is_online WHERE user_id = v_me;
  PERFORM public.fn_log(CASE WHEN p_is_online THEN 'RIDER_ONLINE' ELSE 'RIDER_OFFLINE' END, 'rider', v_me, CASE WHEN p_is_online THEN 'ไรเดอร์เปิดรับงาน' ELSE 'ไรเดอร์ปิดรับงาน' END);
  RETURN p_is_online;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_set_status(p_order_id bigint, p_new order_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_order_seq integer;
  v_gp numeric;
  v_gp_amt numeric;
  v_month_start timestamptz;
  v_next_month timestamptz;
  v_wallet_balance numeric(12,2);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;

  v_me := public.fn_my_user_id();
  v_role := public.fn_my_role();
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider role required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_new IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และสถานะใหม่' USING ERRCODE = '22023';
  END IF;
  IF p_new NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'delivered'::public.order_status) THEN
    RAISE EXCEPTION 'ไรเดอร์ไม่สามารถเปลี่ยนสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;

  SELECT u.status, rp.is_verified INTO v_user_status, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ'; END IF;

  IF p_new = 'picked_up' AND v_o.status <> 'rider_assigned'::public.order_status THEN
    RAISE EXCEPTION 'รับอาหารได้หลังจากรับงานแล้วเท่านั้น';
  END IF;
  IF p_new = 'delivering' AND v_o.status <> 'picked_up'::public.order_status THEN
    RAISE EXCEPTION 'ต้องรับอาหารจากร้านก่อน';
  END IF;
  IF p_new = 'delivered' AND v_o.status <> 'delivering'::public.order_status THEN
    RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะกดส่งสำเร็จได้';
  END IF;
  IF p_new = 'delivered' AND v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน';
  END IF;

  IF p_new = 'delivered' THEN
    PERFORM pg_advisory_xact_lock(hashtext('merchant_gp:' || v_o.merchant_id::text));
  END IF;

  UPDATE public.orders
  SET status = p_new,
      delivered_at = CASE WHEN p_new = 'delivered' THEN now() ELSE delivered_at END,
      payment_status = CASE
        WHEN p_new = 'delivered' AND payment_method = 'cash'::public.payment_method
          THEN 'paid'::public.payment_status
        ELSE payment_status
      END
  WHERE id = p_order_id;

  IF p_new = 'delivered' THEN
    v_month_start := date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
    v_next_month := (date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';

    SELECT COUNT(*)::integer + 1 INTO v_order_seq
    FROM public.orders
    WHERE merchant_id = v_o.merchant_id AND id <> p_order_id
      AND status = 'delivered'::public.order_status
      AND payment_status = 'paid'::public.payment_status
      AND delivered_at >= v_month_start AND delivered_at < v_next_month
      AND gp_excluded = false;

    IF NOT v_o.gp_excluded THEN
      SELECT gp_percent INTO v_gp FROM public.gp_tiers
      WHERE is_active AND min_monthly_orders <= v_order_seq
      ORDER BY min_monthly_orders DESC LIMIT 1;
      IF v_gp IS NULL THEN
        SELECT gp_percent INTO v_gp FROM public.gp_tiers
        WHERE is_active ORDER BY min_monthly_orders ASC LIMIT 1;
      END IF;
      v_gp := COALESCE(v_gp, 5.00);
      v_gp_amt := ROUND(v_o.subtotal * v_gp / 100, 2);

      UPDATE public.orders SET gp_percent = v_gp, gp_amount = v_gp_amt,
        merchant_payout = ROUND(subtotal - v_gp_amt, 2)
      WHERE id = p_order_id;

      IF v_o.payment_method = 'cash'::public.payment_method AND v_gp_amt > 0 THEN
        INSERT INTO public.rider_wallet_accounts(rider_id, balance)
        VALUES (v_me, 0) ON CONFLICT (rider_id) DO NOTHING;
        SELECT balance INTO v_wallet_balance FROM public.rider_wallet_accounts
        WHERE rider_id = v_me FOR UPDATE;

        IF NOT EXISTS (
          SELECT 1 FROM public.rider_wallet_transactions
          WHERE order_id = p_order_id AND transaction_type = 'cash_order_gp_debit'
        ) THEN
          UPDATE public.rider_wallet_accounts
          SET balance = balance - ROUND(v_gp_amt, 2), updated_at = now()
          WHERE rider_id = v_me RETURNING balance INTO v_wallet_balance;
          INSERT INTO public.rider_wallet_transactions
            (rider_id, order_id, transaction_type, amount, balance_after, description)
          VALUES
            (v_me, p_order_id, 'cash_order_gp_debit', -ROUND(v_gp_amt, 2), v_wallet_balance,
             'หักเฉพาะ GP ที่ไรเดอร์ต้องนำส่งจากออเดอร์เงินสด')
          ON CONFLICT DO NOTHING;
        END IF;
      END IF;
    END IF;

    UPDATE public.rider_profiles
    SET total_earned = total_earned + v_o.rider_payout,
        completed_jobs = completed_jobs + 1
    WHERE user_id = v_me;
  END IF;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES (
    v_o.customer_id, 'อัปเดตออเดอร์ ' || v_o.order_no,
    CASE p_new WHEN 'picked_up' THEN 'ไรเดอร์รับอาหารแล้ว กำลังไปส่ง'
      WHEN 'delivering' THEN 'ไรเดอร์กำลังเดินทางถึงคุณ'
      ELSE 'ส่งสำเร็จแล้ว ขอบคุณที่ใช้บริการ Dumri' END,
    p_order_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_stats()
 RETURNS TABLE(today_jobs integer, today_earn numeric, week_earn numeric, month_earn numeric, total_earn numeric, rating_avg numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT fn_my_user_id() AS uid)
  SELECT
    COUNT(*) FILTER (WHERE o.delivered_at >= CURRENT_DATE)::INT,
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= CURRENT_DATE),0),
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= date_trunc('week', now())),0),
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= date_trunc('month', now())),0),
    COALESCE(SUM(o.rider_payout),0),
    (SELECT r.rating_avg FROM rider_profiles r, me WHERE r.user_id = me.uid)
  FROM orders o, me
  WHERE o.rider_id = me.uid AND o.status = 'delivered';
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_wallet_history(p_limit integer DEFAULT 50)
 RETURNS TABLE(id bigint, order_id bigint, transaction_type text, amount numeric, balance_after numeric, description text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit,50),1),100);
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น';
  END IF;

  RETURN QUERY
  SELECT t.id, t.order_id, t.transaction_type, t.amount,
         t.balance_after, t.description, t.created_at
  FROM public.rider_wallet_transactions t
  WHERE t.rider_id = v_me
  ORDER BY t.created_at DESC, t.id DESC
  LIMIT v_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_wallet_summary()
 RETURNS TABLE(rider_id bigint, balance numeric, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น';
  END IF;

  RETURN QUERY
  SELECT v_me, COALESCE(a.balance, 0::numeric), COALESCE(a.updated_at, now())
  FROM (SELECT 1) seed
  LEFT JOIN public.rider_wallet_accounts a ON a.rider_id = v_me;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_single_default_address()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.is_default THEN
    UPDATE addresses SET is_default = false
     WHERE user_id = NEW.user_id AND id <> NEW.id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_submit_payment(p_order_id bigint, p_method payment_method, p_slip_url text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_o public.orders%ROWTYPE;
  v_payment_id bigint;
  v_slip text := btrim(COALESCE(p_slip_url,''));
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE='42501';
  END IF;
  IF p_order_id IS NULL OR p_method IS NULL THEN RAISE EXCEPTION 'ข้อมูลการชำระเงินไม่ครบ' USING ERRCODE='22023'; END IF;
  IF p_method NOT IN ('transfer'::public.payment_method,'promptpay'::public.payment_method) THEN
    RAISE EXCEPTION 'ขณะนี้รองรับการส่งหลักฐานโอนเงินหรือพร้อมเพย์เท่านั้น' USING ERRCODE='22023';
  END IF;
  IF length(v_slip)<5 OR length(v_slip)>500 THEN RAISE EXCEPTION 'กรุณาแนบหลักฐานการชำระเงินที่ถูกต้อง' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id AND customer_id=v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.status NOT IN ('pending_payment'::public.order_status,'placed'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่รองรับการส่งหลักฐานชำระเงิน';
  END IF;
  IF v_o.payment_method IS DISTINCT FROM p_method THEN RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์'; END IF;
  IF v_o.payment_status='paid'::public.payment_status THEN RAISE EXCEPTION 'ออเดอร์นี้ชำระครบแล้ว'; END IF;
  IF v_o.payment_plan='deposit' THEN
    IF EXISTS (SELECT 1 FROM public.payments WHERE order_id=p_order_id AND payment_part='deposit' AND status='paid') THEN
      v_part := 'balance';
      v_amount := round(v_o.total_amount - round(v_o.total_amount/2,2),2);
    ELSE
      v_part := 'deposit';
      v_amount := round(v_o.total_amount/2,2);
    END IF;
  ELSE
    v_part := 'full';
    v_amount := round(v_o.total_amount,2);
  END IF;
  IF EXISTS (SELECT 1 FROM public.payments WHERE order_id=p_order_id AND payment_part=v_part AND status IN ('pending','paid')) THEN
    RAISE EXCEPTION 'งวดนี้มีรายการชำระเงินที่กำลังตรวจสอบหรือชำระแล้ว';
  END IF;
  IF v_slip !~ ('^' || v_me::text || '/' || p_order_id::text || '/[^/]+$') THEN
    RAISE EXCEPTION 'ตำแหน่งไฟล์หลักฐานไม่ถูกต้อง' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects so WHERE so.bucket_id='payment-slips' AND so.name=v_slip) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์หลักฐานในระบบ กรุณาอัปโหลดใหม่' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.payments(order_id,method,amount,status,slip_url,payment_part)
  VALUES(p_order_id,p_method,v_amount,'pending',v_slip,v_part) RETURNING id INTO v_payment_id;
  PERFORM public.fn_log('SUBMIT_PAYMENT','payment',v_payment_id,
    'ส่งหลักฐานงวด '||v_part||' สำหรับออเดอร์ '||COALESCE(v_o.order_no,p_order_id::text));
  RETURN v_payment_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_submit_review(p_order_id bigint, p_merchant_rating smallint DEFAULT NULL::smallint, p_merchant_comment text DEFAULT NULL::text, p_rider_rating smallint DEFAULT NULL::smallint, p_rider_comment text DEFAULT NULL::text, p_tags text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_o RECORD; v_n INT := 0;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  SELECT * INTO v_o FROM orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  END IF;
  IF v_o.customer_id <> v_me THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER');
  END IF;
  IF v_o.status <> 'delivered' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_DELIVERED');
  END IF;

  IF p_merchant_rating IS NOT NULL AND v_o.merchant_id IS NOT NULL THEN
    INSERT INTO reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'merchant', v_o.merchant_id,
            p_merchant_rating, p_merchant_comment, COALESCE(p_tags,'{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    PERFORM fn_notify(v_o.merchant_id, 'order', 'ได้รับรีวิวใหม่',
      'ลูกค้าให้ ' || p_merchant_rating || ' ดาว',
      jsonb_build_object('order_id', p_order_id));
  END IF;

  IF p_rider_rating IS NOT NULL AND v_o.rider_id IS NOT NULL THEN
    INSERT INTO reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'rider', v_o.rider_id,
            p_rider_rating, p_rider_comment, COALESCE(p_tags,'{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    PERFORM fn_notify(v_o.rider_id, 'order', 'ได้รับรีวิวใหม่',
      'ลูกค้าให้ ' || p_rider_rating || ' ดาว',
      jsonb_build_object('order_id', p_order_id));
  END IF;

  RETURN jsonb_build_object('ok', true, 'saved', v_n);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_sync_platform_order_finance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_old_wallet numeric(12,2) := 0;
  v_old_tax numeric(12,2) := 0;
  v_old_pending numeric(12,2) := 0;
  v_old_gp numeric(12,2) := 0;
  v_desired_gp numeric(12,2) := 0;
  v_desired_wallet numeric(12,2) := 0;
  v_desired_tax numeric(12,2) := 0;
  v_desired_pending numeric(12,2) := 0;
  v_tax_percent numeric(5,2);
  v_wallet_delta numeric(12,2);
  v_tax_delta numeric(12,2);
  v_pending_delta numeric(12,2);
  v_entry_type text;
BEGIN
  IF NEW.status = 'delivered'::public.order_status
     AND NEW.payment_status = 'paid'::public.payment_status
     AND NEW.gp_excluded = false THEN
    v_desired_gp := GREATEST(ROUND(COALESCE(NEW.gp_amount, 0), 2), 0);
  END IF;

  SELECT tax_reserve_percent INTO v_tax_percent
  FROM public.platform_finance_settings WHERE id = 1;

  IF v_tax_percent IS NULL THEN
    v_desired_pending := v_desired_gp;
  ELSE
    v_desired_tax := ROUND(v_desired_gp * v_tax_percent / 100, 2);
    v_desired_wallet := v_desired_gp - v_desired_tax;
  END IF;

  INSERT INTO public.platform_order_financials(order_id)
  VALUES (NEW.id)
  ON CONFLICT (order_id) DO NOTHING;

  SELECT gp_recorded, wallet_recorded, tax_reserve_recorded, unallocated_recorded
    INTO v_old_gp, v_old_wallet, v_old_tax, v_old_pending
  FROM public.platform_order_financials
  WHERE order_id = NEW.id
  FOR UPDATE;

  v_wallet_delta := v_desired_wallet - v_old_wallet;
  v_tax_delta := v_desired_tax - v_old_tax;
  v_pending_delta := v_desired_pending - v_old_pending;

  v_entry_type := CASE
    WHEN v_desired_gp < v_old_gp THEN 'gp_reversal'
    WHEN v_old_gp = 0 THEN 'gp_allocation'
    ELSE 'allocation_adjustment'
  END;

  IF v_wallet_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'platform_wallet', v_entry_type, v_wallet_delta,
      CASE WHEN v_wallet_delta < 0 THEN 'ปรับลด/กลับรายการ GP ของออเดอร์' ELSE 'จัดสรร GP เข้าเงินบริษัท' END);
  END IF;

  IF v_tax_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'tax_reserve', v_entry_type, v_tax_delta,
      CASE WHEN v_tax_delta < 0 THEN 'ปรับลดเงินสำรองภาษีของออเดอร์' ELSE 'จัดสรรเงินสำรองภาษีจาก GP' END);
  END IF;

  IF v_pending_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'gp_pending_allocation', v_entry_type, v_pending_delta,
      CASE WHEN v_pending_delta < 0 THEN 'ปรับลด GP ที่รอจัดสรร' ELSE 'พัก GP ไว้รอตั้งค่าสำรองภาษี' END);
  END IF;

  UPDATE public.platform_order_financials
  SET gp_recorded = v_desired_gp,
      wallet_recorded = v_desired_wallet,
      tax_reserve_recorded = v_desired_tax,
      unallocated_recorded = v_desired_pending,
      last_synced_at = now()
  WHERE order_id = NEW.id;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_touch_login()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.users
  SET last_login_at = now()
  WHERE auth_uid = auth.uid()
    AND auth.uid() IS NOT NULL;
$function$;

CREATE OR REPLACE FUNCTION public.fn_uid()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT id FROM public.users WHERE auth_uid = auth.uid() LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.fn_update_my_profile(p_full_name text, p_phone text, p_email text DEFAULT NULL::text, p_avatar_url text DEFAULT NULL::text)
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, email character varying, avatar_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_full_name text := btrim(p_full_name);
  v_phone text := btrim(p_phone);
  v_email text := NULLIF(btrim(p_email), '');
  v_avatar text := NULLIF(btrim(p_avatar_url), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแก้ไขโปรไฟล์'
      USING ERRCODE = '42501';
  END IF;

  IF v_full_name IS NULL OR length(v_full_name) < 2 OR length(v_full_name) > 120 THEN
    RAISE EXCEPTION 'ชื่อต้องมีความยาว 2–120 ตัวอักษร'
      USING ERRCODE = '22023';
  END IF;

  IF v_phone IS NULL OR length(v_phone) < 9 OR length(v_phone) > 20 THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง'
      USING ERRCODE = '22023';
  END IF;

  IF v_email IS NOT NULL AND
     (length(v_email) > 254 OR v_email !~* '^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$') THEN
    RAISE EXCEPTION 'รูปแบบอีเมลไม่ถูกต้อง'
      USING ERRCODE = '22023';
  END IF;

  IF v_avatar IS NOT NULL AND length(v_avatar) > 1000 THEN
    RAISE EXCEPTION 'ลิงก์รูปโปรไฟล์ยาวเกินกำหนด'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  UPDATE public.users u
  SET full_name = v_full_name,
      phone = v_phone,
      email = v_email,
      avatar_url = v_avatar,
      updated_at = now()
  WHERE u.auth_uid = auth.uid()
  RETURNING u.id, u.full_name, u.phone, u.email, u.avatar_url;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบโปรไฟล์ที่เชื่อมกับบัญชีนี้'
      USING ERRCODE = 'P0002';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_validate_menu_item_category_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.menu_categories c
    WHERE c.id = NEW.category_id
      AND c.merchant_id = NEW.merchant_id
  ) THEN
    RAISE EXCEPTION 'CATEGORY_MERCHANT_MISMATCH: หมวดหมู่ต้องเป็นของร้านเดียวกับเมนู';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_guard_order_checkout()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_merchant_status public.user_status;
  v_verified boolean;
  v_open boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT u.status, mp.is_verified, mp.is_open
      INTO v_merchant_status, v_verified, v_open
    FROM public.users u
    JOIN public.merchant_profiles mp ON mp.user_id = u.id
    WHERE u.id = NEW.merchant_id;

    IF NOT FOUND OR v_merchant_status IS DISTINCT FROM 'active'::public.user_status
       OR v_verified IS DISTINCT FROM true OR v_open IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'ร้านค้านี้ยังไม่พร้อมรับออเดอร์' USING ERRCODE = '23514';
    END IF;

    IF NEW.payment_method = 'cash'::public.payment_method
       AND round(NEW.total_amount, 2) > 500 THEN
      RAISE EXCEPTION 'ยอดออเดอร์เกิน 500 บาท ต้องชำระด้วยการโอนเงินหรือพร้อมเพย์' USING ERRCODE = '23514';
    END IF;

    IF NEW.payment_method <> 'cash'::public.payment_method
       AND NEW.payment_status <> 'unpaid'::public.payment_status THEN
      RAISE EXCEPTION 'ออเดอร์ที่ไม่ใช่เงินสดต้องเริ่มจากสถานะรอชำระเงิน' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_guard_rider_delivery_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'picked_up'::public.order_status AND OLD.status = 'rider_assigned'::public.order_status THEN
      NEW.picked_up_at := COALESCE(NEW.picked_up_at, now());
    ELSIF NEW.status = 'delivering'::public.order_status AND OLD.status = 'picked_up'::public.order_status THEN
      NEW.picked_up_at := COALESCE(NEW.picked_up_at, now());
    ELSIF NEW.status = 'delivered'::public.order_status AND OLD.status <> 'delivering'::public.order_status THEN
      RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะยืนยันส่งสำเร็จได้' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_set_order_gp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_rate NUMERIC;
BEGIN
    -- กันออเดอร์ของร้านเดียวกันเข้าพร้อมกันแล้วได้ลำดับซ้ำ
    PERFORM pg_advisory_xact_lock(hashtext(NEW.merchant_id::text));

    -- ดึงเรต GP ตามลำดับออเดอร์ในเดือนนี้ (ใช้เวลาจาก placed_at หรือเวลาปัจจุบัน)
    v_rate := public.fn_get_merchant_monthly_gp_rate(NEW.merchant_id, COALESCE(NEW.placed_at, NOW()));

    -- บันทึกค่าลงในคอลัมน์จริงของตาราง orders
    NEW.gp_percent := v_rate;
    NEW.gp_amount  := ROUND(COALESCE(NEW.subtotal, 0) * v_rate / 100.0, 2);
    
    -- คำนวณยอดเงินโอนให้ร้านค้าอัตโนมัติด้วย (ยอดรวมสุทธิ - ค่า GP)
    IF NEW.total_amount IS NOT NULL THEN
        NEW.merchant_payout := NEW.total_amount - NEW.gp_amount;
    END IF;

    RETURN NEW;
END;
$function$;


-- ----------------------------------------------------------------------------
-- 6. Triggers
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_default_address ON public.addresses;
CREATE TRIGGER trg_default_address AFTER INSERT OR UPDATE ON public.addresses FOR EACH ROW EXECUTE FUNCTION fn_single_default_address();

DROP TRIGGER IF EXISTS trg_validate_menu_item_category_owner ON public.menu_items;
CREATE TRIGGER trg_validate_menu_item_category_owner BEFORE INSERT OR UPDATE OF merchant_id, category_id ON public.menu_items FOR EACH ROW EXECUTE FUNCTION fn_validate_menu_item_category_owner();

DROP TRIGGER IF EXISTS trg_guard_high_value_cash_order ON public.orders;
CREATE TRIGGER trg_guard_high_value_cash_order BEFORE INSERT OR UPDATE OF total_amount, payment_method ON public.orders FOR EACH ROW EXECUTE FUNCTION fn_guard_high_value_cash_order();

DROP TRIGGER IF EXISTS trg_guard_order_checkout ON public.orders;
CREATE TRIGGER trg_guard_order_checkout BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION trg_guard_order_checkout();

DROP TRIGGER IF EXISTS trg_guard_rider_delivery_transition ON public.orders;
CREATE TRIGGER trg_guard_rider_delivery_transition BEFORE UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION trg_guard_rider_delivery_transition();

DROP TRIGGER IF EXISTS trg_log_status ON public.orders;
CREATE TRIGGER trg_log_status AFTER UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION fn_log_status();

DROP TRIGGER IF EXISTS trg_order_no ON public.orders;
CREATE TRIGGER trg_order_no BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION fn_gen_order_no();

DROP TRIGGER IF EXISTS trg_sync_platform_order_finance ON public.orders;
CREATE TRIGGER trg_sync_platform_order_finance AFTER INSERT OR UPDATE OF status, payment_status, gp_amount, gp_excluded, subtotal, delivered_at ON public.orders FOR EACH ROW EXECUTE FUNCTION fn_sync_platform_order_finance();

DROP TRIGGER IF EXISTS trg_resync_platform_finance_on_tax_change ON public.platform_finance_settings;
CREATE TRIGGER trg_resync_platform_finance_on_tax_change AFTER UPDATE OF tax_reserve_percent ON public.platform_finance_settings FOR EACH ROW WHEN ((old.tax_reserve_percent IS DISTINCT FROM new.tax_reserve_percent)) EXECUTE FUNCTION fn_resync_platform_finance_on_tax_change();

DROP TRIGGER IF EXISTS trg_review_sync_rating ON public.reviews;
CREATE TRIGGER trg_review_sync_rating AFTER INSERT OR DELETE OR UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION fn_review_sync_rating();


-- ----------------------------------------------------------------------------
-- 7. Row Level Security (RLS) & Policies
-- ----------------------------------------------------------------------------
ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_access_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaint_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gp_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_invoice_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.option_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_item_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_fee_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_finance_setting_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_finance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_financial_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_order_financials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pricing_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refund_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_bonus_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_bonus_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_wallet_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "จัดการที่อยู่ตัวเอง" ON public.addresses;
CREATE POLICY "จัดการที่อยู่ตัวเอง" ON public.addresses
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((user_id = fn_my_user_id()))
  WITH CHECK ((user_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "แอดมินอ่าน log" ON public.admin_audit_logs;
CREATE POLICY "แอดมินอ่าน log" ON public.admin_audit_logs
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((fn_my_role() = 'admin'::user_role))
;

DROP POLICY IF EXISTS "cmsg_select_own" ON public.complaint_messages;
CREATE POLICY "cmsg_select_own" ON public.complaint_messages
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((fn_is_admin() OR ((is_internal = false) AND (complaint_id IN ( SELECT complaints.id
   FROM complaints
  WHERE (complaints.reporter_id = fn_uid()))))))
;

DROP POLICY IF EXISTS "complaint_select_own" ON public.complaints;
CREATE POLICY "complaint_select_own" ON public.complaints
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((reporter_id = fn_uid()) OR fn_is_admin()))
;

DROP POLICY IF EXISTS "โปรไฟล์ลูกค้าของตัวเอ" ON public.customer_profiles;
CREATE POLICY "โปรไฟล์ลูกค้าของตัวเอ" ON public.customer_profiles
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING (((user_id = fn_my_user_id()) OR (fn_my_role() = 'admin'::user_role)))
  WITH CHECK ((user_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "gp_tiers_auth_read" ON public.gp_tiers;
CREATE POLICY "gp_tiers_auth_read" ON public.gp_tiers
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "ร้านลบหมวดหมู่ของตัวเ" ON public.menu_categories;
CREATE POLICY "ร้านลบหมวดหมู่ของตัวเ" ON public.menu_categories
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING ((merchant_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "ร้านเพิ่มหมวดหมู่ของต" ON public.menu_categories;
CREATE POLICY "ร้านเพิ่มหมวดหมู่ของต" ON public.menu_categories
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK ((merchant_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "ร้านแก้ไขหมวดหมู่ของต" ON public.menu_categories;
CREATE POLICY "ร้านแก้ไขหมวดหมู่ของต" ON public.menu_categories
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((merchant_id = fn_my_user_id()))
  WITH CHECK ((merchant_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "อ่านหมวดหมู่เมนู" ON public.menu_categories;
CREATE POLICY "อ่านหมวดหมู่เมนู" ON public.menu_categories
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "ร้านลบเมนูของตัวเองที" ON public.menu_items;
CREATE POLICY "ร้านลบเมนูของตัวเองที" ON public.menu_items
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (((merchant_id = fn_my_user_id()) AND (EXISTS ( SELECT 1
   FROM (merchant_profiles m
     JOIN users u ON ((u.id = m.user_id)))
  WHERE ((m.user_id = fn_my_user_id()) AND (m.is_verified = true) AND (u.status = 'active'::user_status))))))
;

DROP POLICY IF EXISTS "ร้านเพิ่มเมนูของตัวเอ" ON public.menu_items;
CREATE POLICY "ร้านเพิ่มเมนูของตัวเอ" ON public.menu_items
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (((merchant_id = fn_my_user_id()) AND (EXISTS ( SELECT 1
   FROM (merchant_profiles m
     JOIN users u ON ((u.id = m.user_id)))
  WHERE ((m.user_id = fn_my_user_id()) AND (m.is_verified = true) AND (u.status = 'active'::user_status))))))
;

DROP POLICY IF EXISTS "ร้านแก้ไขเมนูของตัวเอ" ON public.menu_items;
CREATE POLICY "ร้านแก้ไขเมนูของตัวเอ" ON public.menu_items
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (((merchant_id = fn_my_user_id()) AND (EXISTS ( SELECT 1
   FROM (merchant_profiles m
     JOIN users u ON ((u.id = m.user_id)))
  WHERE ((m.user_id = fn_my_user_id()) AND (m.is_verified = true) AND (u.status = 'active'::user_status))))))
  WITH CHECK (((merchant_id = fn_my_user_id()) AND (EXISTS ( SELECT 1
   FROM (merchant_profiles m
     JOIN users u ON ((u.id = m.user_id)))
  WHERE ((m.user_id = fn_my_user_id()) AND (m.is_verified = true) AND (u.status = 'active'::user_status))))))
;

DROP POLICY IF EXISTS "อ่านเมนูอาหาร" ON public.menu_items;
CREATE POLICY "อ่านเมนูอาหาร" ON public.menu_items
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "ร้านจัดการเวลาเปิดปิด" ON public.merchant_hours;
CREATE POLICY "ร้านจัดการเวลาเปิดปิด" ON public.merchant_hours
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((merchant_id = fn_my_user_id()))
  WITH CHECK ((merchant_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "อ่านเวลาเปิดปิด" ON public.merchant_hours;
CREATE POLICY "อ่านเวลาเปิดปิด" ON public.merchant_hours
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "invoice_own_read" ON public.merchant_invoices;
CREATE POLICY "invoice_own_read" ON public.merchant_invoices
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((merchant_id = fn_uid()) OR fn_is_admin()))
;

DROP POLICY IF EXISTS "ดูร้านที่อนุมัติแล้ว" ON public.merchant_profiles;
CREATE POLICY "ดูร้านที่อนุมัติแล้ว" ON public.merchant_profiles
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((is_verified = true) OR (user_id = fn_my_user_id()) OR (fn_my_role() = 'admin'::user_role)))
;

DROP POLICY IF EXISTS "ร้านแก้ไขร้านตัวเอง" ON public.merchant_profiles;
CREATE POLICY "ร้านแก้ไขร้านตัวเอง" ON public.merchant_profiles
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((user_id = fn_my_user_id()))
  WITH CHECK ((user_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "notif_select_own" ON public.notifications;
CREATE POLICY "notif_select_own" ON public.notifications
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((user_id = fn_uid()))
;

DROP POLICY IF EXISTS "notif_update_own" ON public.notifications;
CREATE POLICY "notif_update_own" ON public.notifications
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((user_id = fn_uid()))
  WITH CHECK ((user_id = fn_uid()))
;

DROP POLICY IF EXISTS "ร้านลบกลุ่มตัวเลือกขอ" ON public.option_groups;
CREATE POLICY "ร้านลบกลุ่มตัวเลือกขอ" ON public.option_groups
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM menu_items mi
  WHERE ((mi.id = option_groups.item_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "ร้านเพิ่มกลุ่มตัวเลือ" ON public.option_groups;
CREATE POLICY "ร้านเพิ่มกลุ่มตัวเลือ" ON public.option_groups
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK ((EXISTS ( SELECT 1
   FROM menu_items mi
  WHERE ((mi.id = option_groups.item_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "ร้านแก้ไขกลุ่มตัวเลือ" ON public.option_groups;
CREATE POLICY "ร้านแก้ไขกลุ่มตัวเลือ" ON public.option_groups
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM menu_items mi
  WHERE ((mi.id = option_groups.item_id) AND (mi.merchant_id = fn_my_user_id())))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM menu_items mi
  WHERE ((mi.id = option_groups.item_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "อ่านกลุ่มตัวเลือก" ON public.option_groups;
CREATE POLICY "อ่านกลุ่มตัวเลือก" ON public.option_groups
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "ร้านลบตัวเลือกของตัวเ" ON public.options;
CREATE POLICY "ร้านลบตัวเลือกของตัวเ" ON public.options
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM (option_groups g
     JOIN menu_items mi ON ((mi.id = g.item_id)))
  WHERE ((g.id = options.group_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "ร้านเพิ่มตัวเลือกของต" ON public.options;
CREATE POLICY "ร้านเพิ่มตัวเลือกของต" ON public.options
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (option_groups g
     JOIN menu_items mi ON ((mi.id = g.item_id)))
  WHERE ((g.id = options.group_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "ร้านแก้ไขตัวเลือกของต" ON public.options;
CREATE POLICY "ร้านแก้ไขตัวเลือกของต" ON public.options
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM (option_groups g
     JOIN menu_items mi ON ((mi.id = g.item_id)))
  WHERE ((g.id = options.group_id) AND (mi.merchant_id = fn_my_user_id())))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (option_groups g
     JOIN menu_items mi ON ((mi.id = g.item_id)))
  WHERE ((g.id = options.group_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "อ่านตัวเลือก" ON public.options;
CREATE POLICY "อ่านตัวเลือก" ON public.options
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "oa_related_read" ON public.order_assignments;
CREATE POLICY "oa_related_read" ON public.order_assignments
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((fn_is_admin() OR (rider_id = fn_uid()) OR (EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_assignments.order_id) AND ((o.customer_id = fn_uid()) OR (o.merchant_id = fn_uid())))))))
;

DROP POLICY IF EXISTS "ดูตัวเลือกเสริมในออเด" ON public.order_item_options;
CREATE POLICY "ดูตัวเลือกเสริมในออเด" ON public.order_item_options
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM (order_items oi
     JOIN orders o ON ((o.id = oi.order_id)))
  WHERE ((oi.id = order_item_options.order_item_id) AND ((o.customer_id = fn_my_user_id()) OR (o.merchant_id = fn_my_user_id()) OR (o.rider_id = fn_my_user_id()) OR ((fn_my_role() = 'rider'::user_role) AND (o.status = 'ready_for_pickup'::order_status) AND (o.rider_id IS NULL)) OR (fn_my_role() = 'admin'::user_role))))))
;

DROP POLICY IF EXISTS "ดูรายการอาหารในออเดอร" ON public.order_items;
CREATE POLICY "ดูรายการอาหารในออเดอร" ON public.order_items
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_items.order_id) AND ((o.customer_id = fn_my_user_id()) OR (o.merchant_id = fn_my_user_id()) OR (o.rider_id = fn_my_user_id()) OR ((fn_my_role() = 'rider'::user_role) AND (o.status = 'ready_for_pickup'::order_status) AND (o.rider_id IS NULL)) OR (fn_my_role() = 'admin'::user_role))))))
;

DROP POLICY IF EXISTS "osh_related_read" ON public.order_status_history;
CREATE POLICY "osh_related_read" ON public.order_status_history
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((fn_is_admin() OR (EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_status_history.order_id) AND ((o.customer_id = fn_uid()) OR (o.merchant_id = fn_uid()) OR (o.rider_id = fn_uid())))))))
;

DROP POLICY IF EXISTS "ดูออเดอร์ที่เกี่ยวข้อ" ON public.orders;
CREATE POLICY "ดูออเดอร์ที่เกี่ยวข้อ" ON public.orders
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((customer_id = fn_my_user_id()) OR (merchant_id = fn_my_user_id()) OR (rider_id = fn_my_user_id()) OR ((fn_my_role() = 'rider'::user_role) AND (status = 'ready_for_pickup'::order_status) AND (rider_id IS NULL)) OR (fn_my_role() = 'admin'::user_role)))
;

DROP POLICY IF EXISTS "แอดมินจัดการ payment" ON public.payments;
CREATE POLICY "แอดมินจัดการ payment" ON public.payments
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((fn_my_role() = 'admin'::user_role))
  WITH CHECK ((fn_my_role() = 'admin'::user_role))
;

DROP POLICY IF EXISTS "review_select_public" ON public.reviews;
CREATE POLICY "review_select_public" ON public.reviews
  AS PERMISSIVE
  FOR SELECT
  TO anon,authenticated
  USING ((is_hidden = false))
;

DROP POLICY IF EXISTS "อ่านพิกัดไรเดอร์" ON public.rider_locations;
CREATE POLICY "อ่านพิกัดไรเดอร์" ON public.rider_locations
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((rider_id = fn_my_user_id()) OR (fn_my_role() = 'admin'::user_role) OR (EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = rider_locations.order_id) AND (o.customer_id = fn_my_user_id()))))))
;

DROP POLICY IF EXISTS "ไรเดอร์ส่งพิกัด" ON public.rider_locations;
CREATE POLICY "ไรเดอร์ส่งพิกัด" ON public.rider_locations
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK ((rider_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "rider_self_read" ON public.rider_profiles;
CREATE POLICY "rider_self_read" ON public.rider_profiles
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((user_id = fn_uid()) OR fn_is_admin()))
;

DROP POLICY IF EXISTS "rider_self_update" ON public.rider_profiles;
CREATE POLICY "rider_self_update" ON public.rider_profiles
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((user_id = fn_uid()))
  WITH CHECK ((user_id = fn_uid()))
;

DROP POLICY IF EXISTS "อ่านข้อมูลตัวเองได้" ON public.users;
CREATE POLICY "อ่านข้อมูลตัวเองได้" ON public.users
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((auth_uid = ( SELECT auth.uid() AS uid)) OR (fn_my_role() = 'admin'::user_role)))
;

DROP POLICY IF EXISTS "แก้ไขข้อมูลตัวเองได้" ON public.users;
CREATE POLICY "แก้ไขข้อมูลตัวเองได้" ON public.users
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((auth_uid = ( SELECT auth.uid() AS uid)))
  WITH CHECK ((auth_uid = ( SELECT auth.uid() AS uid)))
;

DROP POLICY IF EXISTS "แอดมินแก้ users" ON public.users;
CREATE POLICY "แอดมินแก้ users" ON public.users
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((fn_my_role() = 'admin'::user_role))
  WITH CHECK ((fn_my_role() = 'admin'::user_role))
;

DROP POLICY IF EXISTS "zones_public_read" ON public.zones;
CREATE POLICY "zones_public_read" ON public.zones
  AS PERMISSIVE
  FOR SELECT
  TO anon,authenticated
  USING (true)
;


-- ----------------------------------------------------------------------------
-- 8. Storage Buckets & Storage Policies
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES 
  ('kyc-documents', 'kyc-documents', false, 10485760, ARRAY['image/jpeg', 'image/png', 'application/pdf']),
  ('payment-slips', 'payment-slips', false, 10485760, ARRAY['image/jpeg', 'image/png', 'application/pdf']),
  ('menu-items', 'menu-items', true, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('delivery-proofs', 'delivery-proofs', true, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage RLS Policies
DROP POLICY IF EXISTS "Public Access Menu Items" ON storage.objects;
CREATE POLICY "Public Access Menu Items" ON storage.objects FOR SELECT TO public USING (bucket_id = 'menu-items');

DROP POLICY IF EXISTS "Public Insert Menu Items" ON storage.objects;
CREATE POLICY "Public Insert Menu Items" ON storage.objects FOR INSERT TO public WITH CHECK (bucket_id = 'menu-items');

DROP POLICY IF EXISTS "Public Update Menu Items" ON storage.objects;
CREATE POLICY "Public Update Menu Items" ON storage.objects FOR UPDATE TO public USING (bucket_id = 'menu-items');

DROP POLICY IF EXISTS "Public Access Delivery Proofs" ON storage.objects;
CREATE POLICY "Public Access Delivery Proofs" ON storage.objects FOR SELECT TO public USING (bucket_id = 'delivery-proofs');

DROP POLICY IF EXISTS "Public Insert Delivery Proofs" ON storage.objects;
CREATE POLICY "Public Insert Delivery Proofs" ON storage.objects FOR INSERT TO public WITH CHECK (bucket_id = 'delivery-proofs');

DROP POLICY IF EXISTS "Customers upload own payment slips" ON storage.objects;
CREATE POLICY "Customers upload own payment slips" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  (bucket_id = 'payment-slips') AND 
  (array_length(storage.foldername(name), 1) = 2) AND 
  ((storage.foldername(name))[1] = (public.fn_my_user_id())::text)
);

DROP POLICY IF EXISTS "Customers and admins read payment slips" ON storage.objects;
CREATE POLICY "Customers and admins read payment slips" ON storage.objects FOR SELECT TO authenticated
USING (
  (bucket_id = 'payment-slips') AND (
    ((array_length(storage.foldername(name), 1) = 2) AND ((storage.foldername(name))[1] = (public.fn_my_user_id())::text)) OR 
    (public.fn_my_role() = 'admin'::public.user_role)
  )
);

-- ----------------------------------------------------------------------------
-- 9. Initial System Seed Data (Zones, GP Tiers, Refined Distance Pricing, Platform Fees)
-- ----------------------------------------------------------------------------

INSERT INTO public.zones (id, name, is_active)
VALUES 
  (1, 'โซนหลัก', true),
  (2, 'ท่าคันโท', true),
  (3, 'ศรีธาตุ', true)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, is_active = EXCLUDED.is_active;

INSERT INTO public.gp_tiers (id, name, min_monthly_orders, gp_percent, is_active)
VALUES 
  (4, 'ร้านใหม่', 0, 5, true),
  (5, 'ร้านทั่วไป', 500, 7, true),
  (6, 'ร้านยอดนิยม', 1000, 10, true)
ON CONFLICT (id) DO UPDATE SET min_monthly_orders = EXCLUDED.min_monthly_orders, gp_percent = EXCLUDED.gp_percent, is_active = EXCLUDED.is_active;

INSERT INTO public.pricing_tiers (id, version, min_km, max_km, base_fare, base_at_km, per_km_rate, is_active)
VALUES 
  (182, 1, 0, 1.0, 15, null, 0, true),
  (188, 1, 1.0, 1.5, 15, 1.0, 10, true),
  (189, 1, 1.5, 2.5, 20, 1.5, 5, true),
  (183, 1, 2.5, 3.9, 25, 2.9, 1, true),
  (184, 1, 3.9, 5.8, 30, null, 0, true),
  (185, 1, 5.8, 10.8, 30, 5.8, 5, true),
  (186, 1, 10.8, 15.8, 55, 10.8, 7, true),
  (187, 1, 15.8, null, 90, 15.8, 10, true)
ON CONFLICT (id) DO UPDATE SET 
  version = EXCLUDED.version, 
  min_km = EXCLUDED.min_km, 
  max_km = EXCLUDED.max_km, 
  base_fare = EXCLUDED.base_fare, 
  base_at_km = EXCLUDED.base_at_km, 
  per_km_rate = EXCLUDED.per_km_rate, 
  is_active = EXCLUDED.is_active;

INSERT INTO public.platform_fee_rules (id, min_subtotal, max_subtotal, fee_amount, is_active)
VALUES 
  (1, 0, 199.99, 2, true),
  (3, 200, 499.99, 5, true),
  (2, 500, null, 7, true)
ON CONFLICT (id) DO UPDATE SET 
  min_subtotal = EXCLUDED.min_subtotal, 
  max_subtotal = EXCLUDED.max_subtotal, 
  fee_amount = EXCLUDED.fee_amount, 
  is_active = EXCLUDED.is_active;

INSERT INTO public.platform_finance_settings (id, tax_reserve_percent)
VALUES (1, 7)
ON CONFLICT (id) DO UPDATE SET tax_reserve_percent = EXCLUDED.tax_reserve_percent;

SELECT setval('public.zones_id_seq', (SELECT MAX(id) FROM public.zones));
SELECT setval('public.gp_tiers_id_seq', (SELECT MAX(id) FROM public.gp_tiers));
SELECT setval('public.pricing_tiers_id_seq', (SELECT MAX(id) FROM public.pricing_tiers));
SELECT setval('public.platform_fee_rules_id_seq', (SELECT MAX(id) FROM public.platform_fee_rules));
