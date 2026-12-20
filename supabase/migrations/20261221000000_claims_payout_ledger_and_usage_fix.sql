-- ============================================================================
-- DUMRI v7.11: Claims Payout Auto-Wallet & Accounting Ledger + Accurate 3-App Usage Counts
-- ============================================================================
-- 1. Create public.platform_claim_payouts (+ RLS, unique partial guard against double no-show payout)
-- 2. Expand platform_financial_ledger.entry_type CHECK to allow 'claim_payout' (amount stored > 0 per existing table constraint)
-- 3. Update fn_compute_rider_earnings_summary & fn_get_t_plus_one_summary to automatically credit
--    real rider & merchant withdrawable balances from credited platform_claim_payouts
-- 4. Create fn_rider_complete_no_show_return (Rule #26 server-authoritative return + wallet credit + ledger debit)
-- 5. Create fn_admin_record_claim_payout (admin complaint/problem-order payout + wallet credit + ledger debit)
-- 6. Create fn_admin_claims_report (daily / monthly / yearly claims vs gross revenue reconciliation)
-- 7. Update fn_admin_accounting_report & fn_get_investor_realtime_dashboard to deduct absorbed claim losses
-- 8. Update fn_record_app_usage_ping & fn_get_app_usage_report to count ONLY active & verified partners
--    (plus clean up historical unverified/pending pings in app_usage_daily_active)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Expand platform_financial_ledger entry_type CHECK cleanly
-- ----------------------------------------------------------------------------
ALTER TABLE public.platform_financial_ledger
  DROP CONSTRAINT IF EXISTS platform_financial_ledger_entry_type_check;

ALTER TABLE public.platform_financial_ledger
  ADD CONSTRAINT platform_financial_ledger_entry_type_check
  CHECK (entry_type = ANY (ARRAY[
    'gp_allocation'::text,
    'gp_reversal'::text,
    'allocation_adjustment'::text,
    'claim_payout'::text
  ]));

-- ----------------------------------------------------------------------------
-- 2. Create public.platform_claim_payouts
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_claim_payouts (
  id BIGSERIAL PRIMARY KEY,
  claim_code TEXT UNIQUE NOT NULL,
  claim_date DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Bangkok')::date),
  order_id BIGINT REFERENCES public.orders(id) ON DELETE SET NULL,
  order_no TEXT,
  complaint_id BIGINT REFERENCES public.complaints(id) ON DELETE SET NULL,
  claim_type TEXT NOT NULL CHECK (claim_type IN (
    'no_show_return_shop',
    'wrong_or_damaged_food',
    'rider_fault_comp',
    'merchant_fault_comp',
    'platform_goodwill',
    'mart_fraud_comp',
    'other_claim'
  )),
  fault_party TEXT NOT NULL DEFAULT 'customer' CHECK (fault_party IN (
    'customer',
    'merchant',
    'rider',
    'platform',
    'shared'
  )),
  payment_collected_by_platform NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (payment_collected_by_platform >= 0),
  rider_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  rider_delivery_fee_comp NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (rider_delivery_fee_comp >= 0),
  rider_food_reimbursement NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (rider_food_reimbursement >= 0),
  merchant_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  merchant_food_payout_comp NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (merchant_food_payout_comp >= 0),
  customer_refund_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (customer_refund_amount >= 0),
  total_claim_payout NUMERIC(12,2) GENERATED ALWAYS AS (
    ROUND(rider_delivery_fee_comp + rider_food_reimbursement + merchant_food_payout_comp + customer_refund_amount, 2)
  ) STORED,
  platform_net_impact NUMERIC(12,2) GENERATED ALWAYS AS (
    ROUND(payment_collected_by_platform - (rider_delivery_fee_comp + rider_food_reimbursement + merchant_food_payout_comp + customer_refund_amount), 2)
  ) STORED,
  evidence_photo_url TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'credited' CHECK (status IN ('credited', 'reversed')),
  created_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_claim_payouts_date
  ON public.platform_claim_payouts (claim_date DESC, status);

CREATE INDEX IF NOT EXISTS idx_platform_claim_payouts_rider
  ON public.platform_claim_payouts (rider_id, status)
  WHERE rider_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_platform_claim_payouts_merchant
  ON public.platform_claim_payouts (merchant_id, status)
  WHERE merchant_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_claim_order_noshow
  ON public.platform_claim_payouts (order_id, claim_type)
  WHERE order_id IS NOT NULL AND claim_type = 'no_show_return_shop' AND status = 'credited';

ALTER TABLE public.platform_claim_payouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pcp_select_admin_or_partner ON public.platform_claim_payouts;
CREATE POLICY pcp_select_admin_or_partner
  ON public.platform_claim_payouts
  FOR SELECT
  TO authenticated
  USING (
    public.fn_is_admin()
    OR public.fn_has_admin_permission('finance.read')
    OR public.fn_has_admin_permission('complaints.manage')
    OR rider_id = public.fn_my_user_id()
    OR merchant_id = public.fn_my_user_id()
  );

REVOKE INSERT, UPDATE, DELETE ON public.platform_claim_payouts FROM anon, authenticated;
GRANT SELECT ON public.platform_claim_payouts TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Automatic Wallet Credit Integration (T+1 Earnings Wallet)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_compute_rider_earnings_summary(p_rider_id bigint)
 RETURNS TABLE(
   total_balance numeric,
   withdrawable_amount numeric,
   locked_today_amount numeric,
   today_order_count integer,
   bangkok_cutoff_at timestamp with time zone
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
  v_orders_promptpay numeric(14,2) := 0;
  v_orders_bonus numeric(14,2) := 0;
  v_laundry_leg1 numeric(14,2) := 0;
  v_laundry_leg2 numeric(14,2) := 0;
  v_claim_total numeric(14,2) := 0;
  v_total_gross numeric(14,2) := 0;
  v_already_withdrawn numeric(14,2) := 0;
  v_today_orders_promptpay numeric(14,2) := 0;
  v_today_orders_count integer := 0;
  v_today_laundry_leg1 numeric(14,2) := 0;
  v_today_laundry_leg1_count integer := 0;
  v_today_laundry_leg2 numeric(14,2) := 0;
  v_today_laundry_leg2_count integer := 0;
  v_today_claim_total numeric(14,2) := 0;
  v_today_claim_count integer := 0;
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

  -- Credited claim payouts (delivery fee comp + food cost reimbursement)
  SELECT
    COALESCE(SUM(cp.rider_delivery_fee_comp + cp.rider_food_reimbursement), 0),
    COALESCE(SUM(CASE
      WHEN cp.created_at >= v_today_start
      THEN cp.rider_delivery_fee_comp + cp.rider_food_reimbursement
      ELSE 0
    END), 0),
    COUNT(*) FILTER (
      WHERE cp.created_at >= v_today_start
        AND (cp.rider_delivery_fee_comp + cp.rider_food_reimbursement) > 0
    )::integer
  INTO v_claim_total, v_today_claim_total, v_today_claim_count
  FROM public.platform_claim_payouts cp
  WHERE cp.rider_id = p_rider_id
    AND cp.status = 'credited';

  SELECT COALESCE(SUM(w.amount), 0)
  INTO v_already_withdrawn
  FROM public.withdrawal_requests w
  WHERE w.requester_type = 'rider'
    AND w.requester_id = p_rider_id
    AND w.status IN ('pending', 'completed');

  v_total_gross := ROUND(v_orders_promptpay + v_orders_bonus + v_laundry_leg1 + v_laundry_leg2 + v_claim_total, 2);
  v_total_balance := GREATEST(0, ROUND(v_total_gross - v_already_withdrawn, 2));
  v_today_unsettled := GREATEST(
    0,
    ROUND(
      v_today_orders_promptpay
      + GREATEST(0, v_orders_bonus - v_today_bonus_before)
      + v_today_laundry_leg1
      + v_today_laundry_leg2
      + v_today_claim_total,
      2
    )
  );
  v_withdrawable := GREATEST(0, ROUND(v_total_balance - v_today_unsettled, 2));
  v_locked := GREATEST(0, ROUND(v_total_balance - v_withdrawable, 2));

  RETURN QUERY SELECT
    v_total_balance,
    v_withdrawable,
    v_locked,
    (v_today_orders_count + v_today_laundry_leg1_count + v_today_laundry_leg2_count + v_today_claim_count)::integer,
    v_today_start;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_get_t_plus_one_summary(p_requester_type text, p_requester_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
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
  v_claim_total numeric := 0;
  v_today_claim numeric := 0;
  v_today_claim_count integer := 0;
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
    SELECT
      COALESCE(SUM(cp.merchant_food_payout_comp), 0),
      COALESCE(SUM(CASE WHEN cp.created_at >= v_today_start THEN cp.merchant_food_payout_comp ELSE 0 END), 0),
      COUNT(*) FILTER (WHERE cp.created_at >= v_today_start AND cp.merchant_food_payout_comp > 0)::integer
    INTO v_claim_total, v_today_claim, v_today_claim_count
    FROM public.platform_claim_payouts cp
    WHERE cp.merchant_id = v_target_id
      AND cp.status = 'credited';

    SELECT GREATEST(0, COALESCE(
      (SELECT SUM(o.merchant_payout)
       FROM public.orders o
       WHERE o.merchant_id = v_target_id
         AND o.status = 'delivered'::public.order_status
         AND o.payment_method <> 'cash'::public.payment_method
         AND o.payment_status = 'paid'::public.payment_status),
      0
    ) + v_claim_total - COALESCE(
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

    v_today_unsettled := GREATEST(0, ROUND(COALESCE(v_today_unsettled, 0) + v_today_claim, 2));
    v_today_count := COALESCE(v_today_count, 0) + COALESCE(v_today_claim_count, 0);
    v_total_balance := GREATEST(0, ROUND(COALESCE(v_total_balance, 0), 2));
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

-- ----------------------------------------------------------------------------
-- 4. RPC: Rider completes Rule #26 customer no-show return to shop
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_complete_no_show_return(
  p_order_id bigint,
  p_return_photo_url text,
  p_rider_lat double precision,
  p_rider_lng double precision,
  p_call_count integer DEFAULT 3,
  p_waited_seconds integer DEFAULT 600
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_verified boolean := false;
  v_user_status public.user_status;
  v_o public.orders%ROWTYPE;
  v_shop_lat numeric;
  v_shop_lng numeric;
  v_dist_km numeric;
  v_photo text := btrim(COALESCE(p_return_photo_url, ''));
  v_rider_fee numeric(12,2) := 0;
  v_rider_food numeric(12,2) := 0;
  v_merchant_comp numeric(12,2) := 0;
  v_collected numeric(12,2) := 0;
  v_total_payout numeric(12,2) := 0;
  v_net_impact numeric(12,2) := 0;
  v_claim_id bigint;
  v_claim_code text;
  v_reason text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบด้วยบัญชีไรเดอร์ที่ยืนยันตัวตนแล้ว' USING ERRCODE = '42501';
  END IF;

  SELECT u.status, rp.is_verified
    INTO v_user_status, v_verified
  FROM public.users u
  JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid();
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR COALESCE(v_verified, false) = false THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'ไม่พบรหัสออเดอร์' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_call_count, 0) < 3 OR COALESCE(p_waited_seconds, 0) < 600 THEN
    RAISE EXCEPTION 'ต้องโทรหาลูกค้าอย่างน้อย 3 สายและรอ ณ จุดส่งครบ 10 นาที (600 วินาที)' USING ERRCODE = '22023';
  END IF;
  IF v_photo = '' THEN
    RAISE EXCEPTION 'กรุณาแนบรูปถ่ายหลักฐานคืนอาหารให้ร้านค้า' USING ERRCODE = '22023';
  END IF;
  IF p_rider_lat IS NULL OR p_rider_lng IS NULL
     OR NOT (p_rider_lat BETWEEN -90 AND 90)
     OR NOT (p_rider_lng BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'พิกัด GPS ไม่ถูกต้อง กรุณาเปิด GPS จริงก่อนทำรายการ' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND rider_id = v_me
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ' USING ERRCODE = '42501';
  END IF;
  IF v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่สามารถทำรายการคืนสินค้าได้' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(v_o.pickup_lat, mp.lat), COALESCE(v_o.pickup_lng, mp.lng)
    INTO v_shop_lat, v_shop_lng
  FROM public.merchant_profiles mp
  WHERE mp.user_id = v_o.merchant_id;

  IF v_shop_lat IS NULL OR v_shop_lng IS NULL THEN
    v_shop_lat := v_o.pickup_lat;
    v_shop_lng := v_o.pickup_lng;
  END IF;

  IF v_shop_lat IS NOT NULL AND v_shop_lng IS NOT NULL THEN
    v_dist_km := public.fn_distance_km(v_shop_lat, v_shop_lng, p_rider_lat::numeric, p_rider_lng::numeric);
    IF v_dist_km > 0.25 THEN
      RAISE EXCEPTION 'พิกัด GPS ของคุณยังไม่ถึงร้านค้า (ห่าง % กม. • ต้องอยู่ภายใน 250 เมตร)', round(v_dist_km, 2)
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_rider_fee := GREATEST(0, COALESCE(v_o.rider_payout, v_o.delivery_fee, 0))::numeric(12,2);

  IF v_o.payment_method = 'cash'::public.payment_method THEN
    v_rider_food := LEAST(500, GREATEST(0, COALESCE(v_o.subtotal, 0)))::numeric(12,2);
    v_merchant_comp := 0;
    v_collected := 0;
  ELSIF v_o.payment_status = 'paid'::public.payment_status THEN
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := GREATEST(0, COALESCE(v_o.total_amount, 0))::numeric(12,2);
  ELSE
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := 0;
  END IF;

  v_total_payout := ROUND(v_rider_fee + v_rider_food + v_merchant_comp, 2);
  v_net_impact := ROUND(v_collected - v_total_payout, 2);

  v_claim_code := 'CLM-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
  v_reason := format(
    'ลูกค้าไม่รับสายครบ %s สาย และรอครบ %s นาที (กฎข้อ 26 • GPS ถึงร้าน + รูปถ่ายยืนยันแล้ว • เลขเคลม %s)',
    p_call_count,
    GREATEST(10, floor(p_waited_seconds / 60.0)::int),
    v_claim_code
  );

  INSERT INTO public.platform_claim_payouts (
    claim_code,
    claim_date,
    order_id,
    order_no,
    claim_type,
    fault_party,
    payment_collected_by_platform,
    rider_id,
    rider_delivery_fee_comp,
    rider_food_reimbursement,
    merchant_id,
    merchant_food_payout_comp,
    customer_refund_amount,
    evidence_photo_url,
    reason,
    status,
    created_by
  ) VALUES (
    v_claim_code,
    (now() AT TIME ZONE 'Asia/Bangkok')::date,
    v_o.id,
    v_o.order_no,
    'no_show_return_shop',
    'customer',
    v_collected,
    v_me,
    v_rider_fee,
    v_rider_food,
    v_o.merchant_id,
    v_merchant_comp,
    0,
    v_photo,
    v_reason,
    'credited',
    v_me
  )
  RETURNING id INTO v_claim_id;

  UPDATE public.orders
  SET status = 'cancelled'::public.order_status,
      return_shop_photo_url = v_photo,
      cancelled_by = v_me,
      cancelled_at = now(),
      gp_excluded = true,
      gp_exclusion_reason = 'Rule #26 customer no-show return to shop',
      cancel_reason = v_reason
  WHERE id = v_o.id;

  -- Record platform absorbed loss in platform_financial_ledger (positive amount per existing CHECK amount > 0)
  IF v_net_impact < 0 THEN
    INSERT INTO public.platform_financial_ledger (
      order_id, account_code, entry_type, amount, description, created_by
    ) VALUES (
      v_o.id,
      'platform_wallet',
      'claim_payout',
      ROUND(ABS(v_net_impact), 2),
      format('จ่ายเคลมกฎข้อ 26 (%s) ออเดอร์ #%s — ค่ารอบไรเดอร์ ฿%s / คืนทุนไรเดอร์ ฿%s / ค่าอาหารร้าน ฿%s',
        v_claim_code, COALESCE(v_o.order_no, v_o.id::text), v_rider_fee, v_rider_food, v_merchant_comp),
      v_me
    );
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 THEN
    PERFORM public.fn_notify(
      v_me,
      'wallet',
      '💰 ได้รับเงินเคลม/ค่ารอบเข้ากระเป๋าแล้ว',
      format('ออเดอร์ #%s (%s): ค่ารอบ ฿%s + คืนทุนค่าอาหาร ฿%s รวม ฿%s เข้ากระเป๋าเงินแล้ว (ถอนได้พรุ่งนี้หลัง 00:00 น.)',
        COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_rider_fee, v_rider_food, ROUND(v_rider_fee + v_rider_food, 2)),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code)
    );
  END IF;

  IF v_merchant_comp > 0 AND v_o.merchant_id IS NOT NULL THEN
    PERFORM public.fn_notify(
      v_o.merchant_id,
      'wallet',
      '💰 ชดเชยค่าอาหารเข้ากระเป๋าร้านแล้ว',
      format('ออเดอร์ #%s (%s): ลูกค้าไม่รับของ ระบบโอนค่าอาหารชดเชย ฿%s เข้ากระเป๋าร้านค้าเรียบร้อยแล้ว',
        COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_merchant_comp),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'claim_id', v_claim_id,
    'claim_code', v_claim_code,
    'order_id', v_o.id,
    'rider_delivery_fee_comp', v_rider_fee,
    'rider_food_reimbursement', v_rider_food,
    'merchant_food_payout_comp', v_merchant_comp,
    'payment_collected_by_platform', v_collected,
    'total_claim_payout', v_total_payout,
    'platform_net_impact', v_net_impact
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_complete_no_show_return(bigint, text, double precision, double precision, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_complete_no_show_return(bigint, text, double precision, double precision, integer, integer) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. RPC: Admin records claim/compensation payout (credits partner wallets immediately)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_record_claim_payout(
  p_order_id bigint DEFAULT NULL,
  p_order_no text DEFAULT NULL,
  p_complaint_id bigint DEFAULT NULL,
  p_claim_type text DEFAULT 'wrong_or_damaged_food',
  p_fault_party text DEFAULT 'platform',
  p_rider_id bigint DEFAULT NULL,
  p_rider_delivery_fee_comp numeric DEFAULT 0,
  p_rider_food_reimbursement numeric DEFAULT 0,
  p_merchant_id bigint DEFAULT NULL,
  p_merchant_food_payout_comp numeric DEFAULT 0,
  p_customer_refund_amount numeric DEFAULT 0,
  p_payment_collected numeric DEFAULT 0,
  p_reason text DEFAULT ''
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_my_user_id();
  v_order public.orders%ROWTYPE;
  v_has_order boolean := false;
  v_order_id bigint := p_order_id;
  v_order_no text := NULLIF(btrim(COALESCE(p_order_no, '')), '');
  v_rider_id bigint := p_rider_id;
  v_merchant_id bigint := p_merchant_id;
  v_rider_fee numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_rider_delivery_fee_comp, 0)), 2);
  v_rider_food numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_rider_food_reimbursement, 0)), 2);
  v_merchant_comp numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_merchant_food_payout_comp, 0)), 2);
  v_cust_refund numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_customer_refund_amount, 0)), 2);
  v_collected numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_payment_collected, 0)), 2);
  v_total_payout numeric(12,2);
  v_net_impact numeric(12,2);
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_claim_id bigint;
  v_claim_code text;
  v_claim_type text := COALESCE(NULLIF(btrim(p_claim_type), ''), 'wrong_or_damaged_food');
  v_fault_party text := COALESCE(NULLIF(btrim(p_fault_party), ''), 'platform');
