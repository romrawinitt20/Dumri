-- =============================================================================
-- DUMRI Full 4-Layer Security Audit Hardening Migration
-- Date: 2026-12-20
-- Fixes:
--   1. Drop legacy permissive RLS policies causing OR-bypass on laundry tables
--   2. Fix 2x rider dual-wallet double-spend & TOCTOU race (credit vs earnings ledger)
--   3. Enforce KYC-verified bank destination server-side in fn_request_withdrawal
--   4. Fix community rescue_volunteer escalation + blind review + no-show state machine
--   5. Harden admin RBAC (fn_assert_admin_permission, fn_admin_sos_oversight_list, fn_sos_responder_action)
--   6. Lock down app_settings RLS, users.password_hash column privileges, legacy order RPCs, anon/trigger grants
--   7. Fix fn_auth_login_v3 phone/role enumeration & fn_register_profile duplicate safety
--   8. Fix negative-price injection on laundry_machine_tiers/merchant_profiles + KYC lock trigger columns
--   9. Fix trg_guard_order_checkout (scheduled pre-orders) & trg_guard_rider_delivery_transition (pickup/picked_up)
--  10. Create participant-only public.order_chat_messages table with RLS
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Laundry RLS Cleanup & Owner-Only Raw Write Guards
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Customers create own laundry orders" ON public.laundry_orders;
DROP POLICY IF EXISTS "Participants and riders update laundry orders" ON public.laundry_orders;
DROP POLICY IF EXISTS "Participants and riders read laundry orders" ON public.laundry_orders;
DROP POLICY IF EXISTS "Merchants or admins create laundromat spots" ON public.laundromat_spots;
DROP POLICY IF EXISTS "Participants insert laundry status logs" ON public.laundry_status_logs;

DROP POLICY IF EXISTS "Restrict raw laundry order inserts to admin" ON public.laundry_orders;
CREATE POLICY "Restrict raw laundry order inserts to admin"
  ON public.laundry_orders
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (public.fn_is_admin());

DROP POLICY IF EXISTS "Restrict raw laundry order updates to admin" ON public.laundry_orders;
CREATE POLICY "Restrict raw laundry order updates to admin"
  ON public.laundry_orders
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (public.fn_is_admin())
  WITH CHECK (public.fn_is_admin());

