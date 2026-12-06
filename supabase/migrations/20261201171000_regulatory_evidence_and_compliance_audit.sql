-- ============================================================================
-- Migration: 20261201171000_regulatory_evidence_and_compliance_audit.sql
-- Purpose:
--   Government Regulatory & Tax Audit Evidence Tables for DUMRI Platform
--   (Thai Revenue Dept e-Payment Pass-Through Separation, OTCC/ETDA Tariff Log,
--    Closed-Loop DUMRI Coin Liability Ledger, and Google Maps 2025-2026 Quota Guard)
-- Strictly additive & idempotent migration.
-- ============================================================================

-- 1) Legal Consent & Payment Collection Agency Agreement Log
CREATE TABLE IF NOT EXISTS public.user_legal_consents (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  user_role TEXT NOT NULL,
  document_type TEXT NOT NULL DEFAULT 'payment_agency_and_tos',
  document_version TEXT NOT NULL DEFAULT '2026.12.v1',
  clause_summary TEXT NOT NULL DEFAULT 'แต่งตั้งบริษัท ดำริ แพลตฟอร์ม จำกัด เป็นตัวแทนรับชำระเงินแทนร้านค้า/ไรเดอร์ เพื่อนำส่งมอบยอดเงินผ่านมือตามรอบบัญชี',
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_user_legal_consents_user_doc
  ON public.user_legal_consents (user_id, document_type, accepted_at DESC);

ALTER TABLE public.user_legal_consents ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_legal_consents' AND policyname = 'legal_consents_self_or_admin_read'
  ) THEN
    CREATE POLICY "legal_consents_self_or_admin_read"
      ON public.user_legal_consents
      FOR SELECT
      TO authenticated
      USING (
        user_id = public.fn_my_user_id()
        OR public.fn_my_role() = 'admin'::public.user_role
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_legal_consents' AND policyname = 'legal_consents_self_or_admin_insert'
  ) THEN
    CREATE POLICY "legal_consents_self_or_admin_insert"
      ON public.user_legal_consents
      FOR INSERT
      TO authenticated
      WITH CHECK (
        user_id = public.fn_my_user_id()
        OR public.fn_my_role() = 'admin'::public.user_role
      );
  END IF;
END $$;

-- 2) Immutable Tariff & GP Rate Audit Log (OTCC / ETDA DPS transparency)
CREATE TABLE IF NOT EXISTS public.platform_tariff_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  gp_tier_1_percent NUMERIC(5,2) NOT NULL,
  gp_tier_2_percent NUMERIC(5,2) NOT NULL,
  gp_tier_3_percent NUMERIC(5,2) NOT NULL,
  customer_fee_amount NUMERIC(10,2) NOT NULL DEFAULT 2.00,
  merchant_fee_type TEXT NOT NULL DEFAULT 'tiered',
  merchant_flat_fee NUMERIC(10,2) NOT NULL DEFAULT 2.00,
  ride_platform_fee NUMERIC(10,2) NOT NULL DEFAULT 2.00,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  change_reason TEXT NOT NULL DEFAULT 'บันทึกอัตราค่าบริการมาตรฐานแพลตฟอร์ม DUMRI',
  changed_by_user_id BIGINT REFERENCES public.users(id),
  changed_by_name TEXT NOT NULL DEFAULT 'Super Admin',
  previous_snapshot JSONB,
  new_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_platform_tariff_audit_created
  ON public.platform_tariff_audit_logs (created_at DESC);

ALTER TABLE public.platform_tariff_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'platform_tariff_audit_logs' AND policyname = 'tariff_audit_auth_read'
  ) THEN
    CREATE POLICY "tariff_audit_auth_read"
      ON public.platform_tariff_audit_logs
      FOR SELECT
      TO authenticated
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'platform_tariff_audit_logs' AND policyname = 'tariff_audit_admin_insert'
  ) THEN
    CREATE POLICY "tariff_audit_admin_insert"
      ON public.platform_tariff_audit_logs
      FOR INSERT
      TO authenticated
      WITH CHECK (public.fn_my_role() = 'admin'::public.user_role);
  END IF;
END $$;

