-- ============================================================================
-- DUMRI AI CFO Automated Daily Earnings Email & Vault pg_cron Auth Migration
-- 1. Optional report_email + daily_email_enabled on merchant_profiles & rider_profiles
-- 2. Immutable idempotent daily_earnings_statements ledger with strict RLS
-- 3. Vault-backed cron secret (dumri_cron_key) + service_role fn_verify_cron_secret
-- 4. 100% deterministic SQL aggregation RPCs (Zero LLM financial arithmetic)
-- 5. Fix pg_cron HTTP 401 on dumri-autonomous-enterprise-24x7 + schedule 06:00 & 07:00 BKK
-- ============================================================================

-- 1. Optional email report preferences on merchant_profiles & rider_profiles
ALTER TABLE public.merchant_profiles
  ADD COLUMN IF NOT EXISTS report_email text,
  ADD COLUMN IF NOT EXISTS daily_email_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE public.rider_profiles
  ADD COLUMN IF NOT EXISTS report_email text,
  ADD COLUMN IF NOT EXISTS daily_email_enabled boolean NOT NULL DEFAULT true;

-- 2. Daily Earnings Statements table (Idempotent per recipient_type + recipient_id + report_date)
CREATE TABLE IF NOT EXISTS public.daily_earnings_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_type text NOT NULL CHECK (recipient_type IN ('merchant', 'rider', 'ceo')),
  recipient_id bigint NOT NULL DEFAULT 0,
  recipient_name text NOT NULL DEFAULT '',
  recipient_email text,
  report_date date NOT NULL,
  orders_completed integer NOT NULL DEFAULT 0,
  orders_cancelled integer NOT NULL DEFAULT 0,
  gross_food_subtotal numeric(12,2) NOT NULL DEFAULT 0,
  pre_vat_subtotal numeric(12,2) NOT NULL DEFAULT 0,
  vat_enabled boolean NOT NULL DEFAULT false,
  vat_rate numeric(5,2) NOT NULL DEFAULT 0,
  vat_amount numeric(12,2) NOT NULL DEFAULT 0,
  gp_percent numeric(5,2) NOT NULL DEFAULT 5,
  gp_amount numeric(12,2) NOT NULL DEFAULT 0,
  cash_collected numeric(12,2) NOT NULL DEFAULT 0,
  promptpay_payable_t1 numeric(12,2) NOT NULL DEFAULT 0,
  rider_delivery_earnings numeric(12,2) NOT NULL DEFAULT 0,
  rider_cost_reimbursement numeric(12,2) NOT NULL DEFAULT 0,
  net_payout numeric(12,2) NOT NULL DEFAULT 0,
  cfo_note text NOT NULL DEFAULT '',
  reconciliation_status text NOT NULL DEFAULT 'verified' CHECK (reconciliation_status IN ('verified', 'anomaly_held')),
  anomaly_reason text,
  delivery_channel text NOT NULL DEFAULT 'in_app_only' CHECK (delivery_channel IN ('email', 'in_app_only', 'email_and_in_app')),
  email_provider text NOT NULL DEFAULT 'in_app_fallback' CHECK (email_provider IN ('resend', 'brevo', 'in_app_fallback')),
  email_status text NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'skipped_no_email', 'skipped_opted_out', 'skipped_no_provider', 'held_anomaly', 'failed')),
  provider_message_id text,
  error_message text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_daily_earnings_statement UNIQUE (recipient_type, recipient_id, report_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_earnings_statements_date
  ON public.daily_earnings_statements (report_date DESC, recipient_type);

CREATE INDEX IF NOT EXISTS idx_daily_earnings_statements_recipient
  ON public.daily_earnings_statements (recipient_type, recipient_id, report_date DESC);

ALTER TABLE public.daily_earnings_statements ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'daily_earnings_statements'
      AND policyname = 'admin_manage_daily_earnings_statements'
  ) THEN
    CREATE POLICY admin_manage_daily_earnings_statements
      ON public.daily_earnings_statements
      FOR ALL
      TO authenticated
      USING (public.fn_is_admin())
      WITH CHECK (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'daily_earnings_statements'
      AND policyname = 'partner_read_own_daily_earnings_statements'
  ) THEN
    CREATE POLICY partner_read_own_daily_earnings_statements
      ON public.daily_earnings_statements
      FOR SELECT
      TO authenticated
      USING (
        recipient_type IN ('merchant', 'rider')
        AND recipient_id = public.fn_my_user_id()
      );
  END IF;