-- Ensure a permissive SELECT policy remains on laundry_orders matching verified riders + participants + operational admin
DROP POLICY IF EXISTS "Restrict open laundry order reads to verified active riders" ON public.laundry_orders;
CREATE POLICY "Restrict open laundry order reads to verified active riders"
  ON public.laundry_orders
  FOR SELECT
  TO authenticated
  USING (
    customer_id = public.fn_my_user_id()
    OR merchant_id = public.fn_my_user_id()
    OR leg1_rider_id = public.fn_my_user_id()
    OR leg2_rider_id = public.fn_my_user_id()
    OR public.fn_my_role() = 'admin'::public.user_role
    OR (
      public.fn_my_role() = 'rider'::public.user_role
      AND (leg1_status = 'open' OR leg2_status = 'open')
      AND EXISTS (
        SELECT 1
        FROM public.users u
        JOIN public.rider_profiles rp ON rp.user_id = u.id
        WHERE u.id = public.fn_my_user_id()
          AND u.status = 'active'::public.user_status
          AND rp.is_verified = true
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 2. Rider Dual-Wallet Separation (Earnings Ledger vs Non-Withdrawable Credit Wallet)
--    Single source of truth + unified advisory lock: 'rider_ledger:<id>' / 'merchant_ledger:<id>'
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_compute_rider_earnings_summary(p_rider_id bigint)
RETURNS TABLE(
  total_balance numeric,
  withdrawable_amount numeric,
  locked_today_amount numeric,
  today_order_count integer,
  bangkok_cutoff_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
  v_orders_promptpay numeric(14,2) := 0;
  v_orders_bonus numeric(14,2) := 0;
  v_laundry_leg1 numeric(14,2) := 0;
  v_laundry_leg2 numeric(14,2) := 0;
  v_total_gross numeric(14,2) := 0;
  v_already_withdrawn numeric(14,2) := 0;
  v_today_orders_promptpay numeric(14,2) := 0;
  v_today_orders_count integer := 0;
  v_today_laundry_leg1 numeric(14,2) := 0;
  v_today_laundry_leg1_count integer := 0;
  v_today_laundry_leg2 numeric(14,2) := 0;
  v_today_laundry_leg2_count integer := 0;
  v_today_unsettled numeric(14,2) := 0;
  v_today_bonus_before numeric(14,2) := 0;
  v_total_balance numeric(14,2) := 0;
  v_withdrawable numeric(14,2) := 0;
  v_locked numeric(14,2) := 0;
BEGIN
  SELECT
    COALESCE(SUM(CASE
      WHEN o.payment_method <> 'cash'::public.payment_method
       AND o.payment_status = 'paid'::public.payment_status
      THEN COALESCE(o.rider_payout, 0) ELSE 0 END), 0),
    FLOOR(COUNT(*) FILTER (WHERE COALESCE(o.subtotal, 0) >= 100) / 2.0),
    FLOOR(COUNT(*) FILTER (
      WHERE COALESCE(o.subtotal, 0) >= 100
        AND COALESCE(o.delivered_at, o.placed_at) < v_today_start
    ) / 2.0),
    COALESCE(SUM(CASE
      WHEN o.payment_method <> 'cash'::public.payment_method
       AND o.payment_status = 'paid'::public.payment_status
       AND COALESCE(o.delivered_at, o.placed_at) >= v_today_start
      THEN COALESCE(o.rider_payout, 0) ELSE 0 END), 0),
    COUNT(*) FILTER (
      WHERE o.payment_method <> 'cash'::public.payment_method
        AND o.payment_status = 'paid'::public.payment_status
        AND COALESCE(o.delivered_at, o.placed_at) >= v_today_start
    )::integer
  INTO
    v_orders_promptpay,
    v_orders_bonus,
    v_today_bonus_before,
    v_today_orders_promptpay,
    v_today_orders_count
  FROM public.orders o
  WHERE o.rider_id = p_rider_id
    AND o.status = 'delivered'::public.order_status
    AND COALESCE(o.gp_exclusion_reason, '') <> 'DUMRI Laundry GP 0% pass-through';

  SELECT
    COALESCE(SUM(lo.leg1_delivery_fee), 0),
    COALESCE(SUM(CASE WHEN COALESCE(lo.paid_at, lo.updated_at) >= v_today_start THEN lo.leg1_delivery_fee ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE COALESCE(lo.paid_at, lo.updated_at) >= v_today_start)::integer
  INTO v_laundry_leg1, v_today_laundry_leg1, v_today_laundry_leg1_count
  FROM public.laundry_orders lo
  WHERE lo.leg1_rider_id = p_rider_id
    AND lo.payment_status = 'paid'
    AND lo.leg1_status = 'delivered';

  SELECT
    COALESCE(SUM(lo.leg2_delivery_fee), 0),
    COALESCE(SUM(CASE WHEN COALESCE(lo.completed_at, lo.updated_at) >= v_today_start THEN lo.leg2_delivery_fee ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE COALESCE(lo.completed_at, lo.updated_at) >= v_today_start)::integer
  INTO v_laundry_leg2, v_today_laundry_leg2, v_today_laundry_leg2_count
  FROM public.laundry_orders lo
  WHERE lo.leg2_rider_id = p_rider_id
    AND lo.payment_status = 'paid'
    AND lo.status = 'completed';

  SELECT COALESCE(SUM(w.amount), 0)
  INTO v_already_withdrawn
  FROM public.withdrawal_requests w
  WHERE w.requester_type = 'rider'
    AND w.requester_id = p_rider_id
    AND w.status IN ('pending', 'completed');

  v_total_gross := ROUND(v_orders_promptpay + v_orders_bonus + v_laundry_leg1 + v_laundry_leg2, 2);
  v_total_balance := GREATEST(0, ROUND(v_total_gross - v_already_withdrawn, 2));
  v_today_unsettled := GREATEST(
    0,
    ROUND(
      v_today_orders_promptpay
      + GREATEST(0, v_orders_bonus - v_today_bonus_before)
      + v_today_laundry_leg1
      + v_today_laundry_leg2,
      2
    )
  );
  v_withdrawable := GREATEST(0, ROUND(v_total_balance - v_today_unsettled, 2));
  v_locked := GREATEST(0, ROUND(v_total_balance - v_withdrawable, 2));

  RETURN QUERY SELECT
    v_total_balance,
    v_withdrawable,
    v_locked,
    (v_today_orders_count + v_today_laundry_leg1_count + v_today_laundry_leg2_count)::integer,
    v_today_start;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_compute_rider_earnings_summary(bigint) FROM PUBLIC, anon, authenticated;

-- Remove double-crediting PromptPay rider_payout into rider_wallet_accounts (Credit Wallet)
CREATE OR REPLACE FUNCTION public.fn_rider_set_status(p_order_id bigint, p_new order_status)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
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
  IF p_new = 'delivering' AND v_o.status NOT IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status) THEN
    RAISE EXCEPTION 'ต้องรับงานหรือรับอาหารจากร้านก่อนจึงจะเริ่มจัดส่งได้';
  END IF;
  IF p_new = 'delivered' AND v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะกดส่งสำเร็จได้';
  END IF;
  IF p_new = 'delivered' AND v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน';
  END IF;

  IF p_new = 'delivered' THEN
    PERFORM pg_advisory_xact_lock(hashtext('merchant_gp:' || COALESCE(v_o.merchant_id, 0)::text));
  END IF;

  UPDATE public.orders
  SET status = p_new,
      picked_up_at = CASE WHEN p_new IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN COALESCE(picked_up_at, now()) ELSE picked_up_at END,
      delivered_at = CASE WHEN p_new = 'delivered'::public.order_status THEN now() ELSE delivered_at END,
      payment_status = CASE
        WHEN p_new = 'delivered'::public.order_status AND payment_method = 'cash'::public.payment_method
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

    IF NOT v_o.gp_excluded AND COALESCE(v_o.subtotal, 0) > 0 THEN
      SELECT gp_percent INTO v_gp FROM public.gp_tiers
      WHERE is_active AND min_monthly_orders <= v_order_seq
      ORDER BY min_monthly_orders DESC LIMIT 1;
      IF v_gp IS NULL THEN
        SELECT gp_percent INTO v_gp FROM public.gp_tiers
        WHERE is_active ORDER BY min_monthly_orders ASC LIMIT 1;
      END IF;
      v_gp := COALESCE(v_gp, 5.00);
      v_gp_amt := ROUND(v_o.subtotal * v_gp / 100, 2);

      UPDATE public.orders
      SET gp_percent = v_gp,
          gp_amount = v_gp_amt,
          merchant_payout = GREATEST(0, ROUND(subtotal - v_gp_amt - COALESCE(merchant_platform_fee, 0), 2))
      WHERE id = p_order_id;
    END IF;

    -- Earnings live exclusively in the rider earnings ledger (fn_compute_rider_earnings_summary),
    -- NOT inside rider_wallet_accounts (non-withdrawable cash-job credit wallet).
    UPDATE public.rider_profiles
    SET total_earned = total_earned + COALESCE(v_o.rider_payout, 0),
        completed_jobs = completed_jobs + 1
    WHERE user_id = v_me;
  END IF;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES (
    v_o.customer_id, 'อัปเดตออเดอร์ ' || v_o.order_no,
    CASE p_new WHEN 'picked_up' THEN 'ไรเดอร์รับอาหารแล้ว กำลังไปส่ง'
      WHEN 'delivering' THEN 'ไรเดอร์กำลังเดินทางถึงคุณ'
      ELSE 'ส่งสำเร็จแล้ว ขอบคุณที่ใช้บริการ DUMRI' END,
    p_order_id
  );
END;
$function$;

-- Laundry rider fees are now accounted directly in fn_compute_rider_earnings_summary (prevent 2x credit!)
CREATE OR REPLACE FUNCTION public.fn_credit_laundry_rider_wallet(
  p_rider_id bigint,
  p_laundry_order_id bigint,
  p_leg text,
  p_amount numeric,
  p_order_no text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF current_setting('dumri.internal_laundry_tx', true) IS DISTINCT FROM '1'
     AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้เรียกใช้ฟังก์ชันเครดิตกระเป๋าไรเดอร์โดยตรง' USING ERRCODE = '42501';
  END IF;
  -- Intentionally no-op: laundry leg1/leg2 rider earnings are derived strictly from laundry_orders
  -- inside fn_compute_rider_earnings_summary to keep earnings & credit wallets strictly separated.
  RETURN;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_credit_laundry_rider_wallet(bigint, bigint, text, numeric, text) FROM PUBLIC, anon, authenticated;

-- T+1 Summary uses earnings ledger for riders (never credit wallet top-ups!)
CREATE OR REPLACE FUNCTION public.fn_get_t_plus_one_summary(p_requester_type text, p_requester_id bigint DEFAULT NULL::bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_target_id bigint := COALESCE(p_requester_id, v_me);
  v_today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
  v_total_balance numeric := 0;
  v_today_unsettled numeric := 0;
  v_withdrawable numeric := 0;
  v_locked_today numeric := 0;
  v_today_count integer := 0;
  v_r_summary record;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนตรวจสอบยอดถอน' USING ERRCODE = '42501';
  END IF;
  IF p_requester_type NOT IN ('rider', 'merchant') THEN
    RAISE EXCEPTION 'ประเภทบัญชีถอนเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_target_id <> v_me AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'ไม่สามารถดูยอดเงินของบัญชีอื่นได้' USING ERRCODE = '42501';
  END IF;

  IF p_requester_type = 'rider' THEN
    SELECT * INTO v_r_summary FROM public.fn_compute_rider_earnings_summary(v_target_id);
    v_total_balance := COALESCE(v_r_summary.total_balance, 0);
    v_withdrawable := COALESCE(v_r_summary.withdrawable_amount, 0);
    v_locked_today := COALESCE(v_r_summary.locked_today_amount, 0);
    v_today_count := COALESCE(v_r_summary.today_order_count, 0);
    v_today_start := COALESCE(v_r_summary.bangkok_cutoff_at, v_today_start);
  ELSE
    SELECT GREATEST(0, COALESCE(
      (SELECT SUM(o.merchant_payout)
       FROM public.orders o
       WHERE o.merchant_id = v_target_id
         AND o.status = 'delivered'::public.order_status
         AND o.payment_method <> 'cash'::public.payment_method
         AND o.payment_status = 'paid'::public.payment_status),
      0
    ) - COALESCE(
      (SELECT SUM(w.amount)
       FROM public.withdrawal_requests w
       WHERE w.requester_type = 'merchant'
         AND w.requester_id = v_target_id
         AND w.status IN ('pending', 'completed')),
      0
    )) INTO v_total_balance;

    SELECT COALESCE(SUM(o.merchant_payout), 0), COUNT(*)
      INTO v_today_unsettled, v_today_count
    FROM public.orders o
    WHERE o.merchant_id = v_target_id
      AND o.status = 'delivered'::public.order_status
      AND o.payment_method <> 'cash'::public.payment_method
      AND o.payment_status = 'paid'::public.payment_status
      AND COALESCE(o.delivered_at, o.placed_at) >= v_today_start;

    v_total_balance := GREATEST(0, ROUND(COALESCE(v_total_balance, 0), 2));
    v_today_unsettled := GREATEST(0, ROUND(COALESCE(v_today_unsettled, 0), 2));
    v_withdrawable := GREATEST(0, ROUND(v_total_balance - v_today_unsettled, 2));
    v_locked_today := GREATEST(0, ROUND(v_total_balance - v_withdrawable, 2));
  END IF;

  RETURN jsonb_build_object(
    'total_balance', v_total_balance,
    'withdrawable_amount', v_withdrawable,
    'locked_today_amount', v_locked_today,
    'today_order_count', v_today_count,
    'bangkok_cutoff_at', v_today_start
  );
END;
$function$;

-- Request withdrawal: unified advisory lock + KYC-verified bank destination from DB profile + no credit-wallet mutation
CREATE OR REPLACE FUNCTION public.fn_request_withdrawal(
  p_requester_type text,
  p_amount numeric,
  p_bank_name text,
  p_account_number text,
  p_account_holder_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_user public.users%ROWTYPE;
  v_amount numeric := ROUND(COALESCE(p_amount, 0), 2);
  v_summary jsonb;
  v_withdrawable numeric;
  v_locked_today numeric;
  v_total_bal numeric;
  v_code text;
  v_req_id bigint;
  v_is_verified boolean := false;
  v_prof_bank_name text := '';
  v_prof_bank_account text := '';
  v_prof_holder_name text := '';
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแจ้งถอนเงิน' USING ERRCODE = '42501';
  END IF;
  IF p_requester_type NOT IN ('rider', 'merchant') THEN
    RAISE EXCEPTION 'ประเภทผู้ขอถอนเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF (p_requester_type = 'rider' AND v_role IS DISTINCT FROM 'rider'::public.user_role)
     OR (p_requester_type = 'merchant' AND v_role IS DISTINCT FROM 'merchant'::public.user_role) THEN
    RAISE EXCEPTION 'บทบาทบัญชีไม่ตรงกับประเภทคำขอถอนเงิน' USING ERRCODE = '42501';
  END IF;
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'จำนวนเงินที่ขอถอนต้องมากกว่า 0 บาท' USING ERRCODE = '22023';
  END IF;

  -- Unified advisory lock matching fn_service_transfer_rider_earnings_to_credit and fn_admin_resolve_withdrawal
  PERFORM pg_advisory_xact_lock(hashtext(p_requester_type || '_ledger:' || v_me::text));

  SELECT * INTO v_user FROM public.users WHERE id = v_me AND status = 'active'::public.user_status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  -- Authoritative KYC-verified payout bank details (blocks mule bank account injection!)
  IF p_requester_type = 'rider' THEN
    SELECT rp.is_verified,
           btrim(COALESCE(rp.bank_name, '')),
           btrim(COALESCE(rp.bank_account, '')),
           btrim(COALESCE(rp.bank_account_name, ''))
      INTO v_is_verified, v_prof_bank_name, v_prof_bank_account, v_prof_holder_name
    FROM public.rider_profiles rp
    WHERE rp.user_id = v_me;
  ELSE
    SELECT mp.is_verified,
           btrim(COALESCE(mp.bank_name, '')),
           btrim(COALESCE(mp.bank_account, '')),
           btrim(COALESCE(mp.bank_account_name, ''))
      INTO v_is_verified, v_prof_bank_name, v_prof_bank_account, v_prof_holder_name
    FROM public.merchant_profiles mp
    WHERE mp.user_id = v_me;
  END IF;

  IF NOT COALESCE(v_is_verified, false) THEN
    RAISE EXCEPTION 'บัญชีของคุณยังไม่ผ่านการยืนยันตัวตน (KYC) จึงยังไม่สามารถถอนเงินได้' USING ERRCODE = '42501';
  END IF;
  IF v_prof_bank_name = '' OR v_prof_bank_name = 'รอระบุธนาคาร'
     OR v_prof_bank_account = '' OR v_prof_bank_account = 'รอระบุเลขบัญชี' THEN
    RAISE EXCEPTION 'กรุณาตั้งค่าและยืนยันบัญชีธนาคารรับเงินกับแอดมินก่อนแจ้งถอนเงิน' USING ERRCODE = '22023';
  END IF;

  v_prof_holder_name := COALESCE(NULLIF(v_prof_holder_name, ''), NULLIF(btrim(COALESCE(v_user.full_name, '')), ''), 'พาร์ทเนอร์ DUMRI');

  v_summary := public.fn_get_t_plus_one_summary(p_requester_type, v_me);
  v_total_bal := (v_summary->>'total_balance')::numeric;
  v_withdrawable := (v_summary->>'withdrawable_amount')::numeric;
  v_locked_today := (v_summary->>'locked_today_amount')::numeric;

  IF v_amount > v_withdrawable THEN
    IF v_locked_today > 0 AND v_amount <= v_total_bal THEN
      RAISE EXCEPTION 'ตามกฎสรุปรายวัน (T+1): ยอดพร้อมถอนก่อนสรุปรายวันคือ ฿% (ยอดของวันนี้ ฿% จะปลดล็อกให้ถอนได้ในวันพรุ่งนี้หลัง 00:00 น.)',
        v_withdrawable, v_locked_today
        USING ERRCODE = 'P0001';
    END IF;
    RAISE EXCEPTION 'ยอดเงินพร้อมถอนไม่เพียงพอ (พร้อมถอน ฿% / ยอดรวม ฿%)', v_withdrawable, v_total_bal
      USING ERRCODE = 'P0001';
  END IF;

  v_code := 'WD-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  INSERT INTO public.withdrawal_requests (
    request_code, requester_type, requester_id, requester_name, requester_phone,
    amount, bank_name, account_number, account_holder_name, status
  ) VALUES (
    v_code, p_requester_type, v_me, v_user.full_name, v_user.phone,
    v_amount, v_prof_bank_name, v_prof_bank_account, v_prof_holder_name, 'pending'
  ) RETURNING id INTO v_req_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_req_id,
    'request_code', v_code,
    'amount', v_amount,
    'bank_name', v_prof_bank_name,
    'account_number', v_prof_bank_account,
    'account_holder_name', v_prof_holder_name,
    'status', 'pending'
  );
END;
$function$;

-- Resolve withdrawal: unified advisory lock + no double-refund into credit wallet on reject
CREATE OR REPLACE FUNCTION public.fn_admin_resolve_withdrawal(
  p_withdrawal_id bigint,
  p_action text,
  p_transfer_ref text DEFAULT NULL::text,
  p_transfer_slip_url text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_is_super boolean := false;
  v_req public.withdrawal_requests%ROWTYPE;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.admin_profiles ap ON ap.user_id = u.id
    WHERE u.id = v_me
      AND u.auth_uid = auth.uid()
      AND u.role = 'admin'::public.user_role
      AND u.status = 'active'::public.user_status
      AND ap.is_active = true
      AND COALESCE(ap.sub_role, '') <> 'investor'
      AND (
        lower(COALESCE(ap.admin_level, '')) IN ('owner', 'super_admin')
        OR lower(COALESCE(ap.permissions->>'sub_role', '')) IN ('owner', 'super_admin')
      )
  ) INTO v_is_super;

  IF NOT v_is_super THEN
    RAISE EXCEPTION 'เฉพาะ Super Admin (เจ้าของระบบ) เท่านั้นที่สามารถอนุมัติหรือปฏิเสธคำขอถอนเงินได้'
      USING ERRCODE = '42501';
  END IF;

  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'คำสั่งดำเนินการไม่ถูกต้อง (approve หรือ reject เท่านั้น)' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_req
  FROM public.withdrawal_requests
  WHERE id = p_withdrawal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบรายการคำขอถอนเงินนี้';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_req.requester_type || '_ledger:' || v_req.requester_id::text));

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'รายการนี้ถูกดำเนินการไปแล้ว (สถานะ: %)', v_req.status;
  END IF;

  IF p_action = 'approve' THEN
    UPDATE public.withdrawal_requests
    SET status = 'completed',
        transfer_ref = NULLIF(btrim(COALESCE(p_transfer_ref, '')), ''),
        transfer_slip_url = NULLIF(btrim(COALESCE(p_transfer_slip_url, '')), ''),
        admin_note = NULLIF(btrim(COALESCE(p_note, '')), ''),
        approved_by_admin_id = v_me,
        resolved_at = now()
    WHERE id = p_withdrawal_id;

    PERFORM public.fn_notify(
      v_req.requester_id,
      'payment',
      'โอนเงินถอน ฿' || v_req.amount::text || ' สำเร็จแล้ว',
      'Super Admin โอนเงินคำขอ ' || v_req.request_code || ' เรียบร้อยแล้ว',
      jsonb_build_object('withdrawal_id', v_req.id, 'request_code', v_req.request_code)
    );
  ELSE
    UPDATE public.withdrawal_requests
    SET status = 'rejected',
        reject_reason = COALESCE(NULLIF(btrim(COALESCE(p_note, '')), ''), 'ข้อมูลบัญชีไม่ถูกต้อง'),
        approved_by_admin_id = v_me,
        resolved_at = now()
    WHERE id = p_withdrawal_id;

    -- Setting status='rejected' automatically releases the reserved amount in
    -- fn_compute_rider_earnings_summary / merchant T+1 summary without inflating credit wallet.
    PERFORM public.fn_notify(
      v_req.requester_id,
      'payment',
      'คำขอถอนเงิน ฿' || v_req.amount::text || ' ไม่ได้รับอนุมัติ',
      'ระบบคืนยอดกลับเข้ายอดรายได้ของคุณแล้ว (' || v_req.request_code || ')',
      jsonb_build_object('withdrawal_id', v_req.id, 'request_code', v_req.request_code)
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_req.id, 'action', p_action);
END;
$function$;

-- Earnings -> Credit transfer uses the SAME unified advisory lock & earnings ledger helper + active status guard
CREATE OR REPLACE FUNCTION public.fn_service_transfer_rider_earnings_to_credit(
  p_rider_id bigint,
  p_amount numeric,
  p_actor_name text DEFAULT NULL::text,
  p_actor_phone text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_amt numeric(12,2) := ROUND(COALESCE(p_amount, 0), 2);
  v_rider_status public.user_status;
  v_available numeric(12,2) := 0;
  v_transfer_ref text;
  v_next_bal numeric(12,2);
  v_now timestamptz := now();
  v_name text := COALESCE(NULLIF(btrim(p_actor_name), ''), 'ไรเดอร์ #' || p_rider_id::text);
  v_phone text := COALESCE(btrim(p_actor_phone), '');
BEGIN
  IF v_amt <= 0 OR v_amt > 50000 THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 400, 'error', 'จำนวนเงินที่ต้องการโยกต้องมากกว่า 0 และไม่เกิน ฿50,000 บาทครับ');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || p_rider_id::text));

  SELECT status INTO v_rider_status FROM public.users WHERE id = p_rider_id;
  IF NOT FOUND OR v_rider_status IS DISTINCT FROM 'active'::public.user_status THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 403, 'error', 'บัญชีไรเดอร์ไม่พร้อมใช้งานหรือถูกระงับสิทธิ์');
  END IF;

  SELECT COALESCE(s.withdrawable_amount, 0)
    INTO v_available
  FROM public.fn_compute_rider_earnings_summary(p_rider_id) s;

  IF v_amt > v_available THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status_code', 409,
      'code', 'INSUFFICIENT_EARNINGS',
      'availableEarnings', v_available,
      'error', 'ยอดกระเป๋ารายได้ที่ปลดล็อกรอบ T+1 ไม่เพียงพอ (พร้อมโยก ฿' || to_char(v_available, 'FM999,999,990.00') || ')'
    );
  END IF;

  v_transfer_ref := 'E2C-' || to_char(v_now, 'YYMMDDHH24MISS') || '-' || substr(md5(random()::text), 1, 4);

  INSERT INTO public.withdrawal_requests (
    request_code, requester_type, requester_id, requester_name, requester_phone,
    amount, bank_name, account_number, account_holder_name,
    status, transfer_ref, admin_note, resolved_at
  ) VALUES (
    v_transfer_ref, 'rider', p_rider_id, v_name, v_phone,
    v_amt, 'โยกเข้ากระเป๋าเครดิตรับงาน DUMRI (ฟรี 0฿)', 'CREDIT-' || p_rider_id::text, v_name,
    'completed', v_transfer_ref, 'โอนย้ายภายในจากกระเป๋ารายได้รอบ T+1 เข้ากระเป๋าเครดิตรับงานทันที (0฿)', v_now
  );

  INSERT INTO public.rider_wallet_accounts (rider_id, balance, updated_at)
  VALUES (p_rider_id, v_amt, v_now)
  ON CONFLICT (rider_id) DO UPDATE
    SET balance = ROUND(public.rider_wallet_accounts.balance + v_amt, 2),
        updated_at = v_now
  RETURNING balance INTO v_next_bal;

  INSERT INTO public.rider_wallet_transactions (
    rider_id, order_id, transaction_type, amount, balance_after,
    description, created_by, external_reference
  ) VALUES (
    p_rider_id, NULL, 'wallet_topup', v_amt, v_next_bal,
    'โยกเงินจากกระเป๋ารายได้เข้าเครดิตรับงานทันที (ฟรี 0฿ • ' || v_transfer_ref || ')',
    p_rider_id, 'earnings_to_credit_' || v_transfer_ref
  );

  RETURN jsonb_build_object(
    'ok', true,
    'transferRef', v_transfer_ref,
    'transferredAmount', v_amt,
    'newCreditBalance', v_next_bal,
    'remainingEarnings', GREATEST(0, ROUND(v_available - v_amt, 2))
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_service_transfer_rider_earnings_to_credit(bigint, numeric, text, text) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Community Provider Rescue-Volunteer Escalation + Blind Review + No-Show Hardening
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uq_community_strikes_agreement_id
  ON public.community_customer_strikes (agreement_id);

CREATE OR REPLACE FUNCTION public.fn_community_register_or_update_provider(
  p_provider_kind text,
  p_category text,
  p_sub_skills text[],
  p_display_name text,
  p_phone text,
  p_bio text,
  p_starting_rate_baht numeric,
  p_rate_unit_label text,
  p_province_code text,
  p_district_code text,
  p_base_address_text text,
  p_base_lat double precision,
  p_base_lng double precision,
  p_national_id text DEFAULT NULL::text,
  p_id_card_photo_path text DEFAULT NULL::text,
  p_selfie_photo_path text DEFAULT NULL::text,
  p_training_cert_path text DEFAULT NULL::text,
  p_no_deposit_pledge_accepted boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_user RECORD;
  v_existing public.community_providers%ROWTYPE;
  v_has_existing BOOLEAN := FALSE;
  v_is_verified_rider BOOLEAN := FALSE;
  v_clean_nid TEXT := regexp_replace(COALESCE(p_national_id, ''), '\D', '', 'g');
  v_nid_hash TEXT;
  v_requires_cert BOOLEAN := FALSE;
  v_is_rescue_kind BOOLEAN := (p_provider_kind IN ('rescue_volunteer', 'both'));
  v_cert_path TEXT := NULLIF(btrim(COALESCE(p_training_cert_path, '')), '');
  v_point extensions.geography(Point, 4326);
  v_nominee_conflict BOOLEAN := FALSE;
  v_nominee_name TEXT := NULL;
  v_provider_id BIGINT;
  v_status TEXT := 'pending';
  v_was_approved_rescue BOOLEAN := FALSE;
  v_escalating_category BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนลงทะเบียนผู้ให้บริการ';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = v_uid;
  IF NOT FOUND OR v_user.status IN ('banned', 'suspended', 'disqualified') THEN
    RAISE EXCEPTION 'บัญชีของคุณไม่สามารถสมัครให้บริการได้ในขณะนี้';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.community_user_sanctions s
    WHERE s.user_id = v_uid
      AND s.is_active = TRUE
      AND s.sanction_type IN ('deposit_permanent_ban', 'sos_false_alarm_ban')
      AND (s.banned_until IS NULL OR s.banned_until > NOW())
  ) THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์จากข้อร้องเรียนหรือการละเมิดกติกาแพลตฟอร์ม';
  END IF;

  IF p_no_deposit_pledge_accepted IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ต้องกดยอมรับคำมั่นห้ามเรียกเก็บเงินมัดจำล่วงหน้าก่อนบันทึกข้อมูล (กฎข้อ 24)';
  END IF;

  IF p_base_lat IS NULL OR p_base_lng IS NULL OR abs(p_base_lat) < 0.01 OR abs(p_base_lng) < 0.01 THEN
    RAISE EXCEPTION 'กรุณาปักหมุดพิกัดฐานปฏิบัติงานบนแผนที่ให้ถูกต้อง (กฎข้อ 18)';
  END IF;

  SELECT * INTO v_existing FROM public.community_providers WHERE user_id = v_uid;
  v_has_existing := FOUND;
  IF v_has_existing AND v_existing.verification_status = 'banned_deposit_violation' THEN
    RAISE EXCEPTION 'บัญชีผู้ให้บริการนี้ถูกลบสิทธิ์ถาวรเนื่องจากฝ่าฝืนกฎห้ามเก็บมัดจำ';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.rider_profiles rp
    WHERE rp.user_id = v_uid AND rp.is_verified = TRUE
  ) AND v_user.status = 'active'
  INTO v_is_verified_rider;

  IF NOT v_is_verified_rider THEN
    IF length(btrim(COALESCE(p_id_card_photo_path, COALESCE(v_existing.id_card_photo_path, '')))) = 0
       AND COALESCE(v_existing.verification_status, '') IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'กรุณาถ่ายรูปบัตรประชาชน (กฎข้อ 15)';
    END IF;
    IF length(btrim(COALESCE(p_selfie_photo_path, COALESCE(v_existing.selfie_photo_path, '')))) = 0 THEN
      RAISE EXCEPTION 'กรุณาถ่ายรูปเซลฟี่ใบหน้าตรงโดยไม่ต้องถือบัตร (กฎข้อ 15)';
    END IF;
  END IF;

  -- Validate training certificate path strictly against caller's folder and real storage object
  IF v_cert_path IS NOT NULL THEN
    IF v_cert_path !~ ('^' || v_uid::text || '/community_training_cert_[^/]+$') THEN
      RAISE EXCEPTION 'ตำแหน่งไฟล์ใบรับรองการอบรมไม่ถูกต้อง';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM storage.objects so
      WHERE so.bucket_id = 'community-sos-media' AND so.name = v_cert_path
    ) THEN
      RAISE EXCEPTION 'ไม่พบไฟล์ใบรับรองการอบรมในระบบ กรุณาอัปโหลดใหม่';
    END IF;
  END IF;

  v_requires_cert := (v_is_rescue_kind OR p_category IN ('auto_emergency', 'ac_appliance', 'rescue_volunteer'));
  IF v_requires_cert AND COALESCE(v_cert_path, COALESCE(v_existing.training_cert_path, '')) = '' THEN
    RAISE EXCEPTION 'หมวดงานเฉพาะทางหรืออาสาสมัครกู้ชีพ ต้องแนบใบอบรมหรือหนังสือรับรองการทำงานที่เกี่ยวข้อง (กฎข้อ 10)';
  END IF;

  IF length(v_clean_nid) = 13 THEN
    v_nid_hash := encode(extensions.digest(convert_to(v_clean_nid, 'UTF8'), 'sha256'), 'hex');
  ELSE
    v_nid_hash := COALESCE(v_existing.national_id_hash, '');
  END IF;

  v_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_base_lng, p_base_lat), 4326)::extensions.geography;
  SELECT cp.display_name INTO v_nominee_name
  FROM public.community_providers cp
  WHERE cp.user_id <> v_uid
    AND cp.category = p_category
    AND cp.verification_status IN ('approved', 'pending')
    AND cp.is_online = TRUE
    AND cp.base_geog IS NOT NULL
    AND extensions.ST_DWithin(cp.base_geog, v_point, 200)
  LIMIT 1;
  v_nominee_conflict := (v_nominee_name IS NOT NULL);

  -- Never auto-approve rescue_volunteer/both or cert-required categories without explicit admin review
  v_was_approved_rescue := (
    v_has_existing
    AND v_existing.verification_status = 'approved'
    AND v_existing.provider_kind IN ('rescue_volunteer', 'both')
  );
  v_escalating_category := (
    v_requires_cert
    AND (
      NOT v_has_existing
      OR v_existing.verification_status IS DISTINCT FROM 'approved'
      OR (v_is_rescue_kind AND NOT v_was_approved_rescue)
      OR (p_category IS DISTINCT FROM v_existing.category)
    )
  );

  IF v_is_rescue_kind OR v_escalating_category THEN
    IF v_has_existing AND v_existing.verification_status = 'approved' AND v_was_approved_rescue AND p_category = v_existing.category THEN
      v_status := 'approved';
    ELSE
      v_status := 'pending';
    END IF;
  ELSIF v_is_verified_rider AND NOT v_has_existing AND NOT v_requires_cert THEN
    v_status := 'approved';
  ELSIF v_has_existing AND v_existing.verification_status = 'approved' THEN
    v_status := 'approved';
  ELSE
    v_status := 'pending';
  END IF;

  INSERT INTO public.community_providers (
    user_id, provider_kind, category, sub_skills, display_name, phone, bio,
    starting_rate_baht, rate_unit_label, province_code, district_code,
    base_address_text, base_lat, base_lng, base_geog,
    verification_status, reused_rider_kyc, national_id_hash,
    id_card_photo_path, selfie_photo_path, training_cert_path,
    no_deposit_pledge_accepted, nominee_flagged, nominee_flag_note,
    approved_at
  ) VALUES (
    v_uid, p_provider_kind, p_category, COALESCE(p_sub_skills, '{}'),
    btrim(p_display_name), btrim(COALESCE(NULLIF(p_phone, ''), v_user.phone)), COALESCE(p_bio, ''),
    p_starting_rate_baht, COALESCE(NULLIF(p_rate_unit_label, ''), 'งาน'),
    COALESCE(p_province_code, ''), COALESCE(p_district_code, ''),
    COALESCE(p_base_address_text, ''), p_base_lat, p_base_lng, v_point,
    v_status, v_is_verified_rider, NULLIF(v_nid_hash, ''),
    CASE WHEN v_status = 'approved' THEN NULL ELSE NULLIF(btrim(COALESCE(p_id_card_photo_path, '')), '') END,
    NULLIF(btrim(COALESCE(p_selfie_photo_path, '')), ''),
    v_cert_path,
    TRUE, v_nominee_conflict,
    CASE WHEN v_nominee_conflict THEN 'พบผู้ให้บริการหมวดเดียวกันในระยะต่ำกว่า 200 ม. (' || v_nominee_name || ')' ELSE NULL END,
    CASE WHEN v_status = 'approved' THEN NOW() ELSE NULL END
  )
  ON CONFLICT (user_id) DO UPDATE SET
    provider_kind = EXCLUDED.provider_kind,
    category = EXCLUDED.category,
    sub_skills = EXCLUDED.sub_skills,
    display_name = EXCLUDED.display_name,
    phone = EXCLUDED.phone,
    bio = EXCLUDED.bio,
    starting_rate_baht = EXCLUDED.starting_rate_baht,
    rate_unit_label = EXCLUDED.rate_unit_label,
    province_code = EXCLUDED.province_code,
    district_code = EXCLUDED.district_code,
    base_address_text = EXCLUDED.base_address_text,
    base_lat = EXCLUDED.base_lat,
    base_lng = EXCLUDED.base_lng,
    base_geog = EXCLUDED.base_geog,
    reused_rider_kyc = v_is_verified_rider OR community_providers.reused_rider_kyc,
    national_id_hash = COALESCE(NULLIF(v_nid_hash, ''), community_providers.national_id_hash),
    id_card_photo_path = CASE
      WHEN v_status = 'approved' THEN NULL
      ELSE COALESCE(NULLIF(btrim(COALESCE(p_id_card_photo_path, '')), ''), community_providers.id_card_photo_path)
    END,
    selfie_photo_path = COALESCE(NULLIF(btrim(COALESCE(p_selfie_photo_path, '')), ''), community_providers.selfie_photo_path),
    training_cert_path = COALESCE(v_cert_path, community_providers.training_cert_path),
    no_deposit_pledge_accepted = TRUE,
    nominee_flagged = v_nominee_conflict,
    nominee_flag_note = CASE WHEN v_nominee_conflict THEN 'พบผู้ให้บริการหมวดเดียวกันในระยะต่ำกว่า 200 ม. (' || v_nominee_name || ')' ELSE NULL END,
    verification_status = v_status,
    approved_at = CASE WHEN v_status = 'approved' THEN COALESCE(community_providers.approved_at, NOW()) ELSE NULL END
  RETURNING id INTO v_provider_id;

  RETURN jsonb_build_object(
    'provider_id', v_provider_id,
    'verification_status', v_status,
    'reused_rider_kyc', v_is_verified_rider,
    'nominee_flagged', v_nominee_conflict
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_community_submit_blind_review(
  p_agreement_id bigint,
  p_rating integer,
  p_review text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
  v_is_customer BOOLEAN := FALSE;
  v_is_provider BOOLEAN := FALSE;
  v_avg NUMERIC(3,2);
  v_cnt INTEGER;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN RAISE EXCEPTION 'กรุณาให้คะแนนระหว่าง 1 ถึง 5 ดาว'; END IF;

  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบข้อตกลงงาน'; END IF;

  v_is_customer := (v_ag.customer_id = v_uid);
  v_is_provider := (v_ag.provider_user_id = v_uid);
  IF NOT v_is_customer AND NOT v_is_provider THEN RAISE EXCEPTION 'คุณไม่มีสิทธิ์รีวิวข้อตกลงนี้'; END IF;

  IF v_is_customer THEN
    IF v_ag.status NOT IN ('work_submitted', 'reviewed') THEN
      RAISE EXCEPTION 'รีวิวได้หลังจากผู้ให้บริการส่งมอบงานแล้วเท่านั้น';
    END IF;
    IF v_ag.customer_reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'คุณได้ส่งรีวิวสำหรับงานนี้แล้ว'; END IF;
    UPDATE public.community_job_agreements
    SET customer_rating = p_rating, customer_review = COALESCE(p_review, ''),
        customer_reviewed_at = NOW(), status = 'reviewed', completed_at = COALESCE(completed_at, NOW())
    WHERE id = v_ag.id;

    SELECT ROUND(COALESCE(AVG(customer_rating), 5.0)::numeric, 2), COUNT(customer_rating)::int
      INTO v_avg, v_cnt
    FROM public.community_job_agreements WHERE provider_id = v_ag.provider_id AND customer_rating IS NOT NULL;

    UPDATE public.community_providers
    SET availability_status = 'available', rating_avg = COALESCE(v_avg, 5.00),
        rating_count = COALESCE(v_cnt, 0), completed_jobs_count = completed_jobs_count + 1
    WHERE id = v_ag.provider_id;
  ELSE
    IF v_ag.status NOT IN ('accepted_busy', 'work_submitted', 'reviewed') THEN
      RAISE EXCEPTION 'ไม่สามารถรีวิวลูกค้าในสถานะข้อตกลงปัจจุบันได้';
    END IF;
    IF v_ag.provider_reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'คุณได้ส่งรีวิวลูกค้าสำหรับงานนี้แล้ว'; END IF;
    UPDATE public.community_job_agreements
    SET provider_rating = p_rating, provider_review = COALESCE(p_review, ''), provider_reviewed_at = NOW()
    WHERE id = v_ag.id;
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'provider_released_available', v_is_customer);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_community_report_customer_no_show(
  p_agreement_id bigint,
  p_provider_lat double precision,
  p_provider_lng double precision,
  p_called_before_travel boolean,
  p_notes text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_ag RECORD;
  v_prov_point extensions.geography(Point, 4326);
  v_dist_m DOUBLE PRECISION;
  v_strike_count INTEGER;
  v_banned BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  IF p_called_before_travel IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ตามกติกาข้อ 25 ช่างต้องโทรยืนยันกับลูกค้าก่อนออกเดินทางและติดต่อไม่ได้หน้างานจึงแจ้งบันทึกเตือนได้';
  END IF;

  SELECT * INTO v_ag FROM public.community_job_agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND OR v_ag.provider_user_id <> v_uid THEN RAISE EXCEPTION 'ไม่พบข้อตกลงงานของช่างรายนี้'; END IF;

  IF v_ag.status IS DISTINCT FROM 'accepted_busy' THEN
    RAISE EXCEPTION 'แจ้งเตือนไม่รับสายได้เฉพาะงานที่กำลังดำเนินการ (accepted_busy) เท่านั้น';
  END IF;
  IF COALESCE(v_ag.provider_called_before_travel, FALSE) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'กรุณายืนยันการโทรติดต่อลูกค้าก่อนออกเดินทางในระบบรับงานก่อนแจ้งเตือนไม่รับสาย';
  END IF;
  IF v_ag.accepted_at IS NULL OR NOW() < v_ag.accepted_at + INTERVAL '10 minutes' THEN
    RAISE EXCEPTION 'กรุณารอและติดต่อลูกค้าอย่างน้อย 10 นาทีหลังรับงานก่อนแจ้งบันทึกเตือนไม่รับสาย (กฎข้อ 25)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.community_customer_strikes WHERE agreement_id = v_ag.id) THEN
    RAISE EXCEPTION 'ข้อตกลงงานนี้มีการบันทึกเตือนไม่รับสายไปแล้ว';
  END IF;

  v_prov_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_provider_lng, p_provider_lat), 4326)::extensions.geography;
  v_dist_m := COALESCE(extensions.ST_Distance(v_prov_point, v_ag.customer_geog), 0);

  IF v_dist_m > 300 THEN
    RAISE EXCEPTION 'พิกัด GPS ของคุณอยู่ห่างจุดนัดหมาย % เมตร (ต้องถึงหน้างานภายในระยะ 300 ม. ก่อนแจ้งเตือน)', ROUND(v_dist_m);
  END IF;

  INSERT INTO public.community_customer_strikes (
    customer_id, agreement_id, reported_by_provider_user_id,
    provider_lat, provider_lng, distance_to_customer_m, called_before_travel, notes
  ) VALUES (
    v_ag.customer_id, v_ag.id, v_uid,
    p_provider_lat, p_provider_lng, v_dist_m, TRUE, COALESCE(p_notes, '')
  );

  UPDATE public.community_job_agreements SET status = 'no_show_reported', completed_at = NOW() WHERE id = v_ag.id;
  UPDATE public.community_providers SET availability_status = 'available' WHERE id = v_ag.provider_id;

  SELECT COUNT(*)::int INTO v_strike_count
  FROM public.community_customer_strikes
  WHERE customer_id = v_ag.customer_id AND created_at >= NOW() - INTERVAL '90 days';

  IF v_strike_count >= 3 THEN
    v_banned := TRUE;
    INSERT INTO public.community_user_sanctions (
      user_id, sanction_type, reason, strike_count, banned_until, is_active, created_by
    ) VALUES (
      v_ag.customer_id, 'no_show_3m_ban',
      'ไม่รับสาย/ไม่ยกเลิกงานก่อนช่างเดินทางถึงหน้างานสะสมครบ 3 ครั้ง (แบนอัตโนมัติ 3 เดือน ตามกฎข้อ 25)',
      v_strike_count, NOW() + INTERVAL '3 months', TRUE, v_uid
    );
  END IF;

  INSERT INTO public.notifications (user_id, title, body)
  VALUES (
    v_ag.customer_id,
    CASE WHEN v_banned THEN 'บัญชีถูกระงับบริการชุมชน 3 เดือน' ELSE 'แจ้งเตือนกรณีไม่รับสาย/ยกเลิกช้า (' || v_strike_count || '/3)' END,
    CASE WHEN v_banned
      THEN 'คุณไม่รับสายช่างหน้างานครบ 3 ครั้ง ระบบระงับการใช้บริการชุมชน 3 เดือน'
      ELSE 'ช่างเดินทางถึงจุดนัดแล้วไม่สามารถติดต่อคุณได้ หากสะสมเกิน 3 ครั้งระบบจะแบนบริการชุมชน 3 เดือน'
    END
  );

  RETURN jsonb_build_object('strike_count', v_strike_count, 'banned_3_months', v_banned, 'distance_meters', ROUND(v_dist_m::numeric, 1));
