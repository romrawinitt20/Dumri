-- DUMRI Investor Real-Time Dividend Portal (Option 1 — Flexible Policy + Strict Read-Only Isolation)
-- Tables: dividend_policy_settings, investor_shareholders, dividend_policy_audit_logs
-- Security: RLS via public.fn_is_admin(), REVOKE ALL FROM PUBLIC/anon, SECURITY DEFINER dashboard RPC with anti-IDOR

-- 1) Company Dividend Policy (Singleton row id = 1, Super Admin configurable)
CREATE TABLE IF NOT EXISTS public.dividend_policy_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  vat_mode TEXT NOT NULL DEFAULT 'inclusive' CHECK (vat_mode IN ('inclusive', 'exclusive')),
  vat_rate_percent NUMERIC(5, 2) NOT NULL DEFAULT 7.00 CHECK (vat_rate_percent >= 0 AND vat_rate_percent <= 30),
  working_capital_percent NUMERIC(5, 2) NOT NULL DEFAULT 50.00 CHECK (working_capital_percent >= 0 AND working_capital_percent <= 100),
  dividend_pool_percent NUMERIC(5, 2) NOT NULL DEFAULT 50.00 CHECK (dividend_pool_percent >= 0 AND dividend_pool_percent <= 100),
  enable_legal_reserve BOOLEAN NOT NULL DEFAULT TRUE,
  legal_reserve_percent NUMERIC(5, 2) NOT NULL DEFAULT 5.00 CHECK (legal_reserve_percent >= 0 AND legal_reserve_percent <= 50),
  enable_withholding_tax BOOLEAN NOT NULL DEFAULT TRUE,
  withholding_tax_percent NUMERIC(5, 2) NOT NULL DEFAULT 10.00 CHECK (withholding_tax_percent >= 0 AND withholding_tax_percent <= 50),
  founder_share_percent NUMERIC(6, 3) NOT NULL DEFAULT 60.000 CHECK (founder_share_percent >= 0 AND founder_share_percent <= 100),
  policy_note TEXT NOT NULL DEFAULT 'ยอดปันผลแบบเรียลไทม์เป็นการประมาณการจากรายรับและรายจ่ายจริงในระบบ การจ่ายจริงอิงรอบปิดบัญชีประจำปีและข้อกำหนดทางกฎหมาย',
  updated_by UUID DEFAULT auth.uid(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_dividend_pool_split CHECK (working_capital_percent + dividend_pool_percent <= 100.00)
);

INSERT INTO public.dividend_policy_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- 2) Investor Shareholders (Super Admin managed only; maps 1:1 to users.id with sub_role = 'investor')
CREATE TABLE IF NOT EXISTS public.investor_shareholders (
  user_id BIGINT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (length(btrim(display_name)) BETWEEN 2 AND 150),
  share_percent NUMERIC(6, 3) NOT NULL CHECK (share_percent > 0 AND share_percent <= 100),
  invested_capital_baht NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (invested_capital_baht >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  note TEXT CHECK (note IS NULL OR length(note) <= 1000),
  created_by UUID DEFAULT auth.uid(),
  updated_by UUID DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3) Immutable Audit Logs for Policy & Shareholder changes
CREATE TABLE IF NOT EXISTS public.dividend_policy_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('policy', 'shareholder')),
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  actor_auth_uid UUID DEFAULT auth.uid(),
  before_snapshot JSONB,
  after_snapshot JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dividend_audit_created
  ON public.dividend_policy_audit_logs (created_at DESC);

-- 4) Share Allocation Cap Triggers (Founder % + Active Investors % <= 100.000%)
CREATE OR REPLACE FUNCTION public.fn_validate_total_share_percent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_founder NUMERIC(10, 3) := 0;
  v_investors NUMERIC(10, 3) := 0;
  v_total NUMERIC(10, 3) := 0;
