-- ============================================================================
-- DUMRI v7.26: Rider 100% Prepaid Top-Up Wallet (Remove Emergency Negative Float)
-- ============================================================================
-- Founder Decision (Round 149, 21 Dec 2026):
-- - Remove emergency negative credit float (-300/-500) completely (0% bad debt).
-- - PromptPay QR orders (customer default since v7.25) require ฿0 in rider's
--   prepaid wallet — new riders with ฿0 can go online and run PromptPay jobs
--   immediately.
-- - Cash orders (Food/Express <= ฿500, Ride uncapped) require rider to top up
--   prepaid wallet in advance (PromptPay QR ฿20-฿50,000 or instant ฿0 transfer
--   from earnings including today's PromptPay delivery fees).
-- - Active cash queue reservation (active_cash_reserved) is preserved so a
--   rider cannot accept concurrent cash jobs exceeding their prepaid balance.
-- ============================================================================

-- 1. Zero out emergency negative credit float settings in app_settings
UPDATE public.app_settings
SET value = jsonb_set(
  jsonb_set(
    jsonb_set(
      CASE
        WHEN value IS NOT NULL AND btrim(value::text) <> '' AND left(btrim(value::text), 1) = '{'
          THEN value::jsonb
        ELSE '{}'::jsonb
      END,
      '{rider_default_negative_limit}', '0'::jsonb, true
    ),
    '{rider_trusted_negative_limit}', '0'::jsonb, true
  ),
  '{driver_credit_limit}', '0'::jsonb, true
)::text
WHERE key = 'platform_finance_settings_v1';

-- 2. Clear any per-rider custom negative credit overrides
UPDATE public.rider_wallet_accounts
SET credit_limit_override = NULL,
    credit_limit_updated_at = now(),
    updated_at = now()
WHERE credit_limit_override IS NOT NULL;

-- 3. Update fn_rider_credit_policy(bigint) to enforce 0฿ negative float (Prepaid 100%)
--    Preserves exact RETURNS TABLE signature for backward compatibility.
CREATE OR REPLACE FUNCTION public.fn_rider_credit_policy(p_rider_id bigint)
RETURNS TABLE(
  balance numeric(12,2),
  negative_limit numeric(12,2),
  active_cash_reserved numeric(12,2),
  effective_available_credit numeric(12,2),
  debt_amount numeric(12,2),
  negative_since timestamptz,
  debt_overdue_at timestamptz,
  is_debt_overdue boolean,
  is_cash_blocked boolean,
  lock_hours integer,
  completed_jobs integer,
  is_custom_limit boolean,
  default_negative_limit numeric(12,2),
  trusted_negative_limit numeric(12,2),
  trusted_min_jobs integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_raw_cfg text;
  v_cfg jsonb := '{}'::jsonb;
  v_default_limit numeric(12,2) := 0;
  v_trusted_limit numeric(12,2) := 0;
  v_trusted_min_jobs integer := 20;
  v_lock_hours integer := 24;
  v_completed_jobs integer := 0;
  v_balance numeric(12,2) := 0;
  v_neg_since timestamptz := NULL;
  v_neg_limit numeric(12,2) := 0;
  v_reserved numeric(12,2) := 0;
  v_effective numeric(12,2) := 0;
  v_debt numeric(12,2) := 0;
  v_overdue_at timestamptz := NULL;
  v_is_overdue boolean := false;
BEGIN
  SELECT value::text INTO v_raw_cfg
  FROM public.app_settings
  WHERE key = 'platform_finance_settings_v1'
  LIMIT 1;

  BEGIN
    IF v_raw_cfg IS NOT NULL AND btrim(v_raw_cfg) <> '' THEN
      v_cfg := v_raw_cfg::jsonb;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_cfg := '{}'::jsonb;
  END;

  -- Strictly 0฿ emergency negative float (100% Prepaid Top-Up policy)
  v_default_limit := 0;
  v_trusted_limit := 0;
  v_neg_limit := 0;
  v_trusted_min_jobs := LEAST(500, GREATEST(1, COALESCE((v_cfg->>'rider_trusted_min_jobs')::integer, 20)));
  v_lock_hours := LEAST(168, GREATEST(6, COALESCE((v_cfg->>'rider_debt_lock_hours')::integer, 24)));

  SELECT COALESCE(rp.completed_jobs, 0)
    INTO v_completed_jobs
  FROM public.rider_profiles rp
  WHERE rp.user_id = p_rider_id;

  SELECT
    COALESCE(wa.balance, 0),
    wa.negative_since
  INTO v_balance, v_neg_since
  FROM public.rider_wallet_accounts wa
  WHERE wa.rider_id = p_rider_id;

  v_balance := ROUND(COALESCE(v_balance, 0), 2);
  v_completed_jobs := COALESCE(v_completed_jobs, 0);

  SELECT COALESCE(
    SUM(
      public.fn_required_rider_cash_credit(
        o.service_type,
        o.subtotal,
        o.platform_fee,
        o.payment_method::text
      )
    ),
    0
  )::numeric(12,2)
  INTO v_reserved
  FROM public.orders o
  WHERE o.rider_id = p_rider_id
    AND o.payment_method = 'cash'::public.payment_method
    AND o.status IN (
      'rider_assigned'::public.order_status,
      'picked_up'::public.order_status,
      'delivering'::public.order_status
    );

  v_reserved := ROUND(COALESCE(v_reserved, 0), 2);
  v_effective := ROUND(v_balance - v_reserved, 2);
  v_debt := GREATEST(0, ROUND(-v_balance, 2));

  IF v_balance < 0 AND v_neg_since IS NOT NULL THEN
    v_overdue_at := v_neg_since + make_interval(hours => v_lock_hours);
    v_is_overdue := now() >= v_overdue_at;
  ELSE
    v_overdue_at := NULL;
    v_is_overdue := false;
  END IF;

  RETURN QUERY SELECT
    v_balance,
    v_neg_limit,
    v_reserved,
    v_effective,
    v_debt,
    CASE WHEN v_balance < 0 THEN v_neg_since ELSE NULL END,
    v_overdue_at,
    v_is_overdue,
    (v_is_overdue OR v_effective <= 0),
    v_lock_hours,
    v_completed_jobs,
    false,
    v_default_limit,
    v_trusted_limit,
    v_trusted_min_jobs;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_credit_policy(bigint) FROM PUBLIC, anon, authenticated;

-- 4. Update fn_rider_accept_job(bigint) insufficient-balance message to Prepaid-only wording
CREATE OR REPLACE FUNCTION public.fn_rider_accept_job(p_order_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_user_status public.user_status;
  v_verified boolean;
  v_is_online boolean;
  v_o public.orders%ROWTYPE;
  v_busy integer;
  v_required_credit numeric(12,2) := 0;
  v_policy record;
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

  -- Consistent lock ordering to prevent races on concurrent cash job accepts
  PERFORM pg_advisory_xact_lock(hashtext('rider_accept:' || v_me::text));
  PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || v_me::text));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้'; END IF;

  IF v_o.status NOT IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
     OR v_o.rider_id IS NOT NULL THEN
    RAISE EXCEPTION 'งานนี้ไม่พร้อมรับ หรือมีไรเดอร์ท่านอื่นรับไปแล้ว';
  END IF;

  IF v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'งานนี้ยังไม่ได้ยืนยันการชำระเงิน';
  END IF;

  SELECT * INTO v_policy FROM public.fn_rider_credit_policy(v_me);

  IF COALESCE(v_policy.is_debt_overdue, false) THEN
    RAISE EXCEPTION 'บัญชีถูกล็อกชั่วคราวเนื่องจากมียอดเงินสดค้างส่ง ฿% เกิน % ชั่วโมง กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกทันที',
      v_policy.debt_amount, v_policy.lock_hours
      USING ERRCODE = 'P0001';
  END IF;

  v_required_credit := public.fn_required_rider_cash_credit(
    v_o.service_type,
    v_o.subtotal,
    v_o.platform_fee,
    v_o.payment_method::text
  );

  IF v_required_credit > 0 AND COALESCE(v_policy.effective_available_credit, 0) < v_required_credit THEN
    RAISE EXCEPTION 'ยอดเงินเติมรับงานเงินสดไม่เพียงพอ (งานนี้ใช้ ฿% | ยอดเติมคงเหลือ ฿% - กันคิวงานเงินสด ฿% = ใช้ได้ ฿%) กรุณาเติมเงินผ่านพร้อมเพย์ QR หรือโยกจากกระเป๋ารายได้ก่อนครับ',
      v_required_credit,
      v_policy.balance,
      v_policy.active_cash_reserved,
      v_policy.effective_available_credit
      USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_busy
  FROM public.orders
  WHERE rider_id = v_me
    AND status IN ('rider_assigned'::public.order_status,
                   'picked_up'::public.order_status,
                   'delivering'::public.order_status);
  IF v_busy >= 3 THEN
    RAISE EXCEPTION 'คุณมีงานค้างในคิวครบสูงสุด 3 งานแล้ว กรุณาปิดงานเดิมก่อนรับงานใหม่';
  END IF;

  UPDATE public.orders
  SET rider_id = v_me, status = 'rider_assigned'::public.order_status
  WHERE id = p_order_id
    AND status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
    AND rider_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'งานนี้ถูกไรเดอร์ท่านอื่นรับไปแล้ว'; END IF;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES
    (v_o.customer_id, 'ไรเดอร์รับงานแล้ว', 'ไรเดอร์กำลังเดินทางไปรับอาหารที่ร้าน', p_order_id),
    (v_o.merchant_id, 'ไรเดอร์รับงานแล้ว', 'มีไรเดอร์รับงานจัดส่งออเดอร์นี้แล้ว', p_order_id);

  PERFORM public.fn_log('RIDER_ACCEPT_JOB', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' รับงาน');
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_accept_job(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_accept_job(bigint) TO authenticated;
