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