BEGIN
  IF TG_TABLE_NAME = 'investor_shareholders' THEN
    SELECT COALESCE(founder_share_percent, 0) INTO v_founder
    FROM public.dividend_policy_settings
    WHERE id = 1;

    SELECT COALESCE(SUM(share_percent), 0) INTO v_investors
    FROM public.investor_shareholders
    WHERE is_active = TRUE AND user_id <> COALESCE(NEW.user_id, -1);

    v_total := v_founder + v_investors + CASE WHEN NEW.is_active THEN COALESCE(NEW.share_percent, 0) ELSE 0 END;
    NEW.updated_at := now();
    NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  ELSE
    SELECT COALESCE(SUM(share_percent), 0) INTO v_investors
    FROM public.investor_shareholders
    WHERE is_active = TRUE;

    v_total := COALESCE(NEW.founder_share_percent, 0) + v_investors;
    NEW.updated_at := now();
    NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  END IF;

  IF v_total > 100.000 THEN
    RAISE EXCEPTION 'สัดส่วนหุ้นรวมทั้งหมด (%.3f%%) เกิน 100%% ไม่ได้', v_total;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_investor_share_cap ON public.investor_shareholders;
CREATE TRIGGER trg_validate_investor_share_cap
  BEFORE INSERT OR UPDATE ON public.investor_shareholders
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_validate_total_share_percent();

DROP TRIGGER IF EXISTS trg_validate_policy_founder_cap ON public.dividend_policy_settings;
CREATE TRIGGER trg_validate_policy_founder_cap
  BEFORE INSERT OR UPDATE ON public.dividend_policy_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_validate_total_share_percent();

-- 5) Audit Triggers
CREATE OR REPLACE FUNCTION public.fn_log_dividend_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_entity_type TEXT := CASE WHEN TG_TABLE_NAME = 'dividend_policy_settings' THEN 'policy' ELSE 'shareholder' END;
  v_entity_id TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_entity_id := CASE WHEN TG_TABLE_NAME = 'dividend_policy_settings' THEN NEW.id::TEXT ELSE NEW.user_id::TEXT END;
    INSERT INTO public.dividend_policy_audit_logs (entity_type, entity_id, action, actor_auth_uid, before_snapshot, after_snapshot)
    VALUES (v_entity_type, v_entity_id, 'create', auth.uid(), NULL, to_jsonb(NEW));
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    v_entity_id := CASE WHEN TG_TABLE_NAME = 'dividend_policy_settings' THEN NEW.id::TEXT ELSE NEW.user_id::TEXT END;
    INSERT INTO public.dividend_policy_audit_logs (entity_type, entity_id, action, actor_auth_uid, before_snapshot, after_snapshot)
    VALUES (v_entity_type, v_entity_id, 'update', auth.uid(), to_jsonb(OLD), to_jsonb(NEW));
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    v_entity_id := CASE WHEN TG_TABLE_NAME = 'dividend_policy_settings' THEN OLD.id::TEXT ELSE OLD.user_id::TEXT END;
    INSERT INTO public.dividend_policy_audit_logs (entity_type, entity_id, action, actor_auth_uid, before_snapshot, after_snapshot)
    VALUES (v_entity_type, v_entity_id, 'delete', auth.uid(), to_jsonb(OLD), NULL);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_dividend_policy ON public.dividend_policy_settings;
CREATE TRIGGER trg_audit_dividend_policy
  AFTER INSERT OR UPDATE OR DELETE ON public.dividend_policy_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_log_dividend_audit();

DROP TRIGGER IF EXISTS trg_audit_investor_shareholders ON public.investor_shareholders;
CREATE TRIGGER trg_audit_investor_shareholders
  AFTER INSERT OR UPDATE OR DELETE ON public.investor_shareholders
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_log_dividend_audit();

-- 6) Strict RLS & Least Privilege Grants (Super Admin Only on Tables)
ALTER TABLE public.dividend_policy_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investor_shareholders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dividend_policy_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.dividend_policy_settings, public.investor_shareholders, public.dividend_policy_audit_logs FROM PUBLIC, anon;
REVOKE ALL ON SEQUENCE public.dividend_policy_audit_logs_id_seq FROM PUBLIC, anon;

