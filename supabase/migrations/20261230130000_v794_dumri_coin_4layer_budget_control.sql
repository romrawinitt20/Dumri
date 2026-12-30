-- =============================================================================
-- DUMRI v7.94: 4-Layer DUMRI Coin Budget Control (Option 1 — Break-Even Safe Year 1)
--   Layer 1 (Self-Funded Earning)   : GP-bearing partner-store/food orders ONLY
--                                     (subtotal >= 200 THB, excludes delivery fee & GP-0% Ride/Parcel/Laundry)
--   Layer 2 (Redemption Value Cap)  : 5.00 THB / coin (7.7% of 65 THB min Tier-1 profit across 10 x 200 THB orders)
--   Layer 3 (Cash-Flow Guardrails)  : max_coins_per_order = 2 (-10 THB max), min_order_amount_for_redeem = 100 THB
--   Layer 4 (Monthly Budget Cap)    : monthly_budget_cap_thb = 3,000 THB/month (0 = unlimited) + 80% Super Admin alert
-- =============================================================================

-- 1) Default policy in app_settings (editable exclusively via fn_admin_update_coin_budget_policy)
INSERT INTO public.app_settings (key, value, description, updated_at)
VALUES (
  'dumri_coin_budget_policy_v1',
  jsonb_build_object(
    'max_redemption_baht_per_coin', 5.00,
    'max_coins_per_order', 2,
    'min_order_amount_for_earn', 200,
    'min_order_amount_for_redeem', 100,
    'monthly_budget_cap_thb', 3000,
    'monthly_budget_alert_pct', 80,
    'earn_gp_orders_only', true
  )::text,
  'นโยบายคุมงบเหรียญ DUMRI 4 ชั้น (v7.94 ทางเลือกที่ 1: 5฿/เหรียญ, สูงสุด 2 เหรียญ/บิล, ขั้นต่ำแลก 100฿, งบ 3,000฿/เดือน, นับเฉพาะบิลร้านค้าที่มี GP >= 200฿)',
  now()
)
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value,
    description = EXCLUDED.description,
    updated_at = now();

-- 2) Authoritative immutable policy_baseline row for TFRS liability register (5.00 THB / coin)
INSERT INTO public.dumri_coin_policy_and_ledger (
  entry_type,
  coins_delta,
  max_system_coins,
  max_redemption_baht_per_coin,
  liability_delta_thb,
  legal_classification,
  note
)
VALUES (
  'policy_baseline',
  0,
  1000000,
  5.00,
  0.00,
  'closed_loop_loyalty_points_non_cashable',
  'v7.94 ทางเลือกที่ 1 (คุมงบจุดคุ้มทุนปีที่ 1): 5.00 บาท/เหรียญ • สูงสุด 2 เหรียญ/ออเดอร์ • ขั้นต่ำตอนแลก 100 บาท • งบรายเดือน 3,000 บาท • นับเฉพาะออเดอร์ร้านค้ามี GP (subtotal >= 200 บาท)'
);

-- 3) Update fallback cap default from 10.00 -> 5.00 THB/coin
CREATE OR REPLACE FUNCTION public.fn_coin_cap_per_coin()
RETURNS numeric
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT COALESCE((
    SELECT l.max_redemption_baht_per_coin
    FROM public.dumri_coin_policy_and_ledger l
    WHERE l.entry_type = 'policy_baseline'
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT 1
  ), 5.00);
$function$;

REVOKE ALL ON FUNCTION public.fn_coin_cap_per_coin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_coin_cap_per_coin() TO authenticated, service_role;