INSERT INTO public.platform_tariff_audit_logs (
  gp_tier_1_percent,
  gp_tier_2_percent,
  gp_tier_3_percent,
  customer_fee_amount,
  merchant_fee_type,
  merchant_flat_fee,
  ride_platform_fee,
  change_reason,
  changed_by_name,
  new_snapshot
)
SELECT
  3.00, 5.00, 7.00, 2.00, 'tiered', 2.00, 2.00,
  'อัตราเริ่มต้นช่วงเปิดตัว อ.ศรีธาตุ–อ.ท่าคันโท (GP ขั้นบันได 3/5/7% + ค่าระบบ 2฿)',
  'Romrawin Itthiyaphirom (Super Admin)',
  jsonb_build_object(
    'gp_tier_1_percent', 3,
    'gp_tier_2_percent', 5,
    'gp_tier_3_percent', 7,
    'customer_fee_amount', 2,
    'merchant_fee_type', 'tiered',
    'merchant_tier_1_fee', 2,
    'merchant_tier_2_fee', 5,
    'merchant_tier_3_fee', 7
  )
WHERE NOT EXISTS (SELECT 1 FROM public.platform_tariff_audit_logs LIMIT 1);

-- 3) Closed-Loop DUMRI Coin Policy & Deferred Liability Register (TFRS / SEC / BOT Safe)
CREATE TABLE IF NOT EXISTS public.dumri_coin_policy_and_ledger (
  id BIGSERIAL PRIMARY KEY,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('policy_baseline', 'issue', 'redeem', 'adjust')),
  user_id BIGINT REFERENCES public.users(id),
  order_id BIGINT REFERENCES public.orders(id),
  coins_delta INTEGER NOT NULL DEFAULT 0,
  max_system_coins INTEGER NOT NULL DEFAULT 1000000 CHECK (max_system_coins = 1000000),
  max_redemption_baht_per_coin NUMERIC(10,2) NOT NULL DEFAULT 15.00 CHECK (max_redemption_baht_per_coin > 0 AND max_redemption_baht_per_coin <= 50),
  liability_delta_thb NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  legal_classification TEXT NOT NULL DEFAULT 'closed_loop_loyalty_points_non_cashable',
  note TEXT NOT NULL DEFAULT '',
  created_by BIGINT REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dumri_coin_ledger_created
  ON public.dumri_coin_policy_and_ledger (created_at DESC);

ALTER TABLE public.dumri_coin_policy_and_ledger ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dumri_coin_policy_and_ledger' AND policyname = 'coin_ledger_admin_all'
  ) THEN
    CREATE POLICY "coin_ledger_admin_all"
      ON public.dumri_coin_policy_and_ledger
      FOR ALL
      TO authenticated
      USING (public.fn_my_role() = 'admin'::public.user_role)
      WITH CHECK (public.fn_my_role() = 'admin'::public.user_role);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dumri_coin_policy_and_ledger' AND policyname = 'coin_policy_auth_read'
  ) THEN
    CREATE POLICY "coin_policy_auth_read"
      ON public.dumri_coin_policy_and_ledger
      FOR SELECT
      TO authenticated
      USING (entry_type = 'policy_baseline' OR user_id = public.fn_my_user_id());
  END IF;
END $$;

INSERT INTO public.dumri_coin_policy_and_ledger (
  entry_type,
  coins_delta,
  max_system_coins,
  max_redemption_baht_per_coin,
  liability_delta_thb,
  legal_classification,
  note
)
SELECT
  'policy_baseline',
  0,
  1000000,
  15.00,
  0.00,
  'closed_loop_loyalty_points_non_cashable',
  'นโยบายตั้งต้นเหรียญ DUMRI: แต้มสะสมระบบปิด จำกัด 1,000,000 เหรียญทั้งระบบ เพดานส่วนลดสูงสุด 15 บาท/เหรียญ แลกคืนเป็นเงินสดและโอนนอกแอปไม่ได้ ไม่ใช่ e-Money และไม่ใช่หลักทรัพย์'
WHERE NOT EXISTS (
  SELECT 1 FROM public.dumri_coin_policy_and_ledger WHERE entry_type = 'policy_baseline'
);