END;
$function$;

-- -----------------------------------------------------------------------------
-- 4. Admin RBAC, SOS RBAC, app_settings, users.password_hash, Auth & Legacy RPC Grants
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_assert_admin_permission(p_permission text)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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
    AND COALESCE(ap.sub_role, '') <> 'investor'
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

CREATE OR REPLACE FUNCTION public.fn_admin_sos_oversight_list(p_status text DEFAULT NULL::text)
RETURNS TABLE(
  id bigint,
  incident_code text,
  reporter_user_id bigint,
  reporter_phone text,
  reporter_device_id text,
  incident_kind text,
  is_bystander boolean,
  is_silent_mode boolean,
  description text,
  photo_path text,
  vehicle_count_estimate integer,
  injured_count_estimate integer,
  address_text text,
  lat double precision,
  lng double precision,
  search_radius_meters integer,
  expanded_at timestamp with time zone,
  admin_alerted_timeout_at timestamp with time zone,
  ai_triage_status text,
  ai_severity text,
  ai_summary_th text,
  status text,
  responder_user_id bigint,
  accepted_at timestamp with time zone,
  arrived_at timestamp with time zone,
  resolved_at timestamp with time zone,
  response_seconds integer,
  legal_hold boolean,
  pdpa_expires_at timestamp with time zone,
  created_at timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('complaints.manage');

  RETURN QUERY
  SELECT
    s.id, s.incident_code, s.reporter_user_id, s.reporter_phone, s.reporter_device_id,
    s.incident_kind, s.is_bystander, s.is_silent_mode, s.description, s.photo_path,
    s.vehicle_count_estimate, s.injured_count_estimate, s.address_text, s.lat, s.lng,
    s.search_radius_meters, s.expanded_at, s.admin_alerted_timeout_at, s.ai_triage_status,
    s.ai_severity, s.ai_summary_th, s.status, s.responder_user_id, s.accepted_at,
    s.arrived_at, s.resolved_at, s.response_seconds, s.legal_hold, s.pdpa_expires_at,
    s.created_at
  FROM public.sos_incidents s
  WHERE (p_status IS NULL OR p_status = 'all' OR s.status = p_status)
  ORDER BY s.created_at DESC
  LIMIT 150;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_sos_responder_action(p_incident_id bigint, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT := public.fn_my_user_id();
  v_sos RECORD;
  v_is_volunteer BOOLEAN := FALSE;
  v_is_sos_admin BOOLEAN := FALSE;
  v_resp_sec INTEGER;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.community_providers cp
    WHERE cp.user_id = v_uid AND cp.verification_status = 'approved' AND cp.provider_kind IN ('rescue_volunteer', 'both')
  ) INTO v_is_volunteer;

  v_is_sos_admin := public.fn_is_admin() OR EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.admin_profiles ap ON ap.user_id = u.id
    WHERE u.id = v_uid
      AND u.auth_uid = auth.uid()
      AND u.role = 'admin'::public.user_role
      AND u.status = 'active'::public.user_status
      AND ap.is_active = true
      AND COALESCE(ap.sub_role, '') <> 'investor'
      AND COALESCE(ap.permissions->>'complaints.manage', 'false') = 'true'
  );

  IF NOT v_is_volunteer AND NOT v_is_sos_admin THEN
    RAISE EXCEPTION 'เฉพาะอาสาสมัครกู้ชีพที่ผ่านการอนุมัติหรือแอดมินฝ่ายร้องเรียนเท่านั้นที่ตอบรับเคส SOS ได้';
  END IF;

  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;

  IF p_action = 'accept' THEN
    IF v_sos.status <> 'open' THEN RAISE EXCEPTION 'เคสนี้ถูกรับงานหรือปิดไปแล้ว'; END IF;
    UPDATE public.sos_incidents SET status = 'accepted', responder_user_id = v_uid, accepted_at = NOW() WHERE id = v_sos.id;
  ELSIF p_action = 'arrive' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    v_resp_sec := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_sos.created_at)))::int);
    UPDATE public.sos_incidents SET status = 'arrived', arrived_at = NOW(), response_seconds = v_resp_sec WHERE id = v_sos.id;
  ELSIF p_action = 'resolve' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    UPDATE public.sos_incidents
    SET status = 'resolved', resolved_at = NOW(),
        response_seconds = COALESCE(response_seconds, GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_sos.created_at)))::int))
    WHERE id = v_sos.id;
  ELSIF p_action = 'false_alarm' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    UPDATE public.sos_incidents SET status = 'false_alarm', resolved_at = NOW(), legal_hold = TRUE WHERE id = v_sos.id;
  ELSE
    RAISE EXCEPTION 'คำสั่งไม่ถูกต้อง';
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'action', p_action);
END;
$function$;