GRANT SELECT, UPDATE ON public.dividend_policy_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.investor_shareholders TO authenticated;
GRANT SELECT ON public.dividend_policy_audit_logs TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'dividend_policy_settings' AND policyname = 'Owner select dividend_policy_settings'
  ) THEN
    CREATE POLICY "Owner select dividend_policy_settings" ON public.dividend_policy_settings FOR SELECT TO authenticated USING (public.fn_is_admin());
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'dividend_policy_settings' AND policyname = 'Owner update dividend_policy_settings'
  ) THEN
    CREATE POLICY "Owner update dividend_policy_settings" ON public.dividend_policy_settings FOR UPDATE TO authenticated USING (public.fn_is_admin()) WITH CHECK (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'investor_shareholders' AND policyname = 'Owner select investor_shareholders'
  ) THEN
    CREATE POLICY "Owner select investor_shareholders" ON public.investor_shareholders FOR SELECT TO authenticated USING (public.fn_is_admin());
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'investor_shareholders' AND policyname = 'Owner insert investor_shareholders'
  ) THEN
    CREATE POLICY "Owner insert investor_shareholders" ON public.investor_shareholders FOR INSERT TO authenticated WITH CHECK (public.fn_is_admin());
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'investor_shareholders' AND policyname = 'Owner update investor_shareholders'
  ) THEN
    CREATE POLICY "Owner update investor_shareholders" ON public.investor_shareholders FOR UPDATE TO authenticated USING (public.fn_is_admin()) WITH CHECK (public.fn_is_admin());
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'investor_shareholders' AND policyname = 'Owner delete investor_shareholders'
  ) THEN
    CREATE POLICY "Owner delete investor_shareholders" ON public.investor_shareholders FOR DELETE TO authenticated USING (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'dividend_policy_audit_logs' AND policyname = 'Owner select dividend_policy_audit_logs'
  ) THEN
    CREATE POLICY "Owner select dividend_policy_audit_logs" ON public.dividend_policy_audit_logs FOR SELECT TO authenticated USING (public.fn_is_admin());
  END IF;
END $$;