-- 4) External API Usage & Budget Cap Guard (Google Maps 2025-2026 per-SKU Caps)
CREATE TABLE IF NOT EXISTS public.api_usage_budget_logs (
  id BIGSERIAL PRIMARY KEY,
  period_month TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'google_maps',
  sku_name TEXT NOT NULL,
  tier_category TEXT NOT NULL DEFAULT 'essentials',
  free_monthly_cap INTEGER NOT NULL DEFAULT 10000,
  used_calls INTEGER NOT NULL DEFAULT 0,
  estimated_cost_thb NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  budget_alert_thb NUMERIC(10,2) NOT NULL DEFAULT 2500.00,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (period_month, provider, sku_name)
);

ALTER TABLE public.api_usage_budget_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'api_usage_budget_logs' AND policyname = 'api_budget_admin_all'
  ) THEN
    CREATE POLICY "api_budget_admin_all"
      ON public.api_usage_budget_logs
      FOR ALL
      TO authenticated
      USING (public.fn_my_role() = 'admin'::public.user_role)
      WITH CHECK (public.fn_my_role() = 'admin'::public.user_role);
  END IF;
END $$;

INSERT INTO public.api_usage_budget_logs (
  period_month, provider, sku_name, tier_category, free_monthly_cap, used_calls, estimated_cost_thb, budget_alert_thb, notes
)
VALUES
  (to_char(NOW(), 'YYYY-MM'), 'google_maps', 'Dynamic Maps (JS / SDK)', 'essentials', 10000, 0, 0, 2000, 'กติกาใหม่ 2568-2569 ฟรี 10,000 ครั้ง/เดือน เกินคิด ~$7/1,000 ครั้ง'),
  (to_char(NOW(), 'YYYY-MM'), 'google_maps', 'Geocoding & Reverse Geocoding', 'essentials', 10000, 0, 0, 1000, 'แคชพิกัดร้านใน merchant_profiles แล้ว ลดการยิงซ้ำ >85%'),
  (to_char(NOW(), 'YYYY-MM'), 'google_maps', 'Routes Essentials', 'essentials', 10000, 0, 0, 1000, 'ใช้คำนวณเส้นทางเฉพาะตอนยืนยันออเดอร์/นำทางจริง'),
  (to_char(NOW(), 'YYYY-MM'), 'google_maps', 'Places Details / Search Pro', 'pro', 5000, 0, 0, 1500, 'หมวด Pro ฟรี 5,000 ครั้ง/เดือน ตั้ง Quota Cap บน Google Cloud')
ON CONFLICT (period_month, provider, sku_name) DO NOTHING;

-- 5) Security-Invoker 3-Way e-Payment Pass-Through Reconciliation View
CREATE OR REPLACE VIEW public.v_regulatory_epayment_reconciliation
WITH (security_invoker = true) AS
SELECT
  o.id AS order_id,
  o.order_no,
  o.placed_at,
  o.status::text AS order_status,
  o.payment_method::text AS payment_method,
  o.payment_status::text AS payment_status,
  (o.payment_method::text = 'promptpay' AND o.payment_status::text = 'paid') AS is_promptpay_inflow,
  COALESCE(o.total_amount, 0)::numeric(12,2) AS gross_customer_total,
  COALESCE(o.subtotal, 0)::numeric(12,2) AS food_subtotal,
  COALESCE(o.merchant_payout, GREATEST(0, COALESCE(o.subtotal, 0) - COALESCE(o.gp_amount, 0) - COALESCE(o.merchant_platform_fee, 0)))::numeric(12,2) AS merchant_pass_through_amount,
  COALESCE(o.rider_payout, COALESCE(o.delivery_fee, 0))::numeric(12,2) AS rider_pass_through_amount,
  COALESCE(o.gp_amount, 0)::numeric(12,2) AS platform_gp_revenue,
  COALESCE(o.platform_fee, 0)::numeric(12,2) AS customer_platform_fee,
  COALESCE(o.merchant_platform_fee, 0)::numeric(12,2) AS merchant_platform_fee,
  (COALESCE(o.gp_amount, 0) + COALESCE(o.platform_fee, 0) + COALESCE(o.merchant_platform_fee, 0))::numeric(12,2) AS platform_real_revenue
FROM public.orders o
WHERE o.status::text = 'delivered';