-- 4) Centralized coin budget policy + live monthly budget usage (Bangkok timezone)
CREATE OR REPLACE FUNCTION public.fn_coin_budget_policy()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_raw text;
  v_json jsonb := '{}'::jsonb;
  v_cap numeric(10,2);
  v_max_coins integer;
  v_min_earn numeric(12,2);
  v_min_redeem numeric(12,2);
  v_monthly_cap numeric(12,2);
  v_alert_pct integer;
  v_gp_only boolean;
  v_bkk_now timestamp := (now() AT TIME ZONE 'Asia/Bangkok');
  v_month_start timestamptz := (date_trunc('month', (now() AT TIME ZONE 'Asia/Bangkok')) AT TIME ZONE 'Asia/Bangkok');
  v_month_key text := to_char(v_bkk_now, 'YYYY-MM');
  v_month_redeemed numeric(12,2) := 0;
  v_month_restored numeric(12,2) := 0;
  v_month_used numeric(12,2) := 0;
  v_month_remaining numeric(12,2) := NULL;
BEGIN
  SELECT s.value INTO v_raw
  FROM public.app_settings s
  WHERE s.key = 'dumri_coin_budget_policy_v1'
  LIMIT 1;

  IF v_raw IS NOT NULL AND btrim(v_raw) <> '' THEN
    BEGIN
      v_json := v_raw::jsonb;
    EXCEPTION WHEN OTHERS THEN
      v_json := '{}'::jsonb;
    END;
  END IF;

  v_cap := LEAST(50.00, GREATEST(1.00, COALESCE(public.fn_coin_cap_per_coin(), 5.00)));
  v_max_coins := LEAST(5, GREATEST(1, COALESCE((v_json->>'max_coins_per_order')::integer, 2)));
  v_min_earn := LEAST(5000.00, GREATEST(50.00, COALESCE((v_json->>'min_order_amount_for_earn')::numeric, 200.00)));
  v_min_redeem := LEAST(5000.00, GREATEST(0.00, COALESCE((v_json->>'min_order_amount_for_redeem')::numeric, 100.00)));
  v_monthly_cap := LEAST(10000000.00, GREATEST(0.00, COALESCE((v_json->>'monthly_budget_cap_thb')::numeric, 3000.00)));
  v_alert_pct := LEAST(99, GREATEST(50, COALESCE((v_json->>'monthly_budget_alert_pct')::integer, 80)));
  v_gp_only := COALESCE((v_json->>'earn_gp_orders_only')::boolean, true);

  SELECT
    COALESCE(SUM(ABS(l.liability_delta_thb)) FILTER (WHERE l.entry_type = 'redeem'), 0)::numeric(12,2),
    COALESCE(SUM(ABS(l.liability_delta_thb)) FILTER (WHERE l.entry_type = 'adjust' AND l.coins_delta > 0), 0)::numeric(12,2)
  INTO v_month_redeemed, v_month_restored
  FROM public.dumri_coin_policy_and_ledger l
  WHERE l.created_at >= v_month_start
    AND l.entry_type IN ('redeem', 'adjust');

  v_month_used := GREATEST(0.00, ROUND(v_month_redeemed - v_month_restored, 2));
  IF v_monthly_cap > 0 THEN
    v_month_remaining := GREATEST(0.00, ROUND(v_monthly_cap - v_month_used, 2));
  END IF;

  RETURN jsonb_build_object(
    'max_redemption_baht_per_coin', v_cap,
    'max_coins_per_order', v_max_coins,
    'min_order_amount_for_earn', v_min_earn,
    'min_order_amount_for_redeem', v_min_redeem,
    'monthly_budget_cap_thb', v_monthly_cap,
    'monthly_budget_alert_pct', v_alert_pct,
    'earn_gp_orders_only', v_gp_only,
    'month_key', v_month_key,
    'monthly_budget_used_thb', v_month_used,
    'monthly_budget_remaining_thb', v_month_remaining,
    'max_system_coins', 1000000
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_coin_budget_policy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_coin_budget_policy() TO authenticated, service_role;

-- 5) Layer 1: Self-funded earning — count ONLY GP-bearing partner-store/food orders with subtotal >= min_earn (default 200 THB)
--    Excludes delivery fees (100% rider payout) and GP-0% services (Ride / Parcel / Laundry)
CREATE OR REPLACE FUNCTION public.fn_coin_eligible_orders(p_user_id bigint)
RETURNS integer
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_policy jsonb := public.fn_coin_budget_policy();
  v_min_earn numeric := COALESCE((v_policy->>'min_order_amount_for_earn')::numeric, 200.00);
  v_gp_only boolean := COALESCE((v_policy->>'earn_gp_orders_only')::boolean, true);
  v_count integer := 0;