-- 7) Update fn_my_admin_profile & fn_owner_list_admins_v2 to support 'investor' sub_role
CREATE OR REPLACE FUNCTION public.fn_my_admin_profile()
 RETURNS TABLE(user_id bigint, full_name text, phone text, email text, admin_level text, sub_role text, permissions jsonb, area_scope jsonb, is_active boolean, account_status user_status, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me BIGINT := public.fn_uid();
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT
    u.id,
    u.full_name::TEXT,
    u.phone::TEXT,
    COALESCE(u.email, '')::TEXT,
    ap.admin_level::TEXT,
    CASE
      WHEN ap.admin_level = 'owner' THEN 'super_admin'
      WHEN ap.sub_role IN ('verifier', 'support', 'super_admin', 'investor') THEN ap.sub_role
      WHEN COALESCE((ap.permissions->>'users.verify')::BOOLEAN, false) THEN 'verifier'
      ELSE 'support'
    END::TEXT,
    ap.permissions,
    ap.area_scope,
    ap.is_active,
    u.status,
    u.created_at,
    COALESCE(ap.updated_at, u.updated_at)
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id = ap.user_id
  WHERE u.id = v_me AND u.role = 'admin'::public.user_role
  LIMIT 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_list_admins_v2()
 RETURNS TABLE(user_id bigint, full_name text, phone text, email text, admin_level text, sub_role text, permissions jsonb, area_scope jsonb, is_active boolean, account_status user_status, created_by_id bigint, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN QUERY
  SELECT
    u.id,
    u.full_name::TEXT,
    u.phone::TEXT,
    COALESCE(u.email, '')::TEXT,
    ap.admin_level::TEXT,
    CASE
      WHEN ap.admin_level = 'owner' THEN 'super_admin'
      WHEN ap.sub_role IN ('verifier', 'support', 'super_admin', 'investor') THEN ap.sub_role
      WHEN COALESCE((ap.permissions->>'users.verify')::BOOLEAN, false) THEN 'verifier'
      ELSE 'support'
    END::TEXT,
    ap.permissions,
    ap.area_scope,
    ap.is_active,
    u.status,
    ap.created_by_id,
    u.created_at,
    COALESCE(ap.updated_at, u.updated_at)
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id = ap.user_id
  ORDER BY CASE WHEN ap.admin_level = 'owner' THEN 0 ELSE 1 END, u.id;
END;
$function$;

-- 8) Real-Time Isolated Investor Dashboard RPC (Read-Only, Zero PII, Strict Anti-IDOR)
CREATE OR REPLACE FUNCTION public.fn_get_investor_realtime_dashboard(
  p_period TEXT DEFAULT 'monthly',
  p_year INT DEFAULT NULL,
  p_month INT DEFAULT NULL,
  p_target_user_id BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_me BIGINT := public.fn_uid();
  v_user_role TEXT;
  v_user_status TEXT;
  v_user_name TEXT;
  v_sub_role TEXT;
  v_admin_level TEXT;
  v_admin_active BOOLEAN;
  v_is_owner BOOLEAN := public.fn_is_admin();

  v_target_user_id BIGINT;
  v_is_founder_preview BOOLEAN := FALSE;
  v_share_display_name TEXT := '';
  v_share_percent NUMERIC(10, 3) := 0;
  v_invested_capital NUMERIC(14, 2) := 0;

  v_policy public.dividend_policy_settings%ROWTYPE;

  v_now_bkk DATE := (now() AT TIME ZONE 'Asia/Bangkok')::date;
  v_period TEXT := lower(COALESCE(NULLIF(btrim(p_period), ''), 'monthly'));
  v_year INT;
  v_month INT;
  v_start_date DATE;
  v_end_date DATE;

  v_orders_count BIGINT := 0;
  v_gp_rev NUMERIC(14, 2) := 0;
  v_cust_fee NUMERIC(14, 2) := 0;
  v_merch_fee NUMERIC(14, 2) := 0;
  v_gross_rev NUMERIC(14, 2) := 0;
  v_op_exp NUMERIC(14, 2) := 0;

  v_rev_ex_vat NUMERIC(14, 2) := 0;
  v_vat_amt NUMERIC(14, 2) := 0;
  v_net_before_res NUMERIC(14, 2) := 0;
  v_legal_reserve NUMERIC(14, 2) := 0;
  v_distributable NUMERIC(14, 2) := 0;
  v_working_cap NUMERIC(14, 2) := 0;
  v_div_pool NUMERIC(14, 2) := 0;
  v_inv_gross NUMERIC(14, 2) := 0;
  v_inv_wht NUMERIC(14, 2) := 0;
  v_inv_net NUMERIC(14, 2) := 0;

  v_cat_json JSONB := '[]'::jsonb;
  v_daily_json JSONB := '[]'::jsonb;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: login required';
  END IF;

  SELECT u.role::TEXT, u.status::TEXT, u.full_name, ap.sub_role, ap.admin_level, ap.is_active
  INTO v_user_role, v_user_status, v_user_name, v_sub_role, v_admin_level, v_admin_active
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.id = v_me
  LIMIT 1;

  IF v_user_role IS DISTINCT FROM 'admin' OR v_user_status IS DISTINCT FROM 'active' OR COALESCE(v_admin_active, FALSE) = FALSE THEN
    RAISE EXCEPTION 'Forbidden: active admin or investor account required';
  END IF;

  SELECT * INTO v_policy FROM public.dividend_policy_settings WHERE id = 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dividend policy settings not initialized';
  END IF;

  -- Strictly ignore p_target_user_id for non-owners (Anti-IDOR)
  IF v_is_owner THEN
    IF p_target_user_id IS NULL THEN
      v_target_user_id := v_me;
      v_is_founder_preview := TRUE;
      v_share_display_name := COALESCE(v_user_name, 'ผู้ก่อตั้ง (Super Admin)');
      v_share_percent := v_policy.founder_share_percent;
      v_invested_capital := 0;
    ELSE
      v_target_user_id := p_target_user_id;
      SELECT ih.display_name, ih.share_percent, ih.invested_capital_baht
      INTO v_share_display_name, v_share_percent, v_invested_capital
      FROM public.investor_shareholders ih
      WHERE ih.user_id = v_target_user_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'ไม่พบข้อมูลผู้ลงทุนที่เลือก';
      END IF;
    END IF;
  ELSIF v_sub_role = 'investor' THEN
    v_target_user_id := v_me;
    SELECT ih.display_name, ih.share_percent, ih.invested_capital_baht
    INTO v_share_display_name, v_share_percent, v_invested_capital
    FROM public.investor_shareholders ih
    WHERE ih.user_id = v_me AND ih.is_active = TRUE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'บัญชีผู้ลงทุนนี้ถูกระงับหรือยังไม่ได้กำหนดสัดส่วนหุ้น';
    END IF;
  ELSE
    RAISE EXCEPTION 'Forbidden: investor or owner access required';
  END IF;

  IF v_period NOT IN ('daily', 'monthly', 'yearly') THEN
    v_period := 'monthly';
  END IF;
  v_year := COALESCE(p_year, EXTRACT(YEAR FROM v_now_bkk)::INT);
  v_month := LEAST(12, GREATEST(1, COALESCE(p_month, EXTRACT(MONTH FROM v_now_bkk)::INT)));

  IF v_period = 'daily' THEN
    v_start_date := v_now_bkk;
    v_end_date := v_now_bkk;
  ELSIF v_period = 'monthly' THEN
    v_start_date := make_date(v_year, v_month, 1);
    v_end_date := (make_date(v_year, v_month, 1) + INTERVAL '1 month - 1 day')::date;
  ELSE
    v_start_date := make_date(v_year, 1, 1);
    v_end_date := make_date(v_year, 12, 31);
  END IF;

  -- Aggregate delivered food/mart/parcel + completed laundry platform revenues
  WITH rev_rows AS (
    SELECT
      (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date AS biz_date,
      1::BIGINT AS order_cnt,
      COALESCE(o.gp_amount, 0)::NUMERIC(14, 2) AS gp_amt,
      COALESCE(o.platform_fee, 0)::NUMERIC(14, 2) AS cust_fee,
      COALESCE(o.merchant_platform_fee, 0)::NUMERIC(14, 2) AS merch_fee
    FROM public.orders o
    WHERE o.status = 'delivered'::public.order_status
      AND (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
    UNION ALL
    SELECT
      (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date AS biz_date,
      1::BIGINT AS order_cnt,
      0::NUMERIC(14, 2) AS gp_amt,
      COALESCE(lo.customer_platform_fee, 0)::NUMERIC(14, 2) AS cust_fee,
      COALESCE(lo.merchant_platform_fee, 0)::NUMERIC(14, 2) AS merch_fee
    FROM public.laundry_orders lo
    WHERE lo.status = 'completed'
      AND (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
  )
  SELECT
    COALESCE(SUM(order_cnt), 0),
    ROUND(COALESCE(SUM(gp_amt), 0), 2),
    ROUND(COALESCE(SUM(cust_fee), 0), 2),
    ROUND(COALESCE(SUM(merch_fee), 0), 2)
  INTO v_orders_count, v_gp_rev, v_cust_fee, v_merch_fee
  FROM rev_rows;

  v_gross_rev := ROUND(v_gp_rev + v_cust_fee + v_merch_fee, 2);

  -- Aggregate operating expenses grouped strictly by category (zero vendor/staff PII)
  SELECT
    ROUND(COALESCE(SUM(e.amount), 0), 2),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'category', c.category,
            'total_amount', c.total_amount,
            'items_count', c.items_count
          )
          ORDER BY c.total_amount DESC
        )
        FROM (
          SELECT
            se.category,
            ROUND(SUM(se.amount), 2) AS total_amount,
            COUNT(*)::INT AS items_count
          FROM public.system_operating_expenses se
          WHERE se.status IN ('paid', 'pending')
            AND se.expense_date BETWEEN v_start_date AND v_end_date
          GROUP BY se.category
        ) c
      ),
      '[]'::jsonb
    )
  INTO v_op_exp, v_cat_json
  FROM public.system_operating_expenses e
  WHERE e.status IN ('paid', 'pending')
    AND e.expense_date BETWEEN v_start_date AND v_end_date;

  -- Waterfall math (matches Pure TS calculateDividendWaterfall)
  IF v_policy.vat_mode = 'inclusive' THEN
    v_rev_ex_vat := ROUND(v_gross_rev / (1.0 + (v_policy.vat_rate_percent / 100.0)), 2);
    v_vat_amt := ROUND(v_gross_rev - v_rev_ex_vat, 2);
  ELSE
    v_vat_amt := ROUND(v_gross_rev * (v_policy.vat_rate_percent / 100.0), 2);
    v_rev_ex_vat := ROUND(v_gross_rev - v_vat_amt, 2);
  END IF;

  v_net_before_res := ROUND(v_rev_ex_vat - v_op_exp, 2);

  IF v_net_before_res > 0 THEN
    IF v_policy.enable_legal_reserve THEN
      v_legal_reserve := ROUND(v_net_before_res * (v_policy.legal_reserve_percent / 100.0), 2);
    END IF;
    v_distributable := ROUND(GREATEST(0, v_net_before_res - v_legal_reserve), 2);
    v_working_cap := ROUND(v_distributable * (v_policy.working_capital_percent / 100.0), 2);
    v_div_pool := ROUND(v_distributable * (v_policy.dividend_pool_percent / 100.0), 2);
    v_inv_gross := ROUND(v_div_pool * (v_share_percent / 100.0), 2);
    IF v_policy.enable_withholding_tax THEN
      v_inv_wht := ROUND(v_inv_gross * (v_policy.withholding_tax_percent / 100.0), 2);
    END IF;
    v_inv_net := ROUND(GREATEST(0, v_inv_gross - v_inv_wht), 2);
  END IF;

  -- Build daily series inside the period window (newest date first)
  WITH day_rev AS (
    SELECT
      d.biz_date,
      SUM(d.order_cnt)::BIGINT AS orders_count,
      ROUND(SUM(d.gross_amt), 2) AS gross_rev
    FROM (
      SELECT
        (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date AS biz_date,
        1::BIGINT AS order_cnt,
        (COALESCE(o.gp_amount, 0) + COALESCE(o.platform_fee, 0) + COALESCE(o.merchant_platform_fee, 0))::NUMERIC AS gross_amt
      FROM public.orders o
      WHERE o.status = 'delivered'::public.order_status
        AND (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
      UNION ALL
      SELECT
        (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date AS biz_date,
        1::BIGINT AS order_cnt,
        (COALESCE(lo.customer_platform_fee, 0) + COALESCE(lo.merchant_platform_fee, 0))::NUMERIC AS gross_amt
      FROM public.laundry_orders lo
      WHERE lo.status = 'completed'
        AND (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
    ) d
    GROUP BY d.biz_date
  ),
  day_exp AS (
    SELECT
      se.expense_date AS biz_date,
      ROUND(COALESCE(SUM(se.amount), 0), 2) AS op_exp
    FROM public.system_operating_expenses se
    WHERE se.status IN ('paid', 'pending')
      AND se.expense_date BETWEEN v_start_date AND v_end_date
    GROUP BY se.expense_date
  ),
  combined_days AS (
    SELECT
      COALESCE(r.biz_date, e.biz_date) AS biz_date,
      COALESCE(r.orders_count, 0) AS orders_count,
      COALESCE(r.gross_rev, 0) AS gross_rev,
      COALESCE(e.op_exp, 0) AS op_exp
    FROM day_rev r
    FULL OUTER JOIN day_exp e ON r.biz_date = e.biz_date
  ),
  calc_days AS (
    SELECT
      c.biz_date,
      c.orders_count,
      c.gross_rev,
      c.op_exp,
      CASE
        WHEN v_policy.vat_mode = 'inclusive' THEN ROUND(c.gross_rev / (1.0 + (v_policy.vat_rate_percent / 100.0)), 2)
        ELSE ROUND(c.gross_rev - ROUND(c.gross_rev * (v_policy.vat_rate_percent / 100.0), 2), 2)
      END AS rev_ex_vat
    FROM combined_days c
  ),
  waterfall_days AS (
    SELECT
      cd.biz_date,
      cd.orders_count,
      cd.gross_rev,
      cd.rev_ex_vat,
      cd.op_exp,
      ROUND(cd.rev_ex_vat - cd.op_exp, 2) AS net_before_res,
      CASE
        WHEN (cd.rev_ex_vat - cd.op_exp) > 0 AND v_policy.enable_legal_reserve
          THEN ROUND(ROUND(cd.rev_ex_vat - cd.op_exp, 2) * (v_policy.legal_reserve_percent / 100.0), 2)
        ELSE 0::NUMERIC
      END AS legal_res
    FROM calc_days cd
  ),
  final_days AS (
    SELECT
      w.biz_date,
      w.orders_count,
      w.gross_rev,
      w.rev_ex_vat,
      w.op_exp,
      w.net_before_res,
      CASE
        WHEN w.net_before_res > 0 THEN
          ROUND(
            ROUND(GREATEST(0, w.net_before_res - w.legal_res) * (v_policy.dividend_pool_percent / 100.0), 2)
            * (v_share_percent / 100.0),
            2
          )
        ELSE 0::NUMERIC
      END AS inv_gross
    FROM waterfall_days w
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'date', to_char(f.biz_date, 'YYYY-MM-DD'),
        'orders_count', f.orders_count,
        'gross_revenue', f.gross_rev,
        'revenue_ex_vat', f.rev_ex_vat,
        'operating_expenses', f.op_exp,
        'net_profit_before_reserve', f.net_before_res,
        'investor_net_dividend', CASE
          WHEN f.inv_gross > 0 AND v_policy.enable_withholding_tax
            THEN ROUND(f.inv_gross - ROUND(f.inv_gross * (v_policy.withholding_tax_percent / 100.0), 2), 2)
          ELSE f.inv_gross
        END
      )
      ORDER BY f.biz_date DESC
    ),
    '[]'::jsonb
  )
  INTO v_daily_json
  FROM final_days f;

  RETURN jsonb_build_object(
    'policy', jsonb_build_object(
      'vat_mode', v_policy.vat_mode,
      'vat_rate_percent', v_policy.vat_rate_percent,
      'working_capital_percent', v_policy.working_capital_percent,
      'dividend_pool_percent', v_policy.dividend_pool_percent,
      'enable_legal_reserve', v_policy.enable_legal_reserve,
      'legal_reserve_percent', v_policy.legal_reserve_percent,
      'enable_withholding_tax', v_policy.enable_withholding_tax,
      'withholding_tax_percent', v_policy.withholding_tax_percent,
      'founder_share_percent', v_policy.founder_share_percent,
      'policy_note', v_policy.policy_note
    ),
    'shareholder', jsonb_build_object(
      'user_id', v_target_user_id,
      'display_name', v_share_display_name,
      'share_percent', v_share_percent,
      'invested_capital_baht', v_invested_capital,
      'is_founder_preview', v_is_founder_preview
    ),
    'period', jsonb_build_object(
      'mode', v_period,
      'year', v_year,
      'month', v_month,
      'start_date', to_char(v_start_date, 'YYYY-MM-DD'),
      'end_date', to_char(v_end_date, 'YYYY-MM-DD')
    ),
    'summary', jsonb_build_object(
      'orders_count', v_orders_count,
      'gp_revenue', v_gp_rev,
      'customer_platform_fee', v_cust_fee,
      'merchant_platform_fee', v_merch_fee,
      'gross_revenue', v_gross_rev,
      'vat_amount', v_vat_amt,
      'revenue_ex_vat', v_rev_ex_vat,
      'operating_expenses', v_op_exp,
      'net_profit_before_reserve', v_net_before_res,
      'legal_reserve_amount', v_legal_reserve,
      'distributable_profit', v_distributable,
      'working_capital_amount', v_working_cap,
      'dividend_pool_amount', v_div_pool,
      'investor_gross_dividend', v_inv_gross,
      'investor_wht_amount', v_inv_wht,
      'investor_net_dividend', v_inv_net
    ),
    'expense_by_category', v_cat_json,
    'daily_series', v_daily_json,
    'generated_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_get_investor_realtime_dashboard(TEXT, INT, INT, BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_investor_realtime_dashboard(TEXT, INT, INT, BIGINT) TO authenticated;