-- Lock down app_settings SELECT strictly to whitelisted public keys or Super Admin
DROP POLICY IF EXISTS "auth_read_owner_bank_settings" ON public.app_settings;
DROP POLICY IF EXISTS "auth_read_whitelisted_app_settings" ON public.app_settings;
CREATE POLICY "auth_read_whitelisted_app_settings"
  ON public.app_settings
  FOR SELECT
  TO authenticated
  USING (
    (key)::text = ANY (ARRAY['platform_finance_settings_v1'::text, 'max_rider_jobs'::text, 'operational_zones'::text])
    OR public.fn_is_admin()
  );

-- Column-level lock on public.users (never expose password_hash to anon/authenticated)
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.users FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, phone, email, full_name, role, status, avatar_url, last_login_at, created_at, updated_at, auth_uid)
  ON public.users TO authenticated;
GRANT UPDATE (full_name, phone, email, avatar_url, updated_at)
  ON public.users TO authenticated;

-- Revoke legacy bypass food-order RPCs & trigger/anon grants
REVOKE ALL ON FUNCTION public.fn_place_order(bigint, bigint, jsonb, public.payment_method, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_place_order_with_plan(bigint, bigint, jsonb, public.payment_method, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_place_food_order_v2(bigint, bigint, jsonb, public.payment_method, text, text, numeric, numeric, text, text, text, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_place_food_order_v2(bigint, bigint, jsonb, public.payment_method, text, text, numeric, numeric, text, text, text, timestamp with time zone) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_my_profile() TO authenticated;
REVOKE ALL ON FUNCTION public.fn_log_dividend_audit() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_log_system_operating_expense_audit() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_touch_system_operating_expenses() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_validate_total_share_percent() FROM PUBLIC, anon, authenticated;

-- Harden fn_auth_login_v3: never leak role_mismatch/available_roles unless password actually matches an existing account
CREATE OR REPLACE FUNCTION public.fn_auth_login_v3(p_identifier text, p_password text, p_role text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_id_clean text := btrim(coalesce(p_identifier, ''));
  v_phone_digits text := CASE WHEN position('@' IN btrim(coalesce(p_identifier, ''))) = 0
                              THEN regexp_replace(btrim(coalesce(p_identifier, '')), '[^0-9]', '', 'g')
                              ELSE '' END;
  v_role_raw text := NULLIF(lower(btrim(coalesce(p_role, ''))), '');
  v_requested_role public.user_role := NULL;
  v_attempt_key text;
  v_user public.users%ROWTYPE;
  v_attempt public.auth_login_attempts%ROWTYPE;
  v_lock_mins int := 15;
  v_max_attempts int := 5;
  v_curr_failed int;
  v_locked_until timestamptz;
  v_other_roles text[];
  v_other_roles_th text;
  v_req_role_th text;
  v_available_roles text[];
BEGIN
  IF length(v_id_clean) = 0 OR p_password IS NULL OR length(p_password) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'กรุณาระบุอีเมล/เบอร์โทรศัพท์และรหัสผ่าน');
  END IF;

  IF v_role_raw IS NOT NULL THEN
    BEGIN
      v_requested_role := v_role_raw::public.user_role;
    EXCEPTION WHEN OTHERS THEN
      v_requested_role := NULL;
    END;
  END IF;

  v_attempt_key := lower(CASE WHEN length(v_phone_digits) >= 9 THEN v_phone_digits ELSE v_id_clean END)
                   || COALESCE(':' || v_requested_role::text, '');

  SELECT * INTO v_attempt FROM public.auth_login_attempts WHERE identifier = v_attempt_key;
  IF FOUND AND v_attempt.locked_until IS NOT NULL AND v_attempt.locked_until > now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'locked', true,
      'locked_until', v_attempt.locked_until,
      'error', 'บัญชีนี้ถูกระงับชั่วคราวเนื่องจากใส่รหัสผ่านผิดเกินกำหนด กรุณารอ 15 นาที'
    );
  END IF;

  IF v_requested_role IS NOT NULL THEN
    SELECT * INTO v_user
    FROM public.users u
    WHERE (
      u.phone = v_id_clean
      OR (length(v_phone_digits) >= 9 AND u.phone = v_phone_digits)
      OR lower(u.email) = lower(v_id_clean)
    )
    AND u.role = v_requested_role
    LIMIT 1;

    IF NOT FOUND THEN
      -- Only disclose available roles when caller proves knowledge of a valid matching password
      SELECT ARRAY(
        SELECT u2.role::text
        FROM public.users u2
        WHERE (
          u2.phone = v_id_clean
          OR (length(v_phone_digits) >= 9 AND u2.phone = v_phone_digits)
          OR lower(u2.email) = lower(v_id_clean)
        )
        AND u2.password_hash IS NOT NULL
        AND u2.password_hash <> ''
        AND u2.password_hash = extensions.crypt(p_password, u2.password_hash)
        ORDER BY u2.role
      ) INTO v_other_roles;

      IF array_length(v_other_roles, 1) > 0 THEN
        v_req_role_th := CASE v_requested_role::text
          WHEN 'customer' THEN 'ลูกค้า'
          WHEN 'merchant' THEN 'ร้านค้า'
          WHEN 'rider' THEN 'ไรเดอร์'
          WHEN 'admin' THEN 'แอดมิน'
          ELSE v_requested_role::text
        END;
        SELECT string_agg(
          CASE r
            WHEN 'customer' THEN 'ลูกค้า'
            WHEN 'merchant' THEN 'ร้านค้า'
            WHEN 'rider' THEN 'ไรเดอร์'
            WHEN 'admin' THEN 'แอดมิน'
            ELSE r
          END, ', '
        ) INTO v_other_roles_th
        FROM unnest(v_other_roles) AS r;

        RETURN jsonb_build_object(
          'ok', false,
          'role_mismatch', true,
          'available_roles', to_jsonb(v_other_roles),
          'error', 'ไม่พบบัญชีประเภท "' || v_req_role_th || '" สำหรับข้อมูลนี้ (บัญชีนี้ลงทะเบียนไว้สำหรับ: ' || v_other_roles_th || ') — กรุณาเลือกใช้งานให้ตรงแอป หรือสมัครใช้งาน "' || v_req_role_th || '" เพิ่มด้วยเบอร์เดิมได้ทันที'
        );
      END IF;
    END IF;
  ELSE
    SELECT * INTO v_user
    FROM public.users u
    WHERE (
      u.phone = v_id_clean
      OR (length(v_phone_digits) >= 9 AND u.phone = v_phone_digits)
      OR lower(u.email) = lower(v_id_clean)
    )
    ORDER BY
      CASE WHEN u.password_hash IS NOT NULL AND u.password_hash <> '' AND u.password_hash = extensions.crypt(p_password, u.password_hash) THEN 0 ELSE 1 END,
      u.id ASC
    LIMIT 1;
  END IF;

  IF NOT FOUND OR v_user.password_hash IS NULL OR v_user.password_hash = '' OR v_user.password_hash <> extensions.crypt(p_password, v_user.password_hash) THEN
    INSERT INTO public.auth_login_attempts (identifier, failed_count, first_failed_at, last_attempt_at, locked_until)
    VALUES (v_attempt_key, 1, now(), now(), NULL)
    ON CONFLICT (identifier) DO UPDATE SET
      failed_count = CASE
        WHEN public.auth_login_attempts.last_attempt_at < now() - interval '15 minutes' THEN 1
        ELSE public.auth_login_attempts.failed_count + 1
      END,
      last_attempt_at = now()
    RETURNING failed_count INTO v_curr_failed;

    IF v_curr_failed >= v_max_attempts THEN
      v_locked_until := now() + (v_lock_mins || ' minutes')::interval;
      UPDATE public.auth_login_attempts SET locked_until = v_locked_until WHERE identifier = v_attempt_key;
      RETURN jsonb_build_object(
        'ok', false,
        'locked', true,
        'locked_until', v_locked_until,
        'error', 'รหัสผ่านไม่ถูกต้อง บัญชีนี้ถูกระงับชั่วคราวเป็นเวลา 15 นาทีเพื่อความปลอดภัย'
      );
    END IF;

    RETURN jsonb_build_object(
      'ok', false,
      'locked', false,
      'remaining_attempts', v_max_attempts - v_curr_failed,
      'error', 'อีเมล/เบอร์โทรศัพท์ หรือรหัสผ่านไม่ถูกต้อง (เหลือโอกาสอีก ' || (v_max_attempts - v_curr_failed) || ' ครั้ง)'
    );
  END IF;

  IF v_user.status = 'suspended' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'บัญชีของคุณถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ');
  ELSIF v_user.status = 'banned' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'บัญชีของคุณถูกแบนถาวร');
  END IF;

  UPDATE public.auth_login_attempts
  SET failed_count = 0, locked_until = NULL, last_attempt_at = now()
  WHERE identifier = v_attempt_key;

  UPDATE public.users SET last_login_at = now() WHERE public.users.id = v_user.id;

  SELECT COALESCE(ARRAY(
    SELECT DISTINCT u3.role::text
    FROM public.users u3
    WHERE (v_user.phone ~ '^[0-9]{9,15}$' AND u3.phone = v_user.phone)
       OR u3.id = v_user.id
    ORDER BY u3.role::text
  ), ARRAY[v_user.role::text])
  INTO v_available_roles;

  RETURN jsonb_build_object(
    'ok', true,
    'available_roles', to_jsonb(v_available_roles),
    'user', jsonb_build_object(
      'id', v_user.id,
      'phone', v_user.phone,
      'email', v_user.email,
      'full_name', v_user.full_name,
      'role', v_user.role,
      'status', v_user.status,
      'created_at', v_user.created_at,
      'auth_uid', v_user.auth_uid,
      'avatar_url', v_user.avatar_url
    )
  );