END $$;

-- 3. Cryptographic Vault Cron Secret + service_role verifier (fixes pg_cron HTTP 401)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'dumri_cron_key') THEN
    PERFORM vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'dumri_cron_key',
      'DUMRI Autonomous HQ & CFO Daily Earnings Cron Authentication Secret'
    );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_verify_cron_secret(p_token text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, vault, extensions
AS $$
DECLARE
  v_secret text;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN false;
  END IF;

  SELECT decrypted_secret
  INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'dumri_cron_key'
  LIMIT 1;

  IF v_secret IS NULL OR length(trim(v_secret)) < 16 THEN
    RETURN false;
  END IF;

  RETURN extensions.digest(trim(p_token), 'sha256') = extensions.digest(trim(v_secret), 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION public.fn_verify_cron_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_verify_cron_secret(text) TO service_role;

-- 4. Deterministic SQL Aggregation RPCs (100% SQL math, zero LLM arithmetic)
CREATE OR REPLACE FUNCTION public.fn_compute_daily_merchant_earnings(
  p_report_date date DEFAULT ((now() AT TIME ZONE 'Asia/Bangkok')::date - 1)
)
RETURNS TABLE (
  merchant_id bigint,
  shop_name text,
  recipient_email text,
  daily_email_enabled boolean,
  orders_completed integer,
  orders_cancelled integer,
  gross_food_subtotal numeric,
  pre_vat_subtotal numeric,
  vat_enabled boolean,
  vat_rate numeric,
  vat_amount numeric,
  gp_percent numeric,
  gp_amount numeric,
  cash_collected numeric,
  promptpay_payable_t1 numeric,
  net_payout numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_start timestamptz := (p_report_date::timestamp AT TIME ZONE 'Asia/Bangkok');
  v_end timestamptz := ((p_report_date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok');
BEGIN
  RETURN QUERY
  WITH day_orders AS (
    SELECT
      o.merchant_id,
      o.status,
      o.payment_method,
      COALESCE(o.subtotal, 0)::numeric AS subtotal,
      COALESCE(o.pre_vat_subtotal, o.subtotal, 0)::numeric AS pre_vat_sub,
      COALESCE(o.vat_enabled, false) AS order_vat_enabled,
      COALESCE(o.vat_rate, 0)::numeric AS order_vat_rate,
      COALESCE(o.vat_amount, 0)::numeric AS order_vat_amt,
      COALESCE(o.gp_percent, 5)::numeric AS order_gp_pct,
      COALESCE(o.gp_amount, 0)::numeric AS order_gp_amt,
      COALESCE(o.merchant_payout, 0)::numeric AS order_merchant_payout
    FROM public.orders o
    WHERE o.merchant_id IS NOT NULL
      AND (
        (o.status = 'delivered' AND COALESCE(o.delivered_at, o.placed_at) >= v_start AND COALESCE(o.delivered_at, o.placed_at) < v_end)
        OR (o.status IN ('cancelled', 'merchant_rejected') AND COALESCE(o.cancelled_at, o.placed_at) >= v_start AND COALESCE(o.cancelled_at, o.placed_at) < v_end)
      )
  ),
  agg AS (
    SELECT
      d.merchant_id,
      COUNT(*) FILTER (WHERE d.status = 'delivered')::integer AS completed_cnt,
      COUNT(*) FILTER (WHERE d.status IN ('cancelled', 'merchant_rejected'))::integer AS cancelled_cnt,
      ROUND(COALESCE(SUM(d.subtotal) FILTER (WHERE d.status = 'delivered'), 0), 2) AS sum_subtotal,
      ROUND(COALESCE(SUM(d.pre_vat_sub) FILTER (WHERE d.status = 'delivered'), 0), 2) AS sum_pre_vat,
      BOOL_OR(d.order_vat_enabled AND d.order_vat_amt > 0) FILTER (WHERE d.status = 'delivered') AS any_vat,
      ROUND(COALESCE(MAX(d.order_vat_rate) FILTER (WHERE d.status = 'delivered' AND d.order_vat_enabled), 0), 2) AS max_vat_rate,
      ROUND(COALESCE(SUM(d.order_vat_amt) FILTER (WHERE d.status = 'delivered'), 0), 2) AS sum_vat,
      ROUND(COALESCE(AVG(d.order_gp_pct) FILTER (WHERE d.status = 'delivered'), 5), 2) AS avg_gp_pct,
      ROUND(COALESCE(SUM(d.order_gp_amt) FILTER (WHERE d.status = 'delivered'), 0), 2) AS sum_gp,
      ROUND(COALESCE(SUM(d.order_merchant_payout) FILTER (WHERE d.status = 'delivered' AND d.payment_method = 'cash'), 0), 2) AS sum_cash,
      ROUND(COALESCE(SUM(d.order_merchant_payout) FILTER (WHERE d.status = 'delivered' AND d.payment_method <> 'cash'), 0), 2) AS sum_promptpay,
      ROUND(COALESCE(SUM(d.order_merchant_payout) FILTER (WHERE d.status = 'delivered'), 0), 2) AS sum_payout
    FROM day_orders d
    GROUP BY d.merchant_id
  )
  SELECT
    a.merchant_id,
    COALESCE(mp.shop_name, u.full_name, 'ร้านค้าพาร์ทเนอร์')::text AS shop_name,
    COALESCE(NULLIF(trim(mp.report_email), ''), NULLIF(trim(u.email), ''))::text AS recipient_email,
    COALESCE(mp.daily_email_enabled, true) AS daily_email_enabled,
    a.completed_cnt,
    a.cancelled_cnt,
    a.sum_subtotal,
    a.sum_pre_vat,
    COALESCE(a.any_vat, COALESCE(mp.vat_enabled, false)) AS vat_enabled,
    CASE WHEN COALESCE(a.any_vat, false) THEN a.max_vat_rate ELSE COALESCE(mp.vat_rate, 0) END AS vat_rate,
    a.sum_vat,
    a.avg_gp_pct,
    a.sum_gp,
    a.sum_cash,
    a.sum_promptpay,
    a.sum_payout
  FROM agg a
  LEFT JOIN public.merchant_profiles mp ON mp.user_id = a.merchant_id
  LEFT JOIN public.users u ON u.id = a.merchant_id
  WHERE a.completed_cnt > 0 OR a.cancelled_cnt > 0
  ORDER BY a.sum_payout DESC, a.merchant_id ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_compute_daily_rider_earnings(
  p_report_date date DEFAULT ((now() AT TIME ZONE 'Asia/Bangkok')::date - 1)
)
RETURNS TABLE (
  rider_id bigint,
  rider_name text,
  recipient_email text,
  daily_email_enabled boolean,
  orders_completed integer,
  orders_cancelled integer,
  rider_delivery_earnings numeric,
  rider_cost_reimbursement numeric,
  cash_collected numeric,
  promptpay_payable_t1 numeric,
  net_payout numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_start timestamptz := (p_report_date::timestamp AT TIME ZONE 'Asia/Bangkok');
  v_end timestamptz := ((p_report_date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok');
BEGIN
  RETURN QUERY
  WITH day_orders AS (
    SELECT
      o.rider_id,
      o.status,
      o.payment_method,
      COALESCE(o.rider_payout, o.delivery_fee, 0)::numeric AS order_rider_payout,
      CASE
        WHEN o.status = 'cancelled'
          AND o.return_shop_photo_url IS NOT NULL
          AND length(trim(o.return_shop_photo_url)) > 0
          AND o.payment_method = 'cash'
        THEN COALESCE(o.subtotal, 0)::numeric
        ELSE 0::numeric
      END AS food_reimburse
    FROM public.orders o
    WHERE o.rider_id IS NOT NULL
      AND (
        (o.status = 'delivered' AND COALESCE(o.delivered_at, o.placed_at) >= v_start AND COALESCE(o.delivered_at, o.placed_at) < v_end)
        OR (o.status = 'cancelled' AND COALESCE(o.cancelled_at, o.placed_at) >= v_start AND COALESCE(o.cancelled_at, o.placed_at) < v_end)
      )
  ),
  agg AS (
    SELECT
      d.rider_id,
      COUNT(*) FILTER (WHERE d.status = 'delivered')::integer AS completed_cnt,
      COUNT(*) FILTER (WHERE d.status = 'cancelled')::integer AS cancelled_cnt,
      ROUND(COALESCE(SUM(d.order_rider_payout) FILTER (WHERE d.status = 'delivered'), 0), 2) AS sum_delivery,
      ROUND(COALESCE(SUM(d.food_reimburse), 0), 2) AS sum_reimburse,
      ROUND(COALESCE(SUM(d.order_rider_payout) FILTER (WHERE d.status = 'delivered' AND d.payment_method = 'cash'), 0), 2) AS sum_cash,
      ROUND(
        COALESCE(SUM(d.order_rider_payout) FILTER (WHERE d.status = 'delivered' AND d.payment_method <> 'cash'), 0)
        + COALESCE(SUM(d.food_reimburse), 0),
        2
      ) AS sum_promptpay
    FROM day_orders d
    GROUP BY d.rider_id
  )
  SELECT
    a.rider_id,
    COALESCE(u.full_name, 'ไรเดอร์พาร์ทเนอร์')::text AS rider_name,
    COALESCE(NULLIF(trim(rp.report_email), ''), NULLIF(trim(u.email), ''))::text AS recipient_email,
    COALESCE(rp.daily_email_enabled, true) AS daily_email_enabled,
    a.completed_cnt,
    a.cancelled_cnt,
    a.sum_delivery,
    a.sum_reimburse,
    a.sum_cash,
    a.sum_promptpay,
    ROUND(a.sum_delivery + a.sum_reimburse, 2) AS net_payout
  FROM agg a
  LEFT JOIN public.rider_profiles rp ON rp.user_id = a.rider_id
  LEFT JOIN public.users u ON u.id = a.rider_id
  WHERE a.completed_cnt > 0 OR a.cancelled_cnt > 0 OR a.sum_reimburse > 0
  ORDER BY net_payout DESC, a.rider_id ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_compute_daily_ceo_morning_kpi(
  p_report_date date DEFAULT ((now() AT TIME ZONE 'Asia/Bangkok')::date - 1)
)
RETURNS TABLE (
  report_date date,
  active_users_count integer,
  completed_jobs_count integer,
  cancelled_jobs_count integer,
  total_gmv_thb numeric,
  platform_revenue_thb numeric,
  merchant_payout_total_thb numeric,
  rider_payout_total_thb numeric,
  vat_collected_total_thb numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_start timestamptz := (p_report_date::timestamp AT TIME ZONE 'Asia/Bangkok');
  v_end timestamptz := ((p_report_date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok');
BEGIN
  RETURN QUERY
  WITH day_orders AS (
    SELECT *
    FROM public.orders o
    WHERE COALESCE(o.delivered_at, o.cancelled_at, o.placed_at) >= v_start
      AND COALESCE(o.delivered_at, o.cancelled_at, o.placed_at) < v_end
  ),
  active_participants AS (
    SELECT customer_id AS uid FROM day_orders WHERE customer_id IS NOT NULL
    UNION
    SELECT merchant_id AS uid FROM day_orders WHERE merchant_id IS NOT NULL
    UNION
    SELECT rider_id AS uid FROM day_orders WHERE rider_id IS NOT NULL
  )
  SELECT
    p_report_date,
    (SELECT COUNT(*)::integer FROM active_participants) AS active_users_count,
    COUNT(*) FILTER (WHERE status = 'delivered')::integer AS completed_jobs_count,
    COUNT(*) FILTER (WHERE status IN ('cancelled', 'merchant_rejected'))::integer AS cancelled_jobs_count,
    ROUND(COALESCE(SUM(total_amount) FILTER (WHERE status = 'delivered'), 0), 2) AS total_gmv_thb,
    ROUND(COALESCE(SUM(COALESCE(gp_amount, 0) + COALESCE(platform_fee, 0)) FILTER (WHERE status = 'delivered'), 0), 2) AS platform_revenue_thb,
    ROUND(COALESCE(SUM(COALESCE(merchant_payout, 0)) FILTER (WHERE status = 'delivered'), 0), 2) AS merchant_payout_total_thb,
    ROUND(COALESCE(SUM(COALESCE(rider_payout, delivery_fee, 0)) FILTER (WHERE status = 'delivered'), 0), 2) AS rider_payout_total_thb,
    ROUND(COALESCE(SUM(COALESCE(vat_amount, 0)) FILTER (WHERE status = 'delivered'), 0), 2) AS vat_collected_total_thb
  FROM day_orders;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_compute_daily_merchant_earnings(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_compute_daily_merchant_earnings(date) TO service_role;

REVOKE ALL ON FUNCTION public.fn_compute_daily_rider_earnings(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_compute_daily_rider_earnings(date) TO service_role;

REVOKE ALL ON FUNCTION public.fn_compute_daily_ceo_morning_kpi(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_compute_daily_ceo_morning_kpi(date) TO service_role;

-- 5. Fix pg_cron HTTP 401 using Vault secret + schedule 06:00 BKK CFO dispatch & 07:00 BKK CEO 3-KPI brief
SELECT cron.schedule(
  'dumri-autonomous-enterprise-24x7',
  '*/15 * * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://yenzejmpdxbocgqpvogu.supabase.co/functions/v1/dumri-cfo-daily-email',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-dumri-cron-key', COALESCE((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'dumri_cron_key' LIMIT 1), '')
    ),
    body := jsonb_build_object('action', 'autonomous_cycle', 'trigger', 'pg_cron_15m')
  );
  $cron$
);

SELECT cron.schedule(
  'dumri-cfo-daily-earnings-0600-bkk',
  '0 23 * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://yenzejmpdxbocgqpvogu.supabase.co/functions/v1/dumri-cfo-daily-email',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-dumri-cron-key', COALESCE((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'dumri_cron_key' LIMIT 1), '')
    ),
    body := jsonb_build_object('action', 'run_daily_earnings_dispatch', 'trigger', 'pg_cron_0600_bkk')
  );
  $cron$
);

SELECT cron.schedule(
  'dumri-ceo-morning-kpi-0700-bkk',
  '0 0 * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://yenzejmpdxbocgqpvogu.supabase.co/functions/v1/dumri-cfo-daily-email',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-dumri-cron-key', COALESCE((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'dumri_cron_key' LIMIT 1), '')
    ),
    body := jsonb_build_object('action', 'run_ceo_morning_brief', 'trigger', 'pg_cron_0700_bkk')
  );
  $cron$
);

-- 6. Record AI CFO Daily Earnings Email policy in hq_project_knowledge
INSERT INTO public.hq_project_knowledge (
  key, category, owner_dept, title, status, summary, details, updated_by, updated_at
) VALUES (
  'ai_cfo_daily_earnings_email_policy',
  'finance',
  'cfo',
  'นโยบายส่งอีเมลสรุปรายได้รายวันอัตโนมัติโดย CFO พิมพ์ใจ (06:00 น. + CEO 07:00 น.)',
  'active',
  'คำนวณตัวเลข 100% จาก SQL (ห้าม AI บวกเลขเอง) • ตรวจความผิดปกติก่อนส่ง • ส่งอัตโนมัติ 06:00 น. เวลาไทยตรงรอบ T+1 ผ่าน Resend/Brevo พร้อม Fallback ในแอปสำหรับผู้ที่ไม่ได้ใส่อีเมล และส่งสรุป 3 ตัวเลขหลักให้ CEO ตอน 07:00 น.',
  jsonb_build_object(
    'merchant_rider_cron_bkk', '06:00 Asia/Bangkok (23:00 UTC)',
    'ceo_brief_cron_bkk', '07:00 Asia/Bangkok (00:00 UTC)',
    'providers', jsonb_build_array('resend', 'brevo', 'in_app_fallback'),
    'idempotency_key', 'UNIQUE (recipient_type, recipient_id, report_date)',
    'zero_order_policy', 'skip_zero_orders_no_spam_rule_52'
  ),
  'Antigravity Migration (Round 36)',
  now()
)
ON CONFLICT (key) DO UPDATE SET
  category = EXCLUDED.category,
  owner_dept = EXCLUDED.owner_dept,
  title = EXCLUDED.title,
  status = EXCLUDED.status,
  summary = EXCLUDED.summary,
  details = EXCLUDED.details,
  updated_by = EXCLUDED.updated_by,
  updated_at = now();