BEGIN
  SELECT COUNT(*)::int INTO v_count
  FROM (
    SELECT
      COALESCE(NULLIF(btrim(o.bundle_group_id), ''), 'single:' || o.id::text) AS logical_order_key,
      SUM(GREATEST(0, COALESCE(o.subtotal, 0))) AS combined_goods_subtotal
    FROM public.orders o
    LEFT JOIN public.users cu ON cu.id = o.customer_id
    LEFT JOIN public.users mu ON mu.id = o.merchant_id
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = o.merchant_id
    LEFT JOIN public.users ru ON ru.id = o.rider_id
    WHERE o.customer_id = p_user_id
      AND o.status = 'delivered'::public.order_status
      AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
      AND (
        NOT v_gp_only
        OR (
          COALESCE(o.service_type, 'food') = 'food'
          AND o.merchant_id IS NOT NULL
          AND COALESCE(o.gp_excluded, false) = false
          AND COALESCE(o.order_no, '') NOT LIKE 'LD-%'
        )
      )
      AND NOT (
        (
          regexp_replace(coalesce(cu.phone, ''), '[^0-9]', '', 'g') ~ '^[0-9]{9,15}$'
          AND (
            regexp_replace(coalesce(cu.phone, ''), '[^0-9]', '', 'g') = regexp_replace(coalesce(mu.phone, ''), '[^0-9]', '', 'g')
            OR regexp_replace(coalesce(cu.phone, ''), '[^0-9]', '', 'g') = regexp_replace(coalesce(mp.phone, ''), '[^0-9]', '', 'g')
            OR regexp_replace(coalesce(cu.phone, ''), '[^0-9]', '', 'g') = regexp_replace(coalesce(ru.phone, ''), '[^0-9]', '', 'g')
          )
        )
        OR o.customer_id = o.merchant_id
        OR (o.rider_id IS NOT NULL AND o.customer_id = o.rider_id)
      )
    GROUP BY COALESCE(NULLIF(btrim(o.bundle_group_id), ''), 'single:' || o.id::text)
  ) grouped_orders
  WHERE grouped_orders.combined_goods_subtotal >= v_min_earn;

  RETURN COALESCE(v_count, 0);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_coin_eligible_orders(bigint) FROM PUBLIC, anon, authenticated;