BEGIN
  IF auth.uid() IS NULL OR v_admin_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนทำรายการ' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    public.fn_is_admin()
    OR public.fn_has_admin_permission('finance.read')
    OR public.fn_has_admin_permission('complaints.manage')
    OR public.fn_has_admin_permission('refunds.resolve')
  ) THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์บันทึกการจ่ายเคลมหรือชดเชยพาร์ทเนอร์' USING ERRCODE = '42501';
  END IF;

  IF length(v_reason) < 3 OR length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการจ่ายเคลม 3–1,000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF v_claim_type NOT IN ('no_show_return_shop','wrong_or_damaged_food','rider_fault_comp','merchant_fault_comp','platform_goodwill','mart_fraud_comp','other_claim') THEN
    RAISE EXCEPTION 'ประเภทการเคลมไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_fault_party NOT IN ('customer','merchant','rider','platform','shared') THEN
    RAISE EXCEPTION 'ผู้รับผิดชอบไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_rider_fee > 50000 OR v_rider_food > 50000 OR v_merchant_comp > 50000 OR v_cust_refund > 50000 OR v_collected > 100000 THEN
    RAISE EXCEPTION 'ยอดเงินเกินขอบเขตที่ระบบอนุญาตต่อรายการ' USING ERRCODE = '22023';
  END IF;

  v_total_payout := ROUND(v_rider_fee + v_rider_food + v_merchant_comp + v_cust_refund, 2);
  IF v_total_payout <= 0 THEN
    RAISE EXCEPTION 'ยอดเงินจ่ายเคลมรวมต้องมากกว่า 0 บาท' USING ERRCODE = '22023';
  END IF;

  IF v_order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE id = v_order_id;
    v_has_order := FOUND;
  ELSIF v_order_no IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE order_no = v_order_no LIMIT 1;
    v_has_order := FOUND;
  END IF;

  IF v_has_order THEN
    v_order_id := v_order.id;
    v_order_no := COALESCE(v_order_no, v_order.order_no);
    v_rider_id := COALESCE(v_rider_id, v_order.rider_id);
    v_merchant_id := COALESCE(v_merchant_id, v_order.merchant_id);
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 AND v_rider_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุเลขออเดอร์ที่มีไรเดอร์ หรือระบุรหัสไรเดอร์สำหรับยอดชดเชยไรเดอร์' USING ERRCODE = '22023';
  END IF;
  IF v_merchant_comp > 0 AND v_merchant_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุเลขออเดอร์ที่มีร้านค้า หรือระบุรหัสร้านค้าสำหรับยอดชดเชยร้านค้า' USING ERRCODE = '22023';
  END IF;

  v_net_impact := ROUND(v_collected - v_total_payout, 2);
  v_claim_code := 'CLM-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  INSERT INTO public.platform_claim_payouts (
    claim_code,
    claim_date,
    order_id,
    order_no,
    complaint_id,
    claim_type,
    fault_party,
    payment_collected_by_platform,
    rider_id,
    rider_delivery_fee_comp,
    rider_food_reimbursement,
    merchant_id,
    merchant_food_payout_comp,
    customer_refund_amount,
    reason,
    status,
    created_by
  ) VALUES (
    v_claim_code,
    (now() AT TIME ZONE 'Asia/Bangkok')::date,
    v_order_id,
    v_order_no,
    p_complaint_id,
    v_claim_type,
    v_fault_party,
    v_collected,
    v_rider_id,
    v_rider_fee,
    v_rider_food,
    v_merchant_id,
    v_merchant_comp,
    v_cust_refund,
    v_reason,
    'credited',
    v_admin_id
  )
  RETURNING id INTO v_claim_id;

  IF v_net_impact < 0 THEN
    INSERT INTO public.platform_financial_ledger (
      order_id, account_code, entry_type, amount, description, created_by
    ) VALUES (
      v_order_id,
      'platform_wallet',
      'claim_payout',
      ROUND(ABS(v_net_impact), 2),
      format('จ่ายเคลม/เยียวยา (%s) %s — %s', v_claim_code, COALESCE(v_order_no, 'ไม่ระบุออเดอร์'), v_reason),
      v_admin_id
    );
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 AND v_rider_id IS NOT NULL THEN
    PERFORM public.fn_notify(
      v_rider_id,
      'wallet',
      '💰 ได้รับเงินชดเชย/เคลมเข้ากระเป๋า',
      format('เลขเคลม %s: ค่ารอบ ฿%s + คืนทุน ฿%s (%s)', v_claim_code, v_rider_fee, v_rider_food, v_reason),
      jsonb_build_object('claim_id', v_claim_id, 'claim_code', v_claim_code)
    );
  END IF;

  IF v_merchant_comp > 0 AND v_merchant_id IS NOT NULL THEN
    PERFORM public.fn_notify(
      v_merchant_id,
      'wallet',
      '💰 ได้รับค่าอาหารชดเชย/เคลมเข้ากระเป๋าร้าน',
      format('เลขเคลม %s: ยอดชดเชย ฿%s (%s)', v_claim_code, v_merchant_comp, v_reason),
      jsonb_build_object('claim_id', v_claim_id, 'claim_code', v_claim_code)
    );
  END IF;

  PERFORM public.fn_log(
    'CLAIM_PAYOUT_RECORDED',
    'claim_payout',
    v_claim_id,
    format('%s | %s | Payout=฿%s | NetImpact=฿%s | %s', v_claim_code, v_claim_type, v_total_payout, v_net_impact, v_reason)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_claim_id,
    'claim_code', v_claim_code,
    'total_claim_payout', v_total_payout,
    'platform_net_impact', v_net_impact
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_record_claim_payout(bigint, text, bigint, text, text, bigint, numeric, numeric, bigint, numeric, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_record_claim_payout(bigint, text, bigint, text, text, bigint, numeric, numeric, bigint, numeric, numeric, numeric, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC: Daily / Monthly / Yearly Claims Accounting Report
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_claims_report(
  p_period text DEFAULT 'monthly',
  p_year integer DEFAULT NULL,
  p_month integer DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_mode text := lower(btrim(COALESCE(p_period, 'monthly')));
  v_today date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
  v_year integer := COALESCE(p_year, EXTRACT(YEAR FROM v_today)::integer);
  v_month integer := GREATEST(1, LEAST(12, COALESCE(p_month, EXTRACT(MONTH FROM v_today)::integer)));
  v_start_date date;
  v_end_date date;
  v_delivered_orders bigint := 0;
  v_gross_revenue numeric(14,2) := 0;
  v_claims_count bigint := 0;
  v_rider_fee numeric(14,2) := 0;
  v_rider_food numeric(14,2) := 0;
  v_merchant_comp numeric(14,2) := 0;
  v_customer_refund numeric(14,2) := 0;
  v_total_payout numeric(14,2) := 0;
  v_collected numeric(14,2) := 0;
  v_absorbed_loss numeric(14,2) := 0;
  v_net_after_claims numeric(14,2) := 0;
  v_series jsonb := '[]'::jsonb;
  v_recent jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');

  IF v_mode NOT IN ('daily', 'monthly', 'yearly') THEN
    v_mode := 'monthly';
  END IF;

  IF v_mode = 'daily' THEN
    IF v_year = EXTRACT(YEAR FROM v_today)::integer AND v_month = EXTRACT(MONTH FROM v_today)::integer THEN
      v_end_date := v_today;
      v_start_date := v_today - 29;
    ELSE
      v_end_date := (make_date(v_year, v_month, 1) + interval '1 month - 1 day')::date;
      v_start_date := v_end_date - 29;
    END IF;
  ELSIF v_mode = 'yearly' THEN
    v_start_date := make_date(v_year, 1, 1);
    v_end_date := make_date(v_year, 12, 31);
  ELSE
    v_start_date := make_date(v_year, v_month, 1);
    v_end_date := (v_start_date + interval '1 month - 1 day')::date;
  END IF;

  WITH rev_rows AS (
    SELECT
      1::bigint AS ord_cnt,
      (COALESCE(o.gp_amount, 0) + COALESCE(o.platform_fee, 0) + COALESCE(o.merchant_platform_fee, 0))::numeric AS gross_amt
    FROM public.orders o
    WHERE o.status = 'delivered'::public.order_status
      AND o.payment_status = 'paid'::public.payment_status
      AND COALESCE(o.gp_exclusion_reason, '') <> 'DUMRI Laundry GP 0% pass-through'
      AND (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
    UNION ALL
    SELECT
      1::bigint AS ord_cnt,
      (COALESCE(lo.customer_platform_fee, 0) + COALESCE(lo.merchant_platform_fee, 0))::numeric AS gross_amt
    FROM public.laundry_orders lo
    WHERE lo.status = 'completed'
      AND lo.payment_status = 'paid'
      AND (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
  )
  SELECT COALESCE(SUM(ord_cnt), 0), ROUND(COALESCE(SUM(gross_amt), 0), 2)
  INTO v_delivered_orders, v_gross_revenue
  FROM rev_rows;

  SELECT
    COUNT(*)::bigint,
    ROUND(COALESCE(SUM(cp.rider_delivery_fee_comp), 0), 2),
    ROUND(COALESCE(SUM(cp.rider_food_reimbursement), 0), 2),
    ROUND(COALESCE(SUM(cp.merchant_food_payout_comp), 0), 2),
    ROUND(COALESCE(SUM(cp.customer_refund_amount), 0), 2),
    ROUND(COALESCE(SUM(cp.total_claim_payout), 0), 2),
    ROUND(COALESCE(SUM(cp.payment_collected_by_platform), 0), 2),
    ROUND(COALESCE(SUM(ABS(LEAST(0, cp.platform_net_impact))), 0), 2)
  INTO
    v_claims_count,
    v_rider_fee,
    v_rider_food,
    v_merchant_comp,
    v_customer_refund,
    v_total_payout,
    v_collected,
    v_absorbed_loss
  FROM public.platform_claim_payouts cp
  WHERE cp.status = 'credited'
    AND cp.claim_date BETWEEN v_start_date AND v_end_date;

  v_net_after_claims := ROUND(v_gross_revenue - v_absorbed_loss, 2);

  IF v_mode = 'yearly' THEN
    WITH months AS (
      SELECT generate_series(1, 12) AS m
    ),
    rev AS (
      SELECT
        EXTRACT(MONTH FROM biz_date)::int AS m,
        SUM(ord_cnt)::bigint AS orders_count,
        ROUND(SUM(gross_amt), 2) AS gross_revenue
      FROM (
        SELECT
          (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date AS biz_date,
          1::bigint AS ord_cnt,
          (COALESCE(o.gp_amount, 0) + COALESCE(o.platform_fee, 0) + COALESCE(o.merchant_platform_fee, 0))::numeric AS gross_amt
        FROM public.orders o
        WHERE o.status = 'delivered'::public.order_status
          AND o.payment_status = 'paid'::public.payment_status
          AND COALESCE(o.gp_exclusion_reason, '') <> 'DUMRI Laundry GP 0% pass-through'
          AND (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
        UNION ALL
        SELECT
          (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date AS biz_date,
          1::bigint AS ord_cnt,
          (COALESCE(lo.customer_platform_fee, 0) + COALESCE(lo.merchant_platform_fee, 0))::numeric AS gross_amt
        FROM public.laundry_orders lo
        WHERE lo.status = 'completed'
          AND lo.payment_status = 'paid'
          AND (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
      ) x
      GROUP BY 1
    ),
    clm AS (
      SELECT
        EXTRACT(MONTH FROM cp.claim_date)::int AS m,
        COUNT(*)::bigint AS claims_count,
        ROUND(COALESCE(SUM(cp.total_claim_payout), 0), 2) AS total_claims_payout,
        ROUND(COALESCE(SUM(ABS(LEAST(0, cp.platform_net_impact))), 0), 2) AS platform_absorbed_loss
      FROM public.platform_claim_payouts cp
      WHERE cp.status = 'credited'
        AND cp.claim_date BETWEEN v_start_date AND v_end_date
      GROUP BY 1
    )
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'bucket_key', format('%s-%s', v_year, lpad(months.m::text, 2, '0')),
        'label', format('%s/%s', lpad(months.m::text, 2, '0'), v_year + 543),
        'orders_count', COALESCE(rev.orders_count, 0),
        'gross_revenue', COALESCE(rev.gross_revenue, 0),
        'claims_count', COALESCE(clm.claims_count, 0),
        'total_claims_payout', COALESCE(clm.total_claims_payout, 0),
        'platform_absorbed_loss', COALESCE(clm.platform_absorbed_loss, 0),
        'net_after_claims', ROUND(COALESCE(rev.gross_revenue, 0) - COALESCE(clm.platform_absorbed_loss, 0), 2)
      ) ORDER BY months.m ASC
    ), '[]'::jsonb)
    INTO v_series
    FROM months
    LEFT JOIN rev ON rev.m = months.m
    LEFT JOIN clm ON clm.m = months.m;
  ELSE
    WITH days AS (
      SELECT generate_series(v_start_date, v_end_date, interval '1 day')::date AS d
    ),
    rev AS (
      SELECT
        biz_date AS d,
        SUM(ord_cnt)::bigint AS orders_count,
        ROUND(SUM(gross_amt), 2) AS gross_revenue
      FROM (
        SELECT
          (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date AS biz_date,
          1::bigint AS ord_cnt,
          (COALESCE(o.gp_amount, 0) + COALESCE(o.platform_fee, 0) + COALESCE(o.merchant_platform_fee, 0))::numeric AS gross_amt
        FROM public.orders o
        WHERE o.status = 'delivered'::public.order_status
          AND o.payment_status = 'paid'::public.payment_status
          AND COALESCE(o.gp_exclusion_reason, '') <> 'DUMRI Laundry GP 0% pass-through'
          AND (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
        UNION ALL
        SELECT
          (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date AS biz_date,
          1::bigint AS ord_cnt,
          (COALESCE(lo.customer_platform_fee, 0) + COALESCE(lo.merchant_platform_fee, 0))::numeric AS gross_amt
        FROM public.laundry_orders lo
        WHERE lo.status = 'completed'
          AND lo.payment_status = 'paid'
          AND (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
      ) x
      GROUP BY 1
    ),
    clm AS (
      SELECT
        cp.claim_date AS d,
        COUNT(*)::bigint AS claims_count,
        ROUND(COALESCE(SUM(cp.total_claim_payout), 0), 2) AS total_claims_payout,
        ROUND(COALESCE(SUM(ABS(LEAST(0, cp.platform_net_impact))), 0), 2) AS platform_absorbed_loss
      FROM public.platform_claim_payouts cp
      WHERE cp.status = 'credited'
        AND cp.claim_date BETWEEN v_start_date AND v_end_date
      GROUP BY 1
    )
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'bucket_key', to_char(days.d, 'YYYY-MM-DD'),
        'label', to_char(days.d, 'DD/MM'),
        'orders_count', COALESCE(rev.orders_count, 0),
        'gross_revenue', COALESCE(rev.gross_revenue, 0),
        'claims_count', COALESCE(clm.claims_count, 0),
        'total_claims_payout', COALESCE(clm.total_claims_payout, 0),
        'platform_absorbed_loss', COALESCE(clm.platform_absorbed_loss, 0),
        'net_after_claims', ROUND(COALESCE(rev.gross_revenue, 0) - COALESCE(clm.platform_absorbed_loss, 0), 2)
      ) ORDER BY days.d DESC
    ), '[]'::jsonb)
    INTO v_series
    FROM days
    LEFT JOIN rev ON rev.d = days.d
    LEFT JOIN clm ON clm.d = days.d;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', sub.id,
      'claim_code', sub.claim_code,
      'claim_date', to_char(sub.claim_date, 'YYYY-MM-DD'),
      'order_id', sub.order_id,
      'order_no', sub.order_no,
      'complaint_id', sub.complaint_id,
      'claim_type', sub.claim_type,
      'fault_party', sub.fault_party,
      'payment_collected_by_platform', sub.payment_collected_by_platform,
      'rider_id', sub.rider_id,
      'rider_name', sub.rider_name,
      'rider_delivery_fee_comp', sub.rider_delivery_fee_comp,
      'rider_food_reimbursement', sub.rider_food_reimbursement,
      'merchant_id', sub.merchant_id,
      'merchant_name', sub.merchant_name,
      'merchant_food_payout_comp', sub.merchant_food_payout_comp,
      'customer_refund_amount', sub.customer_refund_amount,
      'total_claim_payout', sub.total_claim_payout,
      'platform_net_impact', sub.platform_net_impact,
      'evidence_photo_url', sub.evidence_photo_url,
      'reason', sub.reason,
      'status', sub.status,
      'created_at', sub.created_at
    ) ORDER BY sub.created_at DESC
  ), '[]'::jsonb)
  INTO v_recent
  FROM (
    SELECT
      cp.*,
      ru.full_name AS rider_name,
      mp.shop_name AS merchant_name
    FROM public.platform_claim_payouts cp
    LEFT JOIN public.users ru ON ru.id = cp.rider_id
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = cp.merchant_id
    WHERE cp.status = 'credited'
      AND cp.claim_date BETWEEN v_start_date AND v_end_date
    ORDER BY cp.created_at DESC
    LIMIT 50
  ) sub;

  RETURN jsonb_build_object(
    'period', jsonb_build_object(
      'mode', v_mode,
      'year', v_year,
      'month', v_month,
      'start_date', to_char(v_start_date, 'YYYY-MM-DD'),
      'end_date', to_char(v_end_date, 'YYYY-MM-DD')
    ),
    'summary', jsonb_build_object(
      'delivered_orders', v_delivered_orders,
      'gross_platform_revenue', v_gross_revenue,
      'claims_count', v_claims_count,
      'rider_delivery_fee_total', v_rider_fee,
      'rider_food_reimb_total', v_rider_food,
      'merchant_payout_comp_total', v_merchant_comp,
      'customer_refund_total', v_customer_refund,
      'total_claims_payout', v_total_payout,
      'platform_collected_on_claims', v_collected,
      'platform_absorbed_loss', v_absorbed_loss,
      'net_revenue_after_claims', v_net_after_claims
    ),
    'series', v_series,
    'recent_claims', v_recent,
    'generated_at', now()
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_claims_report(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_claims_report(text, integer, integer) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Deduct absorbed claim losses in fn_admin_accounting_report & fn_get_investor_realtime_dashboard
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_accounting_report(p_period_start date, p_period_end date)
 RETURNS TABLE(
   period_start date,
   period_end date,
   delivered_orders bigint,
   gross_food_sales numeric,
   platform_fee_revenue numeric,
   gp_revenue_gross numeric,
   gp_reversals numeric,
   gp_revenue_net numeric,
   approved_expenses numeric,
   pending_expenses numeric,
   estimated_operating_result numeric,
   tax_reserve_percent numeric,
   tax_reserve_allocated numeric,
   platform_wallet_allocated numeric
 )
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
  claim_losses AS (
    SELECT
      COALESCE(sum(ABS(LEAST(0, cp.platform_net_impact))), 0)::numeric AS absorbed_loss
    FROM public.platform_claim_payouts cp
    WHERE cp.status = 'credited'
      AND cp.claim_date BETWEEN p_period_start AND p_period_end
  ),
  setting AS (
    SELECT pfs.tax_reserve_percent FROM public.platform_finance_settings pfs WHERE id=1
  )
  SELECT
    p_period_start,
    p_period_end,
    r.order_count,
    r.food_sales,
    r.platform_fees,
    r.gp_gross,
    l.reversals,
    (r.gp_gross - l.reversals)::numeric,
    (e.approved_total + cl.absorbed_loss)::numeric,
    e.pending_total,
    (r.platform_fees + r.gp_gross - l.reversals - e.approved_total - cl.absorbed_loss)::numeric,
    s.tax_reserve_percent,
    l.tax_allocated,
    l.wallet_allocated
  FROM order_rev r
  CROSS JOIN ledger_rev l
  CROSS JOIN expense_totals e
  CROSS JOIN claim_losses cl
  CROSS JOIN setting s;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_get_investor_realtime_dashboard(
  p_period text DEFAULT 'monthly'::text,
  p_year integer DEFAULT NULL::integer,
  p_month integer DEFAULT NULL::integer,
  p_target_user_id bigint DEFAULT NULL::bigint
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
  v_claims_loss NUMERIC(14, 2) := 0;
  v_claims_count INT := 0;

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

  SELECT
    ROUND(COALESCE(SUM(ABS(LEAST(0, cp.platform_net_impact))), 0), 2),
    COUNT(*) FILTER (WHERE cp.platform_net_impact < 0)::INT
  INTO v_claims_loss, v_claims_count
  FROM public.platform_claim_payouts cp
  WHERE cp.status = 'credited'
    AND cp.claim_date BETWEEN v_start_date AND v_end_date;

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
          UNION ALL
          SELECT
            'ค่าเคลมและเยียวยา (Claims Loss)'::TEXT AS category,
            v_claims_loss AS total_amount,
            v_claims_count AS items_count
          WHERE v_claims_loss > 0
        ) c
      ),
      '[]'::jsonb
    )
  INTO v_op_exp, v_cat_json
  FROM public.system_operating_expenses e
  WHERE e.status IN ('paid', 'pending')
    AND e.expense_date BETWEEN v_start_date AND v_end_date;

  v_op_exp := ROUND(v_op_exp + v_claims_loss, 2);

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
      x.biz_date,
      ROUND(COALESCE(SUM(x.amt), 0), 2) AS op_exp
    FROM (
      SELECT se.expense_date AS biz_date, se.amount::NUMERIC AS amt
      FROM public.system_operating_expenses se
      WHERE se.status IN ('paid', 'pending')
        AND se.expense_date BETWEEN v_start_date AND v_end_date
      UNION ALL
      SELECT cp.claim_date AS biz_date, ABS(LEAST(0, cp.platform_net_impact))::NUMERIC AS amt
      FROM public.platform_claim_payouts cp
      WHERE cp.status = 'credited'
        AND cp.claim_date BETWEEN v_start_date AND v_end_date
        AND cp.platform_net_impact < 0
    ) x
    GROUP BY x.biz_date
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
      'claims_loss', v_claims_loss,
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
$function$;

-- ----------------------------------------------------------------------------
-- 8. Accurate 3-App Usage Counts (ONLY active & verified partners)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_record_app_usage_ping(p_app_type text, p_platform text DEFAULT 'unknown'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id  bigint;
  v_role     text;
  v_status   text;
  v_app      text := lower(btrim(COALESCE(p_app_type, '')));
  v_platform text := left(COALESCE(NULLIF(btrim(p_platform), ''), 'unknown'), 32);
  v_today    date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_app NOT IN ('customer', 'rider', 'merchant') THEN
    RAISE EXCEPTION 'invalid app_type: %', v_app USING ERRCODE = '22023';
  END IF;

  SELECT u.id, u.role::text, u.status::text
    INTO v_user_id, v_role, v_status
  FROM public.users u
  WHERE u.auth_uid = auth.uid()
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'user_not_found');
  END IF;
  IF v_role <> v_app THEN
    RAISE EXCEPTION 'app_type mismatch for user role' USING ERRCODE = '42501';
  END IF;
  IF v_status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_active');
  END IF;
  IF v_app = 'rider' AND NOT EXISTS (
    SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = v_user_id AND rp.is_verified = true
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'pending_verification');
  END IF;
  IF v_app = 'merchant' AND NOT EXISTS (
    SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = v_user_id AND mp.is_verified = true
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'pending_verification');
  END IF;

  INSERT INTO public.app_usage_daily_active (
    usage_date, app_type, user_id, first_seen_at, last_seen_at, open_count, platform
  ) VALUES (
    v_today, v_app, v_user_id, now(), now(), 1, v_platform
  )
  ON CONFLICT (usage_date, app_type, user_id) DO UPDATE
  SET last_seen_at = now(),
      open_count   = public.app_usage_daily_active.open_count + 1,
      platform     = CASE
                       WHEN EXCLUDED.platform <> 'unknown' THEN EXCLUDED.platform
                       ELSE public.app_usage_daily_active.platform
                     END;

  UPDATE public.users
     SET last_login_at = now()
   WHERE id = v_user_id;

  RETURN jsonb_build_object(
    'ok', true,
    'usage_date', v_today,
    'app_type', v_app
  );
END;
$function$;

DELETE FROM public.app_usage_daily_active a
WHERE NOT EXISTS (
  SELECT 1
  FROM public.users u
  WHERE u.id = a.user_id
    AND u.status = 'active'::public.user_status
    AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
    AND (
      (a.app_type = 'customer' AND u.role = 'customer'::public.user_role)
      OR (a.app_type = 'rider' AND u.role = 'rider'::public.user_role AND EXISTS (
        SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
      ))
      OR (a.app_type = 'merchant' AND u.role = 'merchant'::public.user_role AND EXISTS (
        SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
      ))
    )
);

CREATE OR REPLACE FUNCTION public.fn_get_app_usage_report(
  p_period text DEFAULT 'monthly'::text,
  p_year integer DEFAULT NULL::integer,
  p_month integer DEFAULT NULL::integer
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_mode           text := lower(btrim(COALESCE(p_period, 'monthly')));
  v_today          date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
  v_year           integer := COALESCE(p_year, EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Bangkok'))::integer);
  v_month          integer := GREATEST(1, LEAST(12, COALESCE(p_month, EXTRACT(MONTH FROM (now() AT TIME ZONE 'Asia/Bangkok'))::integer)));
  v_start_date     date;
  v_end_date       date;
  v_total_reg      jsonb;
  v_period_active  jsonb;
  v_period_new     jsonb;
  v_period_opens   jsonb;
  v_today_dau      jsonb;
  v_online_now     jsonb;
  v_pending        jsonb;
  v_series         jsonb;
BEGIN
  PERFORM public.fn_assert_admin_permission('usage.read');

  IF v_mode NOT IN ('daily', 'monthly', 'yearly') THEN
    v_mode := 'monthly';
  END IF;

  IF v_mode = 'daily' THEN
    IF v_year = EXTRACT(YEAR FROM v_today)::integer AND v_month = EXTRACT(MONTH FROM v_today)::integer THEN
      v_end_date := v_today;
      v_start_date := v_today - 29;
    ELSE
      v_end_date := (make_date(v_year, v_month, 1) + interval '1 month - 1 day')::date;
      v_start_date := v_end_date - 29;
    END IF;
  ELSIF v_mode = 'yearly' THEN
    v_start_date := make_date(v_year, 1, 1);
    v_end_date := make_date(v_year, 12, 31);
  ELSE
    v_start_date := make_date(v_year, v_month, 1);
    v_end_date := (v_start_date + interval '1 month - 1 day')::date;
  END IF;

  WITH eligible_users AS (
    SELECT u.id, u.role, u.created_at
    FROM public.users u
    WHERE u.status = 'active'::public.user_status
      AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
      AND (
        u.role = 'customer'::public.user_role
        OR (u.role = 'rider'::public.user_role AND EXISTS (
          SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
        ))
        OR (u.role = 'merchant'::public.user_role AND EXISTS (
          SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
        ))
      )
  )
  SELECT jsonb_build_object(
    'total',    COUNT(*),
    'customer', COUNT(*) FILTER (WHERE role = 'customer'::public.user_role),
    'rider',    COUNT(*) FILTER (WHERE role = 'rider'::public.user_role),
    'merchant', COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role)
  ) INTO v_total_reg
  FROM eligible_users;

  WITH eligible_pings AS (
    SELECT a.*
    FROM public.app_usage_daily_active a
    JOIN public.users u ON u.id = a.user_id
    WHERE u.status = 'active'::public.user_status
      AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
      AND (
        (a.app_type = 'customer' AND u.role = 'customer'::public.user_role)
        OR (a.app_type = 'rider' AND u.role = 'rider'::public.user_role AND EXISTS (
          SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
        ))
        OR (a.app_type = 'merchant' AND u.role = 'merchant'::public.user_role AND EXISTS (
          SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
        ))
      )
  )
  SELECT jsonb_build_object(
    'total',    COUNT(DISTINCT (app_type, user_id)),
    'customer', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer'),
    'rider',    COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider'),
    'merchant', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant')
  ) INTO v_period_active
  FROM eligible_pings
  WHERE usage_date BETWEEN v_start_date AND v_end_date;

  WITH eligible_users AS (
    SELECT u.id, u.role, u.created_at
    FROM public.users u
    WHERE u.status = 'active'::public.user_status
      AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
      AND (
        u.role = 'customer'::public.user_role
        OR (u.role = 'rider'::public.user_role AND EXISTS (
          SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
        ))
        OR (u.role = 'merchant'::public.user_role AND EXISTS (
          SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
        ))
      )
  )
  SELECT jsonb_build_object(
    'total',    COUNT(*),
    'customer', COUNT(*) FILTER (WHERE role = 'customer'::public.user_role),
    'rider',    COUNT(*) FILTER (WHERE role = 'rider'::public.user_role),
    'merchant', COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role)
  ) INTO v_period_new
  FROM eligible_users
  WHERE (created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date;

  WITH eligible_pings AS (
    SELECT a.*
    FROM public.app_usage_daily_active a
    JOIN public.users u ON u.id = a.user_id
    WHERE u.status = 'active'::public.user_status
      AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
      AND (
        (a.app_type = 'customer' AND u.role = 'customer'::public.user_role)
        OR (a.app_type = 'rider' AND u.role = 'rider'::public.user_role AND EXISTS (
          SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
        ))
        OR (a.app_type = 'merchant' AND u.role = 'merchant'::public.user_role AND EXISTS (
          SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
        ))
      )
  )
  SELECT jsonb_build_object(
    'total',    COALESCE(SUM(open_count), 0),
    'customer', COALESCE(SUM(open_count) FILTER (WHERE app_type = 'customer'), 0),
    'rider',    COALESCE(SUM(open_count) FILTER (WHERE app_type = 'rider'), 0),
    'merchant', COALESCE(SUM(open_count) FILTER (WHERE app_type = 'merchant'), 0)
  ) INTO v_period_opens
  FROM eligible_pings
  WHERE usage_date BETWEEN v_start_date AND v_end_date;

  WITH eligible_pings AS (
    SELECT a.*
    FROM public.app_usage_daily_active a
    JOIN public.users u ON u.id = a.user_id
    WHERE u.status = 'active'::public.user_status
      AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
      AND (
        (a.app_type = 'customer' AND u.role = 'customer'::public.user_role)
        OR (a.app_type = 'rider' AND u.role = 'rider'::public.user_role AND EXISTS (
          SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
        ))
        OR (a.app_type = 'merchant' AND u.role = 'merchant'::public.user_role AND EXISTS (
          SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
        ))
      )
  )
  SELECT jsonb_build_object(
    'total',    COUNT(DISTINCT (app_type, user_id)),
    'customer', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer'),
    'rider',    COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider'),
    'merchant', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant')
  ) INTO v_today_dau
  FROM eligible_pings
  WHERE usage_date = v_today;

  SELECT jsonb_build_object(
    'riders_online', (
      SELECT COUNT(*) FROM public.rider_profiles rp
      JOIN public.users u ON u.id = rp.user_id
      WHERE rp.is_online = true AND rp.is_verified = true AND u.status = 'active'::public.user_status
    ),
    'open_merchants', (
      SELECT COUNT(*) FROM public.merchant_profiles mp
      JOIN public.users u ON u.id = mp.user_id
      WHERE mp.is_open = true AND mp.is_verified = true AND u.status = 'active'::public.user_status
    )
  ) INTO v_online_now;

  SELECT jsonb_build_object(
    'total', COUNT(*),
    'rider', COUNT(*) FILTER (WHERE u.role = 'rider'::public.user_role),
    'merchant', COUNT(*) FILTER (WHERE u.role = 'merchant'::public.user_role)
  ) INTO v_pending
  FROM public.users u
  WHERE COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
    AND (
      (u.role = 'rider'::public.user_role AND (
        u.status = 'pending'::public.user_status
        OR (u.status = 'active'::public.user_status AND NOT EXISTS (
          SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
        ))
      ))
      OR (u.role = 'merchant'::public.user_role AND (
        u.status = 'pending'::public.user_status
        OR (u.status = 'active'::public.user_status AND NOT EXISTS (
          SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
        ))
      ))
    );

  IF v_mode = 'yearly' THEN
    WITH months AS (
      SELECT generate_series(1, 12) AS m
    ),
    eligible_pings AS (
      SELECT a.*
      FROM public.app_usage_daily_active a
      JOIN public.users u ON u.id = a.user_id
      WHERE u.status = 'active'::public.user_status
        AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
        AND (
          (a.app_type = 'customer' AND u.role = 'customer'::public.user_role)
          OR (a.app_type = 'rider' AND u.role = 'rider'::public.user_role AND EXISTS (
            SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
          ))
          OR (a.app_type = 'merchant' AND u.role = 'merchant'::public.user_role AND EXISTS (
            SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
          ))
        )
    ),
    eligible_users AS (
      SELECT u.id, u.role, u.created_at
      FROM public.users u
      WHERE u.status = 'active'::public.user_status
        AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
        AND (
          u.role = 'customer'::public.user_role
          OR (u.role = 'rider'::public.user_role AND EXISTS (
            SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
          ))
          OR (u.role = 'merchant'::public.user_role AND EXISTS (
            SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
          ))
        )
    ),
    act AS (
      SELECT
        EXTRACT(MONTH FROM usage_date)::integer AS m,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer') AS customer_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider')    AS rider_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant') AS merchant_active,
        COUNT(DISTINCT (app_type, user_id))                          AS total_active,
        COALESCE(SUM(open_count), 0)                                 AS total_opens
      FROM eligible_pings
      WHERE usage_date BETWEEN v_start_date AND v_end_date
      GROUP BY 1
    ),
    sgn AS (
      SELECT
        EXTRACT(MONTH FROM (created_at AT TIME ZONE 'Asia/Bangkok'))::integer AS m,
        COUNT(*) FILTER (WHERE role = 'customer'::public.user_role) AS customer_new,
        COUNT(*) FILTER (WHERE role = 'rider'::public.user_role)    AS rider_new,
        COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role) AS merchant_new,
        COUNT(*)                                                    AS total_new
      FROM eligible_users
      WHERE (created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
      GROUP BY 1
    )
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'bucket_key',      format('%s-%s', v_year, lpad(months.m::text, 2, '0')),
        'label',           format('%s/%s', lpad(months.m::text, 2, '0'), v_year + 543),
        'customer_active', COALESCE(act.customer_active, 0),
        'rider_active',    COALESCE(act.rider_active, 0),
        'merchant_active', COALESCE(act.merchant_active, 0),
        'total_active',    COALESCE(act.total_active, 0),
        'customer_new',    COALESCE(sgn.customer_new, 0),
        'rider_new',       COALESCE(sgn.rider_new, 0),
        'merchant_new',    COALESCE(sgn.merchant_new, 0),
        'total_new',       COALESCE(sgn.total_new, 0),
        'total_opens',     COALESCE(act.total_opens, 0)
      ) ORDER BY months.m ASC
    ), '[]'::jsonb)
    INTO v_series
    FROM months
    LEFT JOIN act ON act.m = months.m
    LEFT JOIN sgn ON sgn.m = months.m;
  ELSE
    WITH days AS (
      SELECT generate_series(v_start_date, v_end_date, interval '1 day')::date AS d
    ),
    eligible_pings AS (
      SELECT a.*
      FROM public.app_usage_daily_active a
      JOIN public.users u ON u.id = a.user_id
      WHERE u.status = 'active'::public.user_status
        AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
        AND (
          (a.app_type = 'customer' AND u.role = 'customer'::public.user_role)
          OR (a.app_type = 'rider' AND u.role = 'rider'::public.user_role AND EXISTS (
            SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
          ))
          OR (a.app_type = 'merchant' AND u.role = 'merchant'::public.user_role AND EXISTS (
            SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
          ))
        )
    ),
    eligible_users AS (
      SELECT u.id, u.role, u.created_at
      FROM public.users u
      WHERE u.status = 'active'::public.user_status
        AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
        AND (
          u.role = 'customer'::public.user_role
          OR (u.role = 'rider'::public.user_role AND EXISTS (
            SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true
          ))
          OR (u.role = 'merchant'::public.user_role AND EXISTS (
            SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true
          ))
        )
    ),
    act AS (
      SELECT
        usage_date AS d,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer') AS customer_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider')    AS rider_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant') AS merchant_active,
        COUNT(DISTINCT (app_type, user_id))                          AS total_active,
        COALESCE(SUM(open_count), 0)                                 AS total_opens
      FROM eligible_pings
      WHERE usage_date BETWEEN v_start_date AND v_end_date
      GROUP BY 1
    ),
    sgn AS (
      SELECT
        (created_at AT TIME ZONE 'Asia/Bangkok')::date AS d,
        COUNT(*) FILTER (WHERE role = 'customer'::public.user_role) AS customer_new,
        COUNT(*) FILTER (WHERE role = 'rider'::public.user_role)    AS rider_new,
        COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role) AS merchant_new,
        COUNT(*)                                                    AS total_new
      FROM eligible_users
      WHERE (created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
      GROUP BY 1
    )
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'bucket_key',      to_char(days.d, 'YYYY-MM-DD'),
        'label',           to_char(days.d, 'DD/MM'),
        'customer_active', COALESCE(act.customer_active, 0),
        'rider_active',    COALESCE(act.rider_active, 0),
        'merchant_active', COALESCE(act.merchant_active, 0),
        'total_active',    COALESCE(act.total_active, 0),
        'customer_new',    COALESCE(sgn.customer_new, 0),
        'rider_new',       COALESCE(sgn.rider_new, 0),
        'merchant_new',    COALESCE(sgn.merchant_new, 0),
        'total_new',       COALESCE(sgn.total_new, 0),
        'total_opens',     COALESCE(act.total_opens, 0)
      ) ORDER BY days.d DESC
    ), '[]'::jsonb)
    INTO v_series
    FROM days
    LEFT JOIN act ON act.d = days.d
    LEFT JOIN sgn ON sgn.d = days.d;
  END IF;

  RETURN jsonb_build_object(
    'period', jsonb_build_object(
      'mode',       v_mode,
      'year',       v_year,
      'month',      v_month,
      'start_date', to_char(v_start_date, 'YYYY-MM-DD'),
      'end_date',   to_char(v_end_date, 'YYYY-MM-DD')
    ),
    'summary', jsonb_build_object(
      'total_registered',    v_total_reg,
      'period_active_users', v_period_active,
      'period_new_signups',  v_period_new,
      'period_total_opens',  v_period_opens,
      'today_dau',           v_today_dau,
      'online_now',          v_online_now,
      'pending_unverified',  v_pending
    ),
    'series',       v_series,
    'generated_at', now()
  );
END;
$function$;