END;
$function$;

-- Harden fn_register_profile: idempotently return existing row for auth.uid()
CREATE OR REPLACE FUNCTION public.fn_register_profile(
  p_phone character varying,
  p_full_name character varying,
  p_role public.user_role,
  p_email character varying DEFAULT NULL::character varying
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id BIGINT;
  v_status  public.user_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ไม่พบการเข้าสู่ระบบ';
  END IF;

  SELECT id INTO v_user_id FROM public.users WHERE auth_uid = auth.uid() LIMIT 1;
  IF FOUND THEN
    RETURN v_user_id;
  END IF;

  IF p_role = 'admin' THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้สมัครเป็นผู้ดูแลระบบ';
  END IF;

  v_status := CASE WHEN p_role = 'customer' THEN 'active' ELSE 'pending' END;

  INSERT INTO public.users (phone, email, password_hash, full_name, role, status, auth_uid)
  VALUES (p_phone, p_email, '', p_full_name, p_role, v_status, auth.uid())
  RETURNING id INTO v_user_id;

  IF p_role = 'customer' THEN
    INSERT INTO public.customer_profiles (user_id) VALUES (v_user_id)
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  RETURN v_user_id;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 5. Laundry Non-Negative Price Constraints & Trigger KYC-Lock Hardening
-- -----------------------------------------------------------------------------
UPDATE public.laundry_machine_tiers
SET wash_price = GREATEST(0, wash_price),
    dry_price = GREATEST(0, dry_price)
WHERE wash_price < 0 OR dry_price < 0;

UPDATE public.merchant_profiles
SET detergent_sachet_price = GREATEST(0, COALESCE(detergent_sachet_price, 0)),
    softener_sachet_price = GREATEST(0, COALESCE(softener_sachet_price, 0))
WHERE detergent_sachet_price < 0 OR softener_sachet_price < 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_laundry_machine_tiers_non_negative_price'
      AND conrelid = 'public.laundry_machine_tiers'::regclass
  ) THEN
    ALTER TABLE public.laundry_machine_tiers
      ADD CONSTRAINT chk_laundry_machine_tiers_non_negative_price
      CHECK (wash_price >= 0 AND dry_price >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_merchant_profiles_non_negative_sachet_price'
      AND conrelid = 'public.merchant_profiles'::regclass
  ) THEN
    ALTER TABLE public.merchant_profiles
      ADD CONSTRAINT chk_merchant_profiles_non_negative_sachet_price
      CHECK (COALESCE(detergent_sachet_price, 0) >= 0 AND COALESCE(softener_sachet_price, 0) >= 0);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_laundry_create_order(
  p_merchant_id bigint,
  p_customer_name text,
  p_customer_phone text,
  p_pickup_address text,
  p_pickup_lat numeric,
  p_pickup_lng numeric,
  p_estimated_weight_kg numeric,
  p_estimated_tier_code text,
  p_service_mode text,
  p_detergent_qty integer,
  p_softener_qty integer,
  p_basket_photo_url text,
  p_pocket_checked boolean,
  p_customer_note text DEFAULT NULL::text
)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_cust_status public.user_status;
  v_mp record;
  v_tier record;
  v_settings record;
  v_wash_price numeric(10,2);
  v_wash_min integer;
  v_dry_price numeric(10,2);
  v_dry_min integer;
  v_detergent_price numeric(10,2);
  v_softener_price numeric(10,2);
  v_distance_km numeric(8,2);
  v_safe_weight numeric(6,2);
  v_overweight_kg numeric(6,2);
  v_overweight_fee integer;
  v_base_leg_fee integer;
  v_leg1_fee numeric(10,2);
  v_leg2_fee numeric(10,2);
  v_sachet_total numeric(10,2);
  v_service_fee numeric(10,2);
  v_total numeric(10,2);
  v_merchant_payout numeric(10,2);
  v_order_no text;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนส่งคำสั่งซัก-อบผ้า' USING ERRCODE = '42501';
  END IF;

  SELECT status INTO v_cust_status FROM public.users WHERE id = v_uid;
  IF NOT FOUND OR v_cust_status <> 'active'::public.user_status THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(p_pocket_checked, false) = false THEN
    RAISE EXCEPTION 'กรุณายืนยันการตรวจกระเป๋าเสื้อและแยกผ้าสีตกก่อนส่งคำสั่งซัก' USING ERRCODE = '22023';
  END IF;
  IF btrim(COALESCE(p_basket_photo_url, '')) = '' THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปตะกร้าผ้าจริงก่อนส่งคำสั่งซัก' USING ERRCODE = '22023';
  END IF;
  IF p_estimated_weight_kg IS NULL OR p_estimated_weight_kg <= 0 OR p_estimated_weight_kg > 100 THEN
    RAISE EXCEPTION 'น้ำหนักผ้าประมาณการต้องอยู่ระหว่าง 0.5 ถึง 100 กก.' USING ERRCODE = '22023';
  END IF;
  IF p_service_mode NOT IN ('wash_dry', 'wash_dry_fold') THEN
    RAISE EXCEPTION 'รูปแบบบริการซัก-อบผ้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_detergent_qty, 0) < 0 OR COALESCE(p_detergent_qty, 0) > 10
     OR COALESCE(p_softener_qty, 0) < 0 OR COALESCE(p_softener_qty, 0) > 10 THEN
    RAISE EXCEPTION 'จำนวนซองน้ำยาต้องอยู่ระหว่าง 0 ถึง 10 ซอง' USING ERRCODE = '22023';
  END IF;

  SELECT
    mp.user_id,
    mp.shop_name,
    mp.address_text,
    COALESCE(ls.lat, mp.lat) AS eff_lat,
    COALESCE(ls.lng, mp.lng) AS eff_lng,
    mp.laundromat_spot_id,
    GREATEST(0, COALESCE(mp.detergent_sachet_price, 5)) AS detergent_sachet_price,
    GREATEST(0, COALESCE(mp.softener_sachet_price, 5)) AS softener_sachet_price,
    COALESCE(mp.laundry_supports_fold, true) AS laundry_supports_fold
  INTO v_mp
  FROM public.merchant_profiles mp
  JOIN public.users u ON u.id = mp.user_id
  LEFT JOIN public.laundromat_spots ls ON ls.id = mp.laundromat_spot_id
  WHERE mp.user_id = p_merchant_id
    AND u.status = 'active'::public.user_status
    AND mp.is_verified = true
    AND mp.is_open = true
    AND mp.business_type = 'laundry';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'พาร์ทเนอร์รับซักนี้ยังไม่เปิดรับงานหรือยังไม่ผ่านการยืนยัน KYC' USING ERRCODE = '23514';
  END IF;

  IF p_service_mode = 'wash_dry_fold' AND NOT v_mp.laundry_supports_fold THEN
    RAISE EXCEPTION 'พาร์ทเนอร์นี้ยังไม่เปิดบริการพับผ้า กรุณาเลือกซัก-อบมาตรฐาน' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_tier
  FROM public.laundry_machine_tiers t
  WHERE t.merchant_id = p_merchant_id
    AND t.tier_code = p_estimated_tier_code
    AND t.is_active = true
  LIMIT 1;

  IF FOUND THEN
    v_wash_price := GREATEST(0, COALESCE(v_tier.wash_price, 0));
    v_wash_min := GREATEST(5, v_tier.wash_duration_min);
    v_dry_price := GREATEST(0, COALESCE(v_tier.dry_price, 0));
    v_dry_min := GREATEST(5, v_tier.dry_duration_min);
  ELSE
    CASE p_estimated_tier_code
      WHEN '9kg' THEN v_wash_price := 40; v_wash_min := 25; v_dry_price := 30; v_dry_min := 25;
      WHEN '18kg' THEN v_wash_price := 60; v_wash_min := 35; v_dry_price := 50; v_dry_min := 35;
      WHEN '20kg' THEN v_wash_price := 70; v_wash_min := 35; v_dry_price := 50; v_dry_min := 40;
      ELSE v_wash_price := 50; v_wash_min := 30; v_dry_price := 40; v_dry_min := 30;
    END CASE;
  END IF;

  v_detergent_price := GREATEST(0, COALESCE(v_mp.detergent_sachet_price, 0));
  v_softener_price := GREATEST(0, COALESCE(v_mp.softener_sachet_price, 0));

  SELECT * INTO v_settings FROM public.fn_laundry_platform_settings();

  v_distance_km := public.fn_laundry_haversine_km(v_mp.eff_lat, v_mp.eff_lng, p_pickup_lat, p_pickup_lng);
  v_safe_weight := ROUND(p_estimated_weight_kg, 2);
  v_overweight_kg := CASE WHEN v_safe_weight > 20 THEN CEIL(v_safe_weight - 20) ELSE 0 END;
  v_overweight_fee := (v_overweight_kg * v_settings.overweight_per_kg)::integer;
  v_base_leg_fee := public.fn_laundry_calc_food_delivery_fee(v_distance_km);
  v_leg1_fee := v_base_leg_fee + v_overweight_fee;
  v_leg2_fee := v_base_leg_fee + v_overweight_fee;

  v_sachet_total := ROUND(
    (COALESCE(p_detergent_qty, 0) * v_detergent_price) +
    (COALESCE(p_softener_qty, 0) * v_softener_price),
    2
  );
  v_service_fee := CASE
    WHEN p_service_mode = 'wash_dry_fold' THEN GREATEST(0, v_settings.wash_dry_fold_fee)
    ELSE GREATEST(0, v_settings.wash_dry_fee)
  END;

  v_total := ROUND(v_wash_price + v_dry_price + v_sachet_total + v_service_fee + v_leg1_fee + v_leg2_fee + v_settings.platform_fee, 2);
  IF v_total < (v_leg1_fee + v_leg2_fee + v_settings.platform_fee) THEN
    RAISE EXCEPTION 'ยอดค่าบริการซัก-อบผ้าไม่ถูกต้อง (ต่ำกว่าค่าส่งและค่าระบบ)' USING ERRCODE = '22023';
  END IF;
  v_merchant_payout := GREATEST(0, ROUND(v_wash_price + v_dry_price + v_sachet_total + v_service_fee - v_settings.platform_fee, 2));

  v_order_no := 'LD-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' ||
    lpad((floor(random() * 9000 + 1000))::integer::text, 4, '0') ||
    upper(substr(md5(clock_timestamp()::text || v_uid::text), 1, 2));

  INSERT INTO public.laundry_orders (
    order_no, customer_id, merchant_id, laundromat_spot_id, status,
    customer_name, customer_phone, pickup_address, pickup_lat, pickup_lng,
    shop_name, shop_address, shop_lat, shop_lng, distance_km,
    estimated_weight_kg, estimated_tier_code, service_mode,
    detergent_qty, softener_qty, detergent_unit_price, softener_unit_price,
    wash_coin_fee, dry_coin_fee, sachet_total, service_fee, overweight_kg,
    leg1_delivery_fee, leg2_delivery_fee, customer_platform_fee, merchant_platform_fee,
    total_amount, merchant_payout, payment_method, payment_status,
    wash_duration_min, dry_duration_min, basket_photo_url, pocket_checked,
    leg1_status, leg2_status, customer_note
  ) VALUES (
    v_order_no, v_uid, p_merchant_id, v_mp.laundromat_spot_id, 'pending_washer',
    COALESCE(btrim(p_customer_name), 'ลูกค้า DUMRI'), COALESCE(btrim(p_customer_phone), ''),
    COALESCE(NULLIF(btrim(p_pickup_address), ''), 'ที่อยู่ลูกค้า'), p_pickup_lat, p_pickup_lng,
    COALESCE(v_mp.shop_name, 'บริการรับซัก-อบผ้า'), COALESCE(v_mp.address_text, ''),
    v_mp.eff_lat, v_mp.eff_lng, v_distance_km,
    v_safe_weight, p_estimated_tier_code, p_service_mode,
    COALESCE(p_detergent_qty, 0), COALESCE(p_softener_qty, 0), v_detergent_price, v_softener_price,
    v_wash_price, v_dry_price, v_sachet_total, v_service_fee, v_overweight_kg,
    v_leg1_fee, v_leg2_fee, v_settings.platform_fee, v_settings.platform_fee,
    v_total, v_merchant_payout, 'promptpay', 'awaiting_inspection',
    v_wash_min, v_dry_min, btrim(p_basket_photo_url), true,
    'waiting', 'waiting', NULLIF(btrim(COALESCE(p_customer_note, '')), '')
  )
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    v_out.id, 'pending_washer', v_uid, 'customer',
    'ลูกค้าส่งคำสั่งซัก-อบผ้า (~' || v_safe_weight::text || ' กก.) พร้อมรูปตะกร้า',
    v_out.basket_photo_url
  );

  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_laundry_merchant_request_qr(
  p_order_id bigint,
  p_actual_weight_kg numeric,
  p_actual_tier_code text
)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_lo public.laundry_orders%ROWTYPE;
  v_tier record;
  v_settings record;
  v_wash_price numeric(10,2);
  v_wash_min integer;
  v_dry_price numeric(10,2);
  v_dry_min integer;
  v_safe_weight numeric(6,2);
  v_overweight_kg numeric(6,2);
  v_overweight_fee integer;
  v_base_leg_fee integer;
  v_leg1_fee numeric(10,2);
  v_leg2_fee numeric(10,2);
  v_total numeric(10,2);
  v_merchant_payout numeric(10,2);
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' USING ERRCODE = '42501';
  END IF;
  IF p_actual_weight_kg IS NULL OR p_actual_weight_kg <= 0 OR p_actual_weight_kg > 100 THEN
    RAISE EXCEPTION 'น้ำหนักผ้าจริงต้องอยู่ระหว่าง 0.5 ถึง 100 กก.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_lo.merchant_id <> v_uid THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซักผ้าสำหรับพาร์ทเนอร์นี้' USING ERRCODE = '42501';
  END IF;

  IF v_lo.status <> 'received_inspecting_payment'
     OR v_lo.payment_status NOT IN ('awaiting_inspection', 'awaiting_qr_payment')
     OR v_lo.slip_verify_status = 'pending_admin' THEN
    RAISE EXCEPTION 'ไม่สามารถแก้ไขขนาดถังได้หลังลูกค้าแนบสลิปหรือชำระเงินแล้ว' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_tier
  FROM public.laundry_machine_tiers t
  WHERE t.merchant_id = v_uid
    AND t.tier_code = p_actual_tier_code
    AND t.is_active = true
  LIMIT 1;

  IF FOUND THEN
    v_wash_price := GREATEST(0, COALESCE(v_tier.wash_price, 0));
    v_wash_min := GREATEST(5, v_tier.wash_duration_min);
    v_dry_price := GREATEST(0, COALESCE(v_tier.dry_price, 0));
    v_dry_min := GREATEST(5, v_tier.dry_duration_min);
  ELSE
    CASE p_actual_tier_code
      WHEN '9kg' THEN v_wash_price := 40; v_wash_min := 25; v_dry_price := 30; v_dry_min := 25;
      WHEN '18kg' THEN v_wash_price := 60; v_wash_min := 35; v_dry_price := 50; v_dry_min := 35;
      WHEN '20kg' THEN v_wash_price := 70; v_wash_min := 35; v_dry_price := 50; v_dry_min := 40;
      ELSE v_wash_price := 50; v_wash_min := 30; v_dry_price := 40; v_dry_min := 30;
    END CASE;
  END IF;

  SELECT * INTO v_settings FROM public.fn_laundry_platform_settings();

  v_safe_weight := ROUND(p_actual_weight_kg, 2);
  v_overweight_kg := CASE WHEN v_safe_weight > 20 THEN CEIL(v_safe_weight - 20) ELSE 0 END;
  v_overweight_fee := (v_overweight_kg * v_settings.overweight_per_kg)::integer;
  v_base_leg_fee := public.fn_laundry_calc_food_delivery_fee(v_lo.distance_km);
  v_leg1_fee := v_base_leg_fee + v_overweight_fee;
  v_leg2_fee := v_base_leg_fee + v_overweight_fee;

  v_total := ROUND(
    v_wash_price + v_dry_price
    + GREATEST(0, COALESCE(v_lo.sachet_total, 0))
    + GREATEST(0, COALESCE(v_lo.service_fee, 20))
    + v_leg1_fee + v_leg2_fee
    + GREATEST(0, COALESCE(v_lo.customer_platform_fee, 2)),
    2
  );
  IF v_total < (v_leg1_fee + v_leg2_fee + GREATEST(0, COALESCE(v_lo.customer_platform_fee, 2))) THEN
    RAISE EXCEPTION 'ยอดค่าบริการซัก-อบผ้าไม่ถูกต้อง (ต่ำกว่าค่าส่งและค่าระบบ)' USING ERRCODE = '22023';
  END IF;
  v_merchant_payout := GREATEST(
    0,
    ROUND(v_wash_price + v_dry_price + GREATEST(0, COALESCE(v_lo.sachet_total, 0)) + GREATEST(0, COALESCE(v_lo.service_fee, 20)) - GREATEST(0, COALESCE(v_lo.merchant_platform_fee, 2)), 2)
  );

  UPDATE public.laundry_orders
  SET
    actual_weight_kg = v_safe_weight,
    actual_tier_code = p_actual_tier_code,
    wash_coin_fee = v_wash_price,
    dry_coin_fee = v_dry_price,
    wash_duration_min = v_wash_min,
    dry_duration_min = v_dry_min,
    overweight_kg = v_overweight_kg,
    leg1_delivery_fee = v_leg1_fee,
    leg2_delivery_fee = v_leg2_fee,
    total_amount = v_total,
    merchant_payout = v_merchant_payout,
    payment_status = 'awaiting_qr_payment',
    slip_verify_status = 'none',
    slip_reject_reason = NULL,
    qr_requested_at = now(),
    updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note
  ) VALUES (
    p_order_id, 'received_inspecting_payment', v_uid, 'merchant',
    'ตรวจน้ำหนักจริง ' || v_safe_weight::text || ' กก. (ถัง ' || p_actual_tier_code || ') ยอดสุทธิ ฿' || v_total::text || ' ส่ง PromptPay QR ให้ลูกค้าแล้ว'
  );

  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_guard_merchant_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_role public.user_role;
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF TG_OP = 'INSERT' THEN
        SELECT role INTO v_user_role FROM public.users WHERE id = NEW.user_id;
        IF v_user_role IS DISTINCT FROM 'merchant'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: only merchant accounts can create merchant profiles' USING ERRCODE = '42501';
        END IF;
        NEW.is_verified := false;
        NEW.is_open := false;
        NEW.approved_by := NULL;
        NEW.approved_at := NULL;
        NEW.gp_tier_id := NULL;
        NEW.rating_avg := 0;
        NEW.rating_count := 0;
      ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.is_verified IS DISTINCT FROM OLD.is_verified
           OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
           OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
           OR NEW.gp_tier_id IS DISTINCT FROM OLD.gp_tier_id
           OR NEW.rating_avg IS DISTINCT FROM OLD.rating_avg
           OR NEW.rating_count IS DISTINCT FROM OLD.rating_count THEN
          RAISE EXCEPTION 'forbidden: merchant verification and rating fields are admin-managed'
            USING ERRCODE = '42501';
        END IF;
        IF OLD.is_verified = true AND (
           NEW.bank_name IS DISTINCT FROM OLD.bank_name
           OR NEW.bank_account IS DISTINCT FROM OLD.bank_account
           OR NEW.bank_account_name IS DISTINCT FROM OLD.bank_account_name
           OR NEW.national_id IS DISTINCT FROM OLD.national_id
           OR NEW.id_card_photo_url IS DISTINCT FROM OLD.id_card_photo_url
           OR NEW.passbook_photo_url IS DISTINCT FROM OLD.passbook_photo_url
           OR NEW.tax_id IS DISTINCT FROM OLD.tax_id
        ) THEN
          RAISE EXCEPTION 'forbidden: verified merchant bank and KYC details require admin approval'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.is_open = true AND OLD.is_verified IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'forbidden: unverified merchant cannot open storefront'
            USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_guard_rider_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_role public.user_role;
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF TG_OP = 'INSERT' THEN
        SELECT role INTO v_user_role FROM public.users WHERE id = NEW.user_id;
        IF v_user_role IS DISTINCT FROM 'rider'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: only rider accounts can create rider profiles' USING ERRCODE = '42501';
        END IF;
        NEW.is_verified := false;
        NEW.is_online := false;
        NEW.approved_by := NULL;
        NEW.approved_at := NULL;
        NEW.rating_avg := 0;
        NEW.rating_count := 0;
        NEW.completed_jobs := 0;
        NEW.total_earned := 0;
      ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.is_verified IS DISTINCT FROM OLD.is_verified
           OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
           OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
           OR NEW.rating_avg IS DISTINCT FROM OLD.rating_avg
           OR NEW.rating_count IS DISTINCT FROM OLD.rating_count
           OR NEW.completed_jobs IS DISTINCT FROM OLD.completed_jobs
           OR NEW.total_earned IS DISTINCT FROM OLD.total_earned THEN
          RAISE EXCEPTION 'forbidden: rider verification, earnings, and rating fields are system-managed'
            USING ERRCODE = '42501';
        END IF;
        IF OLD.is_verified = true AND (
           NEW.bank_name IS DISTINCT FROM OLD.bank_name
           OR NEW.bank_account IS DISTINCT FROM OLD.bank_account
           OR NEW.bank_account_name IS DISTINCT FROM OLD.bank_account_name
           OR NEW.national_id IS DISTINCT FROM OLD.national_id
           OR NEW.id_card IS DISTINCT FROM OLD.id_card
           OR NEW.license_no IS DISTINCT FROM OLD.license_no
           OR NEW.vehicle_plate IS DISTINCT FROM OLD.vehicle_plate
           OR NEW.motorcycle_plate IS DISTINCT FROM OLD.motorcycle_plate
           OR NEW.car_plate IS DISTINCT FROM OLD.car_plate
           OR NEW.motorcycle_license_no IS DISTINCT FROM OLD.motorcycle_license_no
           OR NEW.car_license_no IS DISTINCT FROM OLD.car_license_no
           OR NEW.id_card_photo_url IS DISTINCT FROM OLD.id_card_photo_url
           OR NEW.driver_license_photo_url IS DISTINCT FROM OLD.driver_license_photo_url
           OR NEW.passbook_photo_url IS DISTINCT FROM OLD.passbook_photo_url
        ) THEN
          RAISE EXCEPTION 'forbidden: verified rider KYC and bank details require admin approval'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.is_online = true AND OLD.is_verified IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'forbidden: unverified rider cannot go online'
            USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 6. Fix Scheduled Pre-Order Checkout Trigger & Self-Pickup / Rider Delivery Trigger
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_guard_order_checkout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_merchant_status public.user_status;
  v_verified BOOLEAN;
  v_open BOOLEAN;
  v_service TEXT := COALESCE(NEW.service_type, 'food');
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_service = 'food' THEN
      SELECT u.status, mp.is_verified, mp.is_open
        INTO v_merchant_status, v_verified, v_open
      FROM public.users u
      JOIN public.merchant_profiles mp ON mp.user_id = u.id
      WHERE u.id = NEW.merchant_id;

      IF NOT FOUND OR v_merchant_status IS DISTINCT FROM 'active'::public.user_status
         OR v_verified IS DISTINCT FROM true
         OR (v_open IS DISTINCT FROM true AND COALESCE(NEW.is_scheduled, false) = false) THEN
        RAISE EXCEPTION 'ร้านค้านี้ยังไม่พร้อมรับออเดอร์' USING ERRCODE = '23514';
      END IF;
    END IF;

    IF v_service <> 'ride'
       AND NEW.payment_method = 'cash'::public.payment_method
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
    ELSIF NEW.status = 'delivering'::public.order_status AND OLD.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status) THEN
      NEW.picked_up_at := COALESCE(NEW.picked_up_at, now());
    ELSIF NEW.status = 'delivered'::public.order_status THEN
      IF COALESCE(NEW.delivery_mode, OLD.delivery_mode, 'delivery') = 'pickup' THEN
        IF OLD.status <> 'ready_for_pickup'::public.order_status THEN
          RAISE EXCEPTION 'ลูกค้ารับอาหารได้เมื่อสถานะพร้อมรับเท่านั้น' USING ERRCODE = '23514';
        END IF;
      ELSIF OLD.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
        RAISE EXCEPTION 'ต้องรับของหรือเริ่มจัดส่งก่อนจึงจะยืนยันส่งสำเร็จได้' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 7. Participant-Only Live Order Chat Table (Customer <-> Merchant <-> Rider)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_chat_messages (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  sender_user_id BIGINT NOT NULL REFERENCES public.users(id),
  sender_role TEXT NOT NULL CHECK (sender_role IN ('customer', 'rider', 'merchant', 'system')),
  sender_name TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_chat_messages_order_created
  ON public.order_chat_messages (order_id, created_at ASC);

ALTER TABLE public.order_chat_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "order_chat_select_participants" ON public.order_chat_messages;
CREATE POLICY "order_chat_select_participants"
  ON public.order_chat_messages
  FOR SELECT
  TO authenticated
  USING (
    public.fn_is_admin()
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_chat_messages.order_id
        AND public.fn_my_user_id() IN (o.customer_id, o.merchant_id, o.rider_id)
    )
  );