-- 6) Upgrade fn_customer_coin_summary to include full 4-layer budget policy & live monthly usage
CREATE OR REPLACE FUNCTION public.fn_customer_coin_summary(p_customer_id bigint DEFAULT NULL::bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_id bigint := public.fn_my_user_id();
  v_target_id bigint := COALESCE(p_customer_id, v_caller_id);
  v_is_admin boolean := public.fn_is_admin();
  v_eligible int := 0;
  v_issued int := 0;
  v_redeemed int := 0;
  v_balance int := 0;
  v_system int := 0;
  v_policy jsonb := public.fn_coin_budget_policy();
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required' USING ERRCODE = '42501';
  END IF;
  IF NOT v_is_admin AND v_target_id <> v_caller_id THEN
    RAISE EXCEPTION 'Forbidden: cannot inspect another customer coin balance' USING ERRCODE = '42501';
  END IF;

  v_eligible := public.fn_coin_eligible_orders(v_target_id);
  SELECT
    COALESCE(SUM(coins_delta) FILTER (WHERE entry_type = 'issue'), 0)::int,
    COALESCE(SUM(ABS(coins_delta)) FILTER (WHERE entry_type = 'redeem'), 0)::int,
    COALESCE(SUM(coins_delta) FILTER (WHERE entry_type IN ('issue', 'redeem', 'adjust')), 0)::int
  INTO v_issued, v_redeemed, v_balance
  FROM public.dumri_coin_policy_and_ledger
  WHERE user_id = v_target_id;

  SELECT COALESCE(SUM(coins_delta), 0)::int
  INTO v_system
  FROM public.dumri_coin_policy_and_ledger
  WHERE entry_type = 'issue';

  RETURN jsonb_build_object(
    'customer_id', v_target_id,
    'total_eligible_orders', v_eligible,
    'excluded_self_dealing_orders', 0,
    'coins', GREATEST(v_balance, 0),
    'issued_coins', v_issued,
    'redeemed_coins', v_redeemed,
    'current_cycle_orders', (v_eligible % 10),
    'orders_needed_for_next_coin', 10 - (v_eligible % 10),
    'max_redemption_baht_per_coin', (v_policy->>'max_redemption_baht_per_coin')::numeric,
    'max_coins_per_order', (v_policy->>'max_coins_per_order')::integer,
    'min_order_amount_for_earn', (v_policy->>'min_order_amount_for_earn')::numeric,
    'min_order_amount_for_redeem', (v_policy->>'min_order_amount_for_redeem')::numeric,
    'monthly_budget_cap_thb', (v_policy->>'monthly_budget_cap_thb')::numeric,
    'monthly_budget_used_thb', (v_policy->>'monthly_budget_used_thb')::numeric,
    'monthly_budget_remaining_thb', CASE
      WHEN v_policy->'monthly_budget_remaining_thb' = 'null'::jsonb THEN NULL
      ELSE (v_policy->>'monthly_budget_remaining_thb')::numeric
    END,
    'monthly_budget_alert_pct', (v_policy->>'monthly_budget_alert_pct')::integer,
    'earn_gp_orders_only', COALESCE((v_policy->>'earn_gp_orders_only')::boolean, true),
    'system_issued_coins', v_system,
    'max_system_coins', 1000000
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_customer_coin_summary(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_customer_coin_summary(bigint) TO authenticated;

-- 7) Upgrade fn_customer_redeem_coins_on_order with Layers 2, 3 & 4 guards
CREATE OR REPLACE FUNCTION public.fn_customer_redeem_coins_on_order(
  p_order_id bigint,
  p_coins integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_o public.orders%ROWTYPE;
  v_sib record;
  v_policy jsonb := public.fn_coin_budget_policy();
  v_cap numeric := COALESCE((v_policy->>'max_redemption_baht_per_coin')::numeric, 5.00);
  v_max_coins integer := COALESCE((v_policy->>'max_coins_per_order')::integer, 2);
  v_min_redeem numeric := COALESCE((v_policy->>'min_order_amount_for_redeem')::numeric, 100.00);
  v_monthly_cap numeric := COALESCE((v_policy->>'monthly_budget_cap_thb')::numeric, 3000.00);
  v_alert_pct integer := COALESCE((v_policy->>'monthly_budget_alert_pct')::integer, 80);
  v_month_key text := COALESCE(v_policy->>'month_key', to_char((now() AT TIME ZONE 'Asia/Bangkok'), 'YYYY-MM'));
  v_month_start timestamptz := (date_trunc('month', (now() AT TIME ZONE 'Asia/Bangkok')) AT TIME ZONE 'Asia/Bangkok');
  v_month_redeemed numeric(12,2) := 0;
  v_month_restored numeric(12,2) := 0;
  v_month_used numeric(12,2) := 0;
  v_balance int;
  v_discount numeric(12,2);
  v_remaining_discount numeric(12,2);
  v_apply_here numeric(12,2);
  v_bundle_total numeric(12,2) := 0;
  v_surv_cnt int := 0;
  v_lead_id bigint := NULL;
  v_new_total numeric(12,2);
  v_after_used numeric(12,2);
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบด้วยบัญชีลูกค้า' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_coins IS NULL OR p_coins < 1 OR p_coins > v_max_coins THEN
    RAISE EXCEPTION 'ใช้เหรียญดำริได้ครั้งละ 1-% เหรียญต่อออเดอร์', v_max_coins USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('dumri_coin_user:' || v_me::text));
  PERFORM pg_advisory_xact_lock(hashtext('dumri_coin_monthly_budget:' || v_month_key));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND customer_id = v_me FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้' USING ERRCODE = '42501';
  END IF;
  IF v_o.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ใช้เหรียญดำริได้เฉพาะออเดอร์ที่ชำระผ่านพร้อมเพย์ QR' USING ERRCODE = '22023';
  END IF;

  v_balance := public.fn_coin_balance(v_me);
  IF v_balance < p_coins THEN
    RAISE EXCEPTION 'เหรียญดำริไม่พอ (มี % เหรียญ)', v_balance USING ERRCODE = '22023';
  END IF;

  -- Recalculate live monthly budget usage inside the monthly advisory lock (prevents race over budget cap)
  SELECT
    COALESCE(SUM(ABS(l.liability_delta_thb)) FILTER (WHERE l.entry_type = 'redeem'), 0)::numeric(12,2),
    COALESCE(SUM(ABS(l.liability_delta_thb)) FILTER (WHERE l.entry_type = 'adjust' AND l.coins_delta > 0), 0)::numeric(12,2)
  INTO v_month_redeemed, v_month_restored
  FROM public.dumri_coin_policy_and_ledger l
  WHERE l.created_at >= v_month_start
    AND l.entry_type IN ('redeem', 'adjust');
  v_month_used := GREATEST(0.00, ROUND(v_month_redeemed - v_month_restored, 2));

  IF v_o.bundle_group_id IS NOT NULL THEN
    -- Lock all sub-orders in the bundle to prevent double redemption across sibling order IDs
    FOR v_sib IN
      SELECT bo.*
      FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.customer_id = v_me
      ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
      FOR UPDATE
    LOOP
      IF COALESCE(v_sib.coin_redeemed, 0) > 0 OR COALESCE(v_sib.coin_discount_amount, 0) > 0 THEN
        RAISE EXCEPTION 'ชุดคำสั่งซื้อนี้ใช้เหรียญดำริไปแล้ว' USING ERRCODE = '22023';
      END IF;
      IF v_sib.payment_status <> 'unpaid'::public.payment_status THEN
        RAISE EXCEPTION 'ใช้เหรียญได้เฉพาะก่อนชำระเงินเท่านั้น' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.payments p
        WHERE p.order_id = v_sib.id AND p.status IN ('pending', 'verified', 'paid')
      ) THEN
        RAISE EXCEPTION 'มีการแนบสลิปแล้ว ไม่สามารถใช้เหรียญเพิ่มได้' USING ERRCODE = '22023';
      END IF;

      IF v_sib.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status) THEN
        IF v_sib.status NOT IN ('pending_payment'::public.order_status, 'placed'::public.order_status) THEN
          RAISE EXCEPTION 'ใช้เหรียญได้เฉพาะก่อนร้านรับออเดอร์และก่อนชำระเงินเท่านั้น' USING ERRCODE = '22023';
        END IF;
        v_surv_cnt := v_surv_cnt + 1;
        v_bundle_total := ROUND(v_bundle_total + COALESCE(v_sib.total_amount, 0), 2);
        IF v_lead_id IS NULL THEN
          v_lead_id := v_sib.id;
        END IF;
      END IF;
    END LOOP;

    IF v_surv_cnt = 0 OR v_lead_id IS NULL THEN
      RAISE EXCEPTION 'ไม่พบออเดอร์ที่ยังเปิดอยู่ในชุดคำสั่งซื้อนี้' USING ERRCODE = '22023';
    END IF;
    IF v_min_redeem > 0 AND v_bundle_total < v_min_redeem THEN
      RAISE EXCEPTION 'ใช้เหรียญดำริได้เมื่อยอดคำสั่งซื้อตั้งแต่ % บาทขึ้นไป', ROUND(v_min_redeem)::text USING ERRCODE = '22023';
    END IF;

    v_discount := LEAST(ROUND(p_coins * v_cap, 2), GREATEST(0, ROUND(v_bundle_total - v_surv_cnt, 2)));
    IF v_discount <= 0 THEN
      RAISE EXCEPTION 'ยอดออเดอร์ต่ำเกินกว่าจะใช้เหรียญได้' USING ERRCODE = '22023';
    END IF;
    IF v_monthly_cap > 0 AND (v_month_used + v_discount) > v_monthly_cap THEN
      RAISE EXCEPTION 'งบส่วนลดเหรียญดำริประจำเดือนนี้เต็มแล้ว เหรียญของคุณยังอยู่ครบ สามารถนำมาใช้ในเดือนถัดไปได้ครับ' USING ERRCODE = '22023';
    END IF;

    v_remaining_discount := v_discount;
    FOR v_sib IN
      SELECT bo.*
      FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.customer_id = v_me
        AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
    LOOP
      v_apply_here := LEAST(v_remaining_discount, GREATEST(0, ROUND(COALESCE(v_sib.total_amount, 0) - 1, 2)));
      v_remaining_discount := ROUND(v_remaining_discount - v_apply_here, 2);

      UPDATE public.orders
      SET total_amount = ROUND(COALESCE(v_sib.total_amount, 0) - v_apply_here, 2),
          coin_redeemed = CASE WHEN v_sib.id = v_lead_id THEN p_coins ELSE 0 END,
          coin_discount_amount = v_apply_here
      WHERE id = v_sib.id;
    END LOOP;

    v_new_total := ROUND(v_bundle_total - v_discount, 2);

    INSERT INTO public.dumri_coin_policy_and_ledger (
      entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note, created_by
    ) VALUES (
      'redeem', v_me, v_lead_id, -p_coins, v_cap, -v_discount,
      'ใช้เหรียญเป็นส่วนลด ชุดสั่งพ่วง ' || v_o.bundle_group_id, v_me
    );
  ELSE
    -- Single order (supports both legacy 'pending_payment' and ShopeeFood 'placed' unpaid PromptPay orders)
    IF v_o.status NOT IN ('pending_payment'::public.order_status, 'placed'::public.order_status)
       OR v_o.payment_status <> 'unpaid'::public.payment_status THEN
      RAISE EXCEPTION 'ใช้เหรียญได้เฉพาะก่อนชำระเงินเท่านั้น' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(v_o.coin_redeemed, 0) > 0 OR COALESCE(v_o.coin_discount_amount, 0) > 0 THEN
      RAISE EXCEPTION 'ออเดอร์นี้ใช้เหรียญไปแล้ว' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = p_order_id AND p.status IN ('pending', 'verified', 'paid')) THEN
      RAISE EXCEPTION 'มีการแนบสลิปแล้ว ไม่สามารถใช้เหรียญเพิ่มได้' USING ERRCODE = '22023';
    END IF;
    IF v_min_redeem > 0 AND COALESCE(v_o.total_amount, 0) < v_min_redeem THEN
      RAISE EXCEPTION 'ใช้เหรียญดำริได้เมื่อยอดคำสั่งซื้อตั้งแต่ % บาทขึ้นไป', ROUND(v_min_redeem)::text USING ERRCODE = '22023';
    END IF;

    v_discount := LEAST(ROUND(p_coins * v_cap, 2), GREATEST(0, ROUND(COALESCE(v_o.total_amount, 0) - 1, 2)));
    IF v_discount <= 0 THEN
      RAISE EXCEPTION 'ยอดออเดอร์ต่ำเกินกว่าจะใช้เหรียญได้' USING ERRCODE = '22023';
    END IF;
    IF v_monthly_cap > 0 AND (v_month_used + v_discount) > v_monthly_cap THEN
      RAISE EXCEPTION 'งบส่วนลดเหรียญดำริประจำเดือนนี้เต็มแล้ว เหรียญของคุณยังอยู่ครบ สามารถนำมาใช้ในเดือนถัดไปได้ครับ' USING ERRCODE = '22023';
    END IF;
    v_new_total := ROUND(v_o.total_amount - v_discount, 2);

    UPDATE public.orders
    SET total_amount = v_new_total,
        coin_redeemed = p_coins,
        coin_discount_amount = v_discount
    WHERE id = p_order_id;

    INSERT INTO public.dumri_coin_policy_and_ledger (
      entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note, created_by
    ) VALUES (
      'redeem', v_me, p_order_id, -p_coins, v_cap, -v_discount,
      'ใช้เหรียญเป็นส่วนลด ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text), v_me
    );
  END IF;

  -- Once-per-month Super Admin alert when monthly coin budget usage hits alert threshold (default 80%)
  v_after_used := ROUND(v_month_used + v_discount, 2);
  IF v_monthly_cap > 0
     AND v_after_used >= ROUND(v_monthly_cap * v_alert_pct / 100.0, 2)
     AND NOT EXISTS (
       SELECT 1 FROM public.notifications n
       WHERE n.user_id = 1
         AND n.data->>'event' = 'coin_monthly_budget_alert'
         AND n.data->>'month' = v_month_key
     ) THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      1,
      'system'::public.notif_type,
      '⚠️ งบส่วนลดเหรียญ DUMRI ถึง ' || v_alert_pct::text || '% แล้ว',
      'เดือน ' || v_month_key || ' ใช้ส่วนลดเหรียญดำริแล้ว ฿' || to_char(v_after_used, 'FM999,999,990.00') || ' / ฿' || to_char(v_monthly_cap, 'FM999,999,990.00') || ' — ตรวจสอบหรือปรับเพดานได้ที่หน้าหลักฐานหน่วยงานรัฐ & กำกับดูแล',
      jsonb_build_object(
        'event', 'coin_monthly_budget_alert',
        'month', v_month_key,
        'used_thb', v_after_used,
        'cap_thb', v_monthly_cap,
        'alert_pct', v_alert_pct,
        'target_app_variant', 'admin'
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'coins_redeemed', p_coins,
    'discount_amount', v_discount,
    'new_total_amount', v_new_total,
    'balance_after', v_balance - p_coins,
    'monthly_budget_used_thb', v_after_used,
    'monthly_budget_remaining_thb', CASE WHEN v_monthly_cap > 0 THEN GREATEST(0.00, ROUND(v_monthly_cap - v_after_used, 2)) ELSE NULL END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_customer_redeem_coins_on_order(bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_customer_redeem_coins_on_order(bigint, integer) TO authenticated;

-- 8) Super Admin / Owner RPC to update all 4-layer coin budget parameters atomically
CREATE OR REPLACE FUNCTION public.fn_admin_update_coin_budget_policy(
  p_max_redemption_baht_per_coin numeric,
  p_max_coins_per_order integer,
  p_min_order_amount_for_redeem numeric,
  p_monthly_budget_cap_thb numeric,
  p_monthly_budget_alert_pct integer DEFAULT 80,
  p_min_order_amount_for_earn numeric DEFAULT 200,
  p_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner_id bigint := public.fn_assert_owner();
  v_cap numeric(10,2);
  v_max_coins integer;
  v_min_redeem numeric(12,2);
  v_min_earn numeric(12,2);
  v_monthly_cap numeric(12,2);
  v_alert_pct integer;
  v_clean_note text;
BEGIN
  IF p_max_redemption_baht_per_coin IS NULL OR p_max_redemption_baht_per_coin = 'NaN'::numeric
     OR p_max_redemption_baht_per_coin < 1 OR p_max_redemption_baht_per_coin > 50 THEN
    RAISE EXCEPTION 'มูลค่าส่วนลดต่อ 1 เหรียญต้องอยู่ระหว่าง 1 – 50 บาท' USING ERRCODE = '22023';
  END IF;
  IF p_max_coins_per_order IS NULL OR p_max_coins_per_order < 1 OR p_max_coins_per_order > 5 THEN
    RAISE EXCEPTION 'จำนวนเหรียญสูงสุดต่อออเดอร์ต้องอยู่ระหว่าง 1 – 5 เหรียญ' USING ERRCODE = '22023';
  END IF;
  IF p_min_order_amount_for_redeem IS NULL OR p_min_order_amount_for_redeem = 'NaN'::numeric
     OR p_min_order_amount_for_redeem < 0 OR p_min_order_amount_for_redeem > 5000 THEN
    RAISE EXCEPTION 'ยอดขั้นต่ำตอนใช้เหรียญต้องอยู่ระหว่าง 0 – 5,000 บาท' USING ERRCODE = '22023';
  END IF;
  IF p_min_order_amount_for_earn IS NULL OR p_min_order_amount_for_earn = 'NaN'::numeric
     OR p_min_order_amount_for_earn < 50 OR p_min_order_amount_for_earn > 5000 THEN
    RAISE EXCEPTION 'ยอดขั้นต่ำสะสมเหรียญต้องอยู่ระหว่าง 50 – 5,000 บาท' USING ERRCODE = '22023';
  END IF;
  IF p_monthly_budget_cap_thb IS NULL OR p_monthly_budget_cap_thb = 'NaN'::numeric
     OR p_monthly_budget_cap_thb < 0 OR p_monthly_budget_cap_thb > 10000000 THEN
    RAISE EXCEPTION 'เพดานงบส่วนลดต่อเดือนต้องอยู่ระหว่าง 0 (ไม่จำกัด) – 10,000,000 บาท' USING ERRCODE = '22023';
  END IF;
  IF p_monthly_budget_alert_pct IS NULL OR p_monthly_budget_alert_pct < 50 OR p_monthly_budget_alert_pct > 99 THEN
    RAISE EXCEPTION 'เปอร์เซ็นต์แจ้งเตือนงบต้องอยู่ระหว่าง 50 – 99%%' USING ERRCODE = '22023';
  END IF;

  v_cap := ROUND(p_max_redemption_baht_per_coin, 2);
  v_max_coins := p_max_coins_per_order;
  v_min_redeem := ROUND(p_min_order_amount_for_redeem, 2);
  v_min_earn := ROUND(p_min_order_amount_for_earn, 2);
  v_monthly_cap := ROUND(p_monthly_budget_cap_thb, 2);
  v_alert_pct := p_monthly_budget_alert_pct;
  v_clean_note := NULLIF(btrim(COALESCE(p_note, '')), '');

  INSERT INTO public.app_settings (key, value, description, updated_at)
  VALUES (
    'dumri_coin_budget_policy_v1',
    jsonb_build_object(
      'max_redemption_baht_per_coin', v_cap,
      'max_coins_per_order', v_max_coins,
      'min_order_amount_for_earn', v_min_earn,
      'min_order_amount_for_redeem', v_min_redeem,
      'monthly_budget_cap_thb', v_monthly_cap,
      'monthly_budget_alert_pct', v_alert_pct,
      'earn_gp_orders_only', true
    )::text,
    'นโยบายคุมงบเหรียญ DUMRI 4 ชั้น (ปรับปรุงโดย Super Admin)',
    now()
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      description = EXCLUDED.description,
      updated_at = now();

  INSERT INTO public.dumri_coin_policy_and_ledger (
    entry_type,
    coins_delta,
    max_system_coins,
    max_redemption_baht_per_coin,
    liability_delta_thb,
    legal_classification,
    note,
    created_by
  )
  VALUES (
    'policy_baseline',
    0,
    1000000,
    v_cap,
    0.00,
    'closed_loop_loyalty_points_non_cashable',
    COALESCE(
      v_clean_note,
      'ปรับนโยบายคุมงบเหรียญ DUMRI: ' || v_cap::text || '฿/เหรียญ • สูงสุด ' || v_max_coins::text || ' เหรียญ/บิล • ขั้นต่ำแลก ' || v_min_redeem::text || '฿ • งบ/เดือน ' || v_monthly_cap::text || '฿'
    ),
    v_owner_id
  );

  RETURN public.fn_coin_budget_policy();
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_update_coin_budget_policy(numeric, integer, numeric, numeric, integer, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_update_coin_budget_policy(numeric, integer, numeric, numeric, integer, numeric, text) TO authenticated;