DROP POLICY IF EXISTS "order_chat_insert_participants" ON public.order_chat_messages;
CREATE POLICY "order_chat_insert_participants"
  ON public.order_chat_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    sender_user_id = public.fn_my_user_id()
    AND EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_chat_messages.order_id
        AND (
          (sender_role = 'customer' AND o.customer_id = public.fn_my_user_id())
          OR (sender_role = 'merchant' AND o.merchant_id = public.fn_my_user_id())
          OR (sender_role = 'rider' AND o.rider_id = public.fn_my_user_id())
        )
    )
  );

DROP POLICY IF EXISTS "order_chat_mark_read_participants" ON public.order_chat_messages;
CREATE POLICY "order_chat_mark_read_participants"
  ON public.order_chat_messages
  FOR UPDATE
  TO authenticated
  USING (
    sender_user_id <> public.fn_my_user_id()
    AND EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_chat_messages.order_id
        AND public.fn_my_user_id() IN (o.customer_id, o.merchant_id, o.rider_id)
    )
  )
  WITH CHECK (
    sender_user_id <> public.fn_my_user_id()
    AND EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_chat_messages.order_id
        AND public.fn_my_user_id() IN (o.customer_id, o.merchant_id, o.rider_id)
    )
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.order_chat_messages;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;
