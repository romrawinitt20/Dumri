-- =============================================================================
-- DUMRI v7.48 — Multi-Shop Bundle Ordering (Up to 5 Open Shops, <= 5 km Radius,
-- Smooth Rider Hop Fee + Single QR Payment + Partial Rejection Rebalance +
-- >= 3 Shops Queue Lock) & Live Rider Bonus Wallet (Monthly Payout OR Instant
-- Prepaid Cash-Job Credit Conversion)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Schema Additions: Multi-Shop Bundle Columns & Sequence
-- -----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.seq_bundle_group_no START WITH 1 INCREMENT BY 1;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS bundle_group_id text,
  ADD COLUMN IF NOT EXISTS bundle_sequence integer,
  ADD COLUMN IF NOT EXISTS bundle_shop_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS bundle_hop_distance_km numeric,
  ADD COLUMN IF NOT EXISTS bundle_hop_fee numeric(10,2) NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_orders_bundle_group_id
  ON public.orders (bundle_group_id, bundle_sequence)
  WHERE bundle_group_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Rider Bonus Wallet Accounts & Audit Events Tables (RLS Protected)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rider_bonus_accounts (
  rider_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  total_earned numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_earned >= 0),
  converted_to_credit numeric(12,2) NOT NULL DEFAULT 0 CHECK (converted_to_credit >= 0),
  paid_monthly numeric(12,2) NOT NULL DEFAULT 0 CHECK (paid_monthly >= 0),
  available_balance numeric(12,2) NOT NULL DEFAULT 0 CHECK (available_balance >= 0),
  qualifying_single_count integer NOT NULL DEFAULT 0 CHECK (qualifying_single_count >= 0),
  unpaired_single_count integer NOT NULL DEFAULT 0 CHECK (unpaired_single_count >= 0),
  multishop_jobs_count integer NOT NULL DEFAULT 0 CHECK (multishop_jobs_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.rider_bonus_accounts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.rider_bonus_events (
  id bigserial PRIMARY KEY,
  rider_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (
    event_type IN ('qualifying_single', 'earn_pair', 'earn_multishop', 'convert_to_credit', 'monthly_payout')
  ),
  amount numeric(12,2) NOT NULL DEFAULT 0,
  balance_after numeric(12,2) NOT NULL DEFAULT 0,
  order_id bigint REFERENCES public.orders(id) ON DELETE SET NULL,
  bundle_group_id text,
  description text NOT NULL,
  external_reference text UNIQUE,
  created_by bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rider_bonus_events_rider_created
  ON public.rider_bonus_events (rider_id, created_at DESC, id DESC);

ALTER TABLE public.rider_bonus_events ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 3. Smooth Inter-Shop Hop Fee Formula (Option 1: <= 1.0 km = +5฿, > 1.0 km = 5฿ + 5฿/km)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_calc_bundle_hop_fee(p_hop_distance_km numeric)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_d numeric := GREATEST(0, ROUND(COALESCE(p_hop_distance_km, 0), 3));
  v_extra_km integer;
BEGIN
  IF v_d <= 1.000 THEN
    RETURN 5;
  END IF;
  v_extra_km := CEIL(v_d - 1.000)::integer;
  RETURN 5 + (GREATEST(1, v_extra_km) * 5);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_calc_bundle_hop_fee(numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_calc_bundle_hop_fee(numeric) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Partial Cancellation / Rejection Rebalancer for Multi-Shop Bundles
--    (Cancels/refunds ONLY the rejected shop while keeping remaining shops active!)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(
  p_bundle_group_id text,
  p_cancelled_order_id bigint,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_canc public.orders%ROWTYPE;
  v_surv record;
  v_prev_lat numeric := NULL;
  v_prev_lng numeric := NULL;
  v_first_lat numeric := NULL;
  v_first_lng numeric := NULL;
  v_last_lat numeric := NULL;
  v_last_lng numeric := NULL;
  v_drop_lat numeric := NULL;
  v_drop_lng numeric := NULL;
  v_ver integer := 1;
  v_surv_cnt integer := 0;
  v_seq integer := 0;
  v_base_dist numeric := 0;
  v_base_fee integer := 0;
  v_hop_dist numeric := 0;
  v_hop_fee integer := 0;
  v_pf integer := 0;
  v_food_total numeric := 0;
  v_new_total numeric := 0;
  v_paid_before numeric := 0;
  v_surv_new_sum numeric := 0;
  v_already_refunded numeric := 0;
  v_refund_amt numeric := 0;
  v_payment_id bigint := NULL;
BEGIN
  IF p_bundle_group_id IS NULL OR btrim(p_bundle_group_id) = '' THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('bundle_rebalance:' || p_bundle_group_id));

  SELECT * INTO v_canc FROM public.orders WHERE id = p_cancelled_order_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Sum total actually paid across the bundle so far
  SELECT COALESCE(SUM(p.amount), 0)::numeric(12,2)
    INTO v_paid_before
  FROM public.payments p
  JOIN public.orders o ON o.id = p.order_id
  WHERE o.bundle_group_id = p_bundle_group_id
    AND p.status = 'paid';

  SELECT COALESCE(SUM(rr.amount), 0)::numeric(12,2)
    INTO v_already_refunded
  FROM public.refund_requests rr
  JOIN public.orders o ON o.id = rr.order_id
  WHERE o.bundle_group_id = p_bundle_group_id
    AND rr.status IN ('requested', 'approved', 'paid', 'refunded', 'completed');

  -- Count surviving active sub-orders
  SELECT COUNT(*)::int
    INTO v_surv_cnt
  FROM public.orders o
  WHERE o.bundle_group_id = p_bundle_group_id
    AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);

  IF v_surv_cnt > 0 THEN
    -- Determine first and last surviving stops for GREATEST(stop1->customer, stopLast->customer)
    SELECT o.pickup_lat, o.pickup_lng, o.drop_lat, o.drop_lng, COALESCE(o.pricing_version, 1)
      INTO v_first_lat, v_first_lng, v_drop_lat, v_drop_lng, v_ver
    FROM public.orders o
    WHERE o.bundle_group_id = p_bundle_group_id
      AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
    ORDER BY COALESCE(o.bundle_sequence, 1) ASC, o.id ASC
    LIMIT 1;

    SELECT o.pickup_lat, o.pickup_lng
      INTO v_last_lat, v_last_lng
    FROM public.orders o
    WHERE o.bundle_group_id = p_bundle_group_id
      AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
    ORDER BY COALESCE(o.bundle_sequence, 1) DESC, o.id DESC
    LIMIT 1;

    IF v_first_lat IS NOT NULL AND v_drop_lat IS NOT NULL THEN
      v_base_dist := GREATEST(
        public.fn_distance_km(v_first_lat, v_first_lng, v_drop_lat, v_drop_lng),
        public.fn_distance_km(COALESCE(v_last_lat, v_first_lat), COALESCE(v_last_lng, v_first_lng), v_drop_lat, v_drop_lng)
      );
      v_base_fee := public.fn_delivery_fee(v_base_dist, v_ver);
    END IF;

    FOR v_surv IN
      SELECT o.*
      FROM public.orders o
      WHERE o.bundle_group_id = p_bundle_group_id
        AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      ORDER BY COALESCE(o.bundle_sequence, 1) ASC, o.id ASC
      FOR UPDATE
    LOOP
      v_seq := v_seq + 1;
      v_food_total := CASE
        WHEN COALESCE(v_surv.vat_enabled, false) AND COALESCE(v_surv.vat_mode, 'exclusive') = 'exclusive'
          THEN ROUND(COALESCE(v_surv.subtotal, 0) + COALESCE(v_surv.vat_amount, 0), 2)
        ELSE ROUND(COALESCE(v_surv.subtotal, 0), 2)
      END;

      IF v_seq = 1 THEN
        v_hop_dist := 0;
        v_hop_fee := v_base_fee;
        v_pf := 2;
      ELSE
        IF v_prev_lat IS NOT NULL AND v_surv.pickup_lat IS NOT NULL THEN
          v_hop_dist := public.fn_distance_km(v_prev_lat, v_prev_lng, v_surv.pickup_lat, v_surv.pickup_lng);
        ELSE
          v_hop_dist := 0.5;
        END IF;
        v_hop_fee := public.fn_calc_bundle_hop_fee(v_hop_dist);
        v_pf := 0;
      END IF;

      v_new_total := GREATEST(0, ROUND(v_food_total + v_hop_fee + v_pf - COALESCE(v_surv.coin_discount_amount, 0), 2));
      v_surv_new_sum := v_surv_new_sum + v_new_total;

      UPDATE public.orders
      SET bundle_sequence = v_seq,
          bundle_shop_count = v_surv_cnt,
          bundle_hop_distance_km = CASE WHEN v_seq = 1 THEN 0 ELSE v_hop_dist END,
          bundle_hop_fee = CASE WHEN v_seq = 1 THEN 0 ELSE v_hop_fee END,
          distance_km = CASE WHEN v_seq = 1 THEN v_base_dist ELSE v_hop_dist END,
          delivery_fee = v_hop_fee,
          rider_payout = v_hop_fee,
          platform_fee = v_pf,
          total_amount = v_new_total
      WHERE id = v_surv.id;

      v_prev_lat := v_surv.pickup_lat;
      v_prev_lng := v_surv.pickup_lng;
    END LOOP;
  END IF;

  -- If the bundle had already been paid via PromptPay QR, auto-queue the exact partial/full refund delta
  IF v_canc.payment_method <> 'cash'::public.payment_method
     AND v_paid_before > 0 THEN
    v_refund_amt := GREATEST(0, ROUND(v_paid_before - v_already_refunded - v_surv_new_sum, 2));
    IF v_refund_amt > 0
       AND NOT EXISTS (
         SELECT 1 FROM public.refund_requests rr
         WHERE rr.order_id = p_cancelled_order_id
           AND rr.status IN ('requested', 'approved', 'paid', 'refunded', 'completed')
       ) THEN
      SELECT p.id INTO v_payment_id
      FROM public.payments p
      JOIN public.orders o ON o.id = p.order_id
      WHERE o.bundle_group_id = p_bundle_group_id
        AND p.status = 'paid'
      ORDER BY (p.order_id = p_cancelled_order_id) DESC, p.id DESC
      LIMIT 1;

      INSERT INTO public.refund_requests (order_id, payment_id, customer_id, amount, reason, status, requested_at)
      VALUES (
        p_cancelled_order_id,
        v_payment_id,
        v_canc.customer_id,
        v_refund_amt,
        COALESCE(NULLIF(btrim(p_reason), ''), 'คืนเงินส่วนร้านค้าที่ถูกยกเลิกในชุดสั่งพ่วง #' || p_bundle_group_id),
        'requested',
        now()
      );

      PERFORM public.fn_notify_active_admins(
        'refunds.resolve',
        'payment'::public.notif_type,
        '💸 คิวคืนเงินเฉพาะร้านที่ยกเลิก (งานพ่วง) ฿' || to_char(v_refund_amt, 'FM999,999,990.00'),
        'ชุดงานพ่วง ' || p_bundle_group_id || ' ออเดอร์ ' || COALESCE(v_canc.order_no, '#' || p_cancelled_order_id::text) || ' ถูกยกเลิก (ร้านที่เหลือยังจัดส่งปกติ)',
        p_cancelled_order_id,
        jsonb_build_object(
          'event', 'admin_refund_requested',
          'order_id', p_cancelled_order_id,
          'bundle_group_id', p_bundle_group_id,
          'amount', v_refund_amt,
          'action_url', '/(admin)/ledger?tab=refunds',
          'target_app_variant', 'admin'
        )
      );
    END IF;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(text, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(text, bigint, text) TO service_role;

-- -----------------------------------------------------------------------------
-- 5. Atomic Multi-Shop Order Placement RPC (1..5 Open Shops, Optimal Route,
--    <= 5 km Hop Radius, Single 2฿ Platform Fee, <= 500฿ Cash Cap)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_place_multi_shop_food_order(
  p_shops jsonb,
  p_address_id bigint,
  p_payment_method public.payment_method,
  p_note text DEFAULT NULL,
  p_drop_lat numeric DEFAULT NULL,
  p_drop_lng numeric DEFAULT NULL,
  p_drop_address text DEFAULT NULL,
  p_drop_detail text DEFAULT NULL,
  p_contact_phone text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust bigint := public.fn_uid();
  v_user_phone text;
  v_is_blacklisted boolean := false;
  v_norm_user_phone text;
  v_norm_addr_phone text;
  v_ban public.banned_phones%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_drop_lat numeric;
  v_drop_lng numeric;
  v_drop_addr text;
  v_drop_detail text;
  v_contact_phone text;
  v_shop_cnt integer;
  v_bundle_group_id text;
  v_ver integer;
  v_fin_cfg jsonb := '{}'::jsonb;
  v_merch_pf_cfg numeric := 2.00;
  v_status public.order_status;

  v_visited bigint[] := '{}'::bigint[];
  v_ordered_mids bigint[] := '{}'::bigint[];
  v_cur_lat numeric := NULL;
  v_cur_lng numeric := NULL;
  v_best_mid bigint;
  v_best_score numeric;
  v_cand record;

  v_first_lat numeric;
  v_first_lng numeric;
  v_last_lat numeric;
  v_last_lng numeric;
  v_base_dist numeric;
  v_base_fee integer;

  v_idx integer;
  v_mid bigint;
  v_shop_elem jsonb;
  v_items jsonb;
  v_shop_note text;
  m public.merchant_profiles%ROWTYPE;
  v_dist_to_cust numeric;
  v_hop_dist numeric;
  v_hop_fee integer;
  v_pf integer;
  v_sub numeric;
  v_promo record;
  v_promo_id bigint;
  v_promo_discount numeric;
  v_promo_title text;
  v_promo_gift text;
  v_net_sub numeric;
  v_pre_vat numeric;
  v_vat_amt numeric;
  v_food_total numeric;
  v_gp numeric;
  v_gp_amt numeric;
  v_merch_payout numeric;
  v_sub_total_amt numeric;
  v_final_note text;
  v_stock_payload jsonb;
  v_stock_res jsonb;

  v_grand_total numeric := 0;
  v_total_delivery_fee integer := 0;
  v_total_food_amount numeric := 0;
  v_order_id bigint;
  v_primary_order_id bigint := NULL;
  v_order_ids bigint[] := '{}'::bigint[];
  v_stops_out jsonb := '[]'::jsonb;
  v_oi_id bigint;
  it jsonb;
  v_name varchar;
  v_price numeric;
  v_qty integer;
  v_extra numeric;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  SELECT u.phone INTO v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted
  FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การสั่งซื้อ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501';
  END IF;

  IF p_shops IS NULL OR jsonb_typeof(p_shops) <> 'array' THEN
    RAISE EXCEPTION 'รูปแบบรายการร้านค้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  v_shop_cnt := jsonb_array_length(p_shops);
  IF v_shop_cnt < 1 OR v_shop_cnt > 5 THEN
    RAISE EXCEPTION 'สามารถเลือกซื้ออาหาร/สินค้าได้ตั้งแต่ 1 ถึงสูงสุด 5 ร้านค้าต่อครั้งเท่านั้น' USING ERRCODE = '22023';
  END IF;

  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกพร้อมเพย์ QR หรือเงินสด';
  END IF;

  -- Resolve delivery drop-off coordinates
  IF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
    SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
    IF FOUND THEN
      v_drop_lat := a.lat;
      v_drop_lng := a.lng;
      v_drop_addr := a.address_text;
      v_drop_detail := a.detail;
      v_contact_phone := COALESCE(NULLIF(btrim(a.contact_phone), ''), NULLIF(btrim(p_contact_phone), ''), v_user_phone);
    END IF;
  END IF;

  IF v_drop_lat IS NULL OR v_drop_lng IS NULL THEN
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL THEN
      RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023';
    END IF;
    v_drop_lat := p_drop_lat;
    v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := public.fn_normalize_thai_phone(v_contact_phone);
  SELECT * INTO v_ban FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501';
  END IF;

  -- Validate distinct merchants, open status, coordinates, and customer max range (<= 25 km)
  IF (
    SELECT COUNT(DISTINCT (elem->>'merchant_id')::bigint)
    FROM jsonb_array_elements(p_shops) elem
    WHERE (elem->>'merchant_id') ~ '^[0-9]+$'
  ) <> v_shop_cnt THEN
    RAISE EXCEPTION 'พบร้านค้าซ้ำกันหรือรหัสร้านค้าไม่ถูกต้องในชุดคำสั่งซื้อ' USING ERRCODE = '22023';
  END IF;

  FOR v_cand IN
    SELECT
      (elem->>'merchant_id')::bigint AS mid,
      elem->'items' AS items,
      ord::int AS orig_idx
    FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
  LOOP
    IF v_cand.items IS NULL OR jsonb_typeof(v_cand.items) <> 'array' OR jsonb_array_length(v_cand.items) = 0 THEN
      RAISE EXCEPTION 'มีร้านค้าที่ยังไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO m FROM public.merchant_profiles WHERE user_id = v_cand.mid;
    IF NOT FOUND OR NOT m.is_verified THEN
      RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน (ID %)', v_cand.mid USING ERRCODE = '22023';
    END IF;
    IF NOT public.fn_effective_merchant_is_open(m.user_id, m.is_open, m.manual_override_state, m.manual_override_window_key) THEN
      RAISE EXCEPTION 'ร้าน "%" ปิดทำการชั่วคราวแล้ว กรุณานำออกจากตะกร้าพ่วงหรือเลือกร้านที่เปิดอยู่', COALESCE(m.shop_name, '#' || m.user_id::text)
        USING ERRCODE = '22023';
    END IF;
    IF m.lat IS NULL OR m.lng IS NULL THEN
      RAISE EXCEPTION 'ร้าน "%" ยังไม่ได้ปักหมุดพิกัดร้านค้า ไม่สามารถคำนวณระยะทางพ่วงได้', COALESCE(m.shop_name, '#' || m.user_id::text)
        USING ERRCODE = '22023';
    END IF;
    v_dist_to_cust := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist_to_cust > 25.0 THEN
      RAISE EXCEPTION 'ร้าน "%" อยู่นอกพื้นที่จัดส่ง 25 กม. (ห่าง % กม.)', COALESCE(m.shop_name, '#' || m.user_id::text), v_dist_to_cust
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Optimal Route Sequencing: Start from shop farthest from customer, then sweep nearest-next toward customer (no backtracking!)
  SELECT mp.user_id, mp.lat, mp.lng
    INTO v_best_mid, v_cur_lat, v_cur_lng
  FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
  JOIN public.merchant_profiles mp ON mp.user_id = (elem->>'merchant_id')::bigint
  ORDER BY public.fn_distance_km(mp.lat, mp.lng, v_drop_lat, v_drop_lng) DESC, ord ASC
  LIMIT 1;

  v_ordered_mids := array_append(v_ordered_mids, v_best_mid);
  v_visited := array_append(v_visited, v_best_mid);
  v_first_lat := v_cur_lat;
  v_first_lng := v_cur_lng;
  v_last_lat := v_cur_lat;
  v_last_lng := v_cur_lng;

  WHILE cardinality(v_ordered_mids) < v_shop_cnt LOOP
    v_best_mid := NULL;
    v_best_score := NULL;

    FOR v_cand IN
      SELECT
        mp.user_id AS mid,
        mp.lat,
        mp.lng,
        mp.shop_name,
        public.fn_distance_km(v_cur_lat, v_cur_lng, mp.lat, mp.lng) AS hop_km,
        public.fn_distance_km(mp.lat, mp.lng, v_drop_lat, v_drop_lng) AS cust_km,
        ord::int AS orig_idx
      FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
      JOIN public.merchant_profiles mp ON mp.user_id = (elem->>'merchant_id')::bigint
      WHERE NOT (mp.user_id = ANY(v_visited))
      ORDER BY
        public.fn_distance_km(v_cur_lat, v_cur_lng, mp.lat, mp.lng) ASC,
        public.fn_distance_km(mp.lat, mp.lng, v_drop_lat, v_drop_lng) DESC,
        ord ASC
      LIMIT 1
    LOOP
      v_best_mid := v_cand.mid;
      v_cur_lat := v_cand.lat;
      v_cur_lng := v_cand.lng;
      v_last_lat := v_cand.lat;
      v_last_lng := v_cand.lng;
    END LOOP;

    v_ordered_mids := array_append(v_ordered_mids, v_best_mid);
    v_visited := array_append(v_visited, v_best_mid);
  END LOOP;

  v_ver := COALESCE((SELECT value::integer FROM public.app_settings WHERE key = 'pricing_version'), 1);
  BEGIN
    SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb)
      INTO v_fin_cfg
    FROM public.app_settings
    WHERE key = 'platform_finance_settings_v1';
  EXCEPTION WHEN OTHERS THEN
    v_fin_cfg := '{}'::jsonb;
  END;

  IF COALESCE((v_fin_cfg->>'merchant_fee_enabled')::boolean, true) = false THEN
    v_merch_pf_cfg := 0;
  ELSE
    v_merch_pf_cfg := GREATEST(0, COALESCE((v_fin_cfg->>'merchant_flat_fee')::numeric, 2.00));
  END IF;

  -- Base delivery fee: GREATEST(stop1 -> customer, stopLast -> customer) via Plan A 7-tier table
  v_base_dist := GREATEST(
    public.fn_distance_km(v_first_lat, v_first_lng, v_drop_lat, v_drop_lng),
    public.fn_distance_km(v_last_lat, v_last_lng, v_drop_lat, v_drop_lng)
  );
  v_base_fee := public.fn_delivery_fee(v_base_dist, v_ver);

  v_bundle_group_id := CASE
    WHEN v_shop_cnt >= 2 THEN
      'DB' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' || lpad(nextval('public.seq_bundle_group_no')::text, 6, '0')
    ELSE NULL
  END;

  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  v_cur_lat := NULL;
  v_cur_lng := NULL;

  FOR v_idx IN 1..v_shop_cnt LOOP
    v_mid := v_ordered_mids[v_idx];

    SELECT elem INTO v_shop_elem
    FROM jsonb_array_elements(p_shops) elem
    WHERE (elem->>'merchant_id')::bigint = v_mid
    LIMIT 1;

    v_items := v_shop_elem->'items';
    v_shop_note := NULLIF(btrim(COALESCE(v_shop_elem->>'note', p_note, '')), '');

    SELECT * INTO m FROM public.merchant_profiles WHERE user_id = v_mid;

    IF v_idx = 1 THEN
      v_hop_dist := 0;
      v_hop_fee := v_base_fee;
      v_pf := 2;
    ELSE
      v_hop_dist := public.fn_distance_km(v_cur_lat, v_cur_lng, m.lat, m.lng);
      IF v_hop_dist > 5.0 THEN
        RAISE EXCEPTION 'ร้าน "%" อยู่ห่างจากร้านก่อนหน้าเกินรัศมีสั่งพ่วง 5 กม. (ระยะจริง % กม.) กรุณาเลือกร้านในรัศมีไม่เกิน 5 กม.',
          COALESCE(m.shop_name, '#' || m.user_id::text), v_hop_dist
          USING ERRCODE = '22023';
      END IF;
      v_hop_fee := public.fn_calc_bundle_hop_fee(v_hop_dist);
      v_pf := 0;
    END IF;

    -- Deduct tracked stock atomically
    PERFORM pg_advisory_xact_lock(hashtext(v_mid::text));
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'menu_item_id', (elem->>'item_id')::bigint,
      'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1)))
    )), '[]'::jsonb)
      INTO v_stock_payload
    FROM jsonb_array_elements(v_items) AS elem
    WHERE (elem->>'item_id') ~ '^[0-9]+$'
      AND EXISTS (SELECT 1 FROM public.menu_items mi WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = v_mid);

    v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
    IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN
      RAISE EXCEPTION 'ร้าน "%": %', COALESCE(m.shop_name, '#' || v_mid::text), COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ')
        USING ERRCODE = '22023';
    END IF;

    v_sub := public.fn_calc_subtotal(v_mid, v_items);
    v_promo_id := NULL;
    v_promo_discount := 0;
    v_promo_title := NULL;
    v_promo_gift := NULL;

    SELECT * INTO v_promo FROM public.fn_calc_merchant_promo_discount(v_mid, v_items, v_sub) LIMIT 1;
    IF FOUND THEN
      v_promo_id := v_promo.promotion_id;
      v_promo_discount := LEAST(v_sub, GREATEST(0, ROUND(COALESCE(v_promo.discount_amount, 0), 2)));
      v_promo_title := v_promo.promo_title;
      v_promo_gift := v_promo.free_item_name;
    END IF;

    v_net_sub := ROUND(GREATEST(0, v_sub - v_promo_discount), 2);

    IF COALESCE(m.vat_enabled, false) = true AND COALESCE(m.vat_rate, 0) > 0 THEN
      IF COALESCE(m.vat_mode, 'exclusive') = 'inclusive' THEN
        v_pre_vat := ROUND(v_net_sub / (1 + (m.vat_rate / 100.0)), 2);
        v_vat_amt := ROUND(v_net_sub - v_pre_vat, 2);
        v_food_total := v_net_sub;
      ELSE
        v_pre_vat := v_net_sub;
        v_vat_amt := ROUND(v_net_sub * (m.vat_rate / 100.0), 2);
        v_food_total := ROUND(v_net_sub + v_vat_amt, 2);
      END IF;
    ELSE
      v_pre_vat := v_net_sub;
      v_vat_amt := 0;
      v_food_total := v_net_sub;
    END IF;

    IF v_idx = 1 AND v_shop_cnt = 1 THEN
      v_pf := public.fn_platform_fee(v_net_sub);
    END IF;

    v_sub_total_amt := ROUND(v_food_total + v_hop_fee + v_pf, 2);
    v_grand_total := ROUND(v_grand_total + v_sub_total_amt, 2);
    v_total_delivery_fee := v_total_delivery_fee + v_hop_fee;
    v_total_food_amount := ROUND(v_total_food_amount + v_food_total, 2);

    v_gp := public.fn_get_merchant_monthly_gp_rate(v_mid, now());
    v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
    v_merch_payout := GREATEST(0, ROUND(v_food_total - v_gp_amt - v_merch_pf_cfg, 2));

    v_final_note := v_shop_note;
    IF v_promo_gift IS NOT NULL THEN
      v_final_note := CASE
        WHEN v_final_note IS NULL THEN '[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
        ELSE v_final_note || E'\n[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
      END;
    END IF;

    INSERT INTO public.orders (
      customer_id, merchant_id, service_type, delivery_mode, status,
      pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
      distance_km, pricing_version, delivery_fee, subtotal, platform_fee, merchant_platform_fee, total_amount,
      gp_percent, gp_amount, merchant_payout, rider_payout, payment_method, payment_status, note,
      vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount,
      merchant_tax_id, merchant_tax_name, merchant_tax_branch,
      merchant_promotion_id, merchant_discount_amount, merchant_promotion_title, merchant_free_item_name,
      bundle_group_id, bundle_sequence, bundle_shop_count, bundle_hop_distance_km, bundle_hop_fee
    ) VALUES (
      v_cust, v_mid, 'food', 'delivery', v_status,
      m.lat, m.lng, m.address_text, v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
      CASE WHEN v_idx = 1 THEN v_base_dist ELSE v_hop_dist END,
      v_ver, v_hop_fee, v_net_sub, v_pf, v_merch_pf_cfg, v_sub_total_amt,
      v_gp, v_gp_amt, v_merch_payout, v_hop_fee, p_payment_method, 'unpaid'::public.payment_status, v_final_note,
      COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
      v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code,
      v_promo_id, v_promo_discount, v_promo_title, v_promo_gift,
      v_bundle_group_id,
      CASE WHEN v_shop_cnt >= 2 THEN v_idx ELSE NULL END,
      v_shop_cnt,
      CASE WHEN v_idx = 1 THEN 0 ELSE v_hop_dist END,
      CASE WHEN v_idx = 1 THEN 0 ELSE v_hop_fee END
    ) RETURNING id INTO v_order_id;

    IF v_idx = 1 THEN
      v_primary_order_id := v_order_id;
    END IF;
    v_order_ids := array_append(v_order_ids, v_order_id);

    IF v_promo_id IS NOT NULL THEN
      PERFORM set_config('dumri.allow_promo_counter_update', '1', true);
      UPDATE public.merchant_promotions SET order_used_count = order_used_count + 1 WHERE id = v_promo_id;
    END IF;

    FOR it IN SELECT value FROM jsonb_array_elements(v_items) AS x(value) LOOP
      SELECT mi.name, GREATEST(0, mi.price) INTO v_name, v_price
      FROM public.menu_items mi
      WHERE mi.id = (it->>'item_id')::bigint AND mi.merchant_id = v_mid;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายในร้าน "%"', COALESCE(m.shop_name, '#' || v_mid::text);
      END IF;
      v_qty := GREATEST(1, LEAST(99, COALESCE((it->>'quantity')::integer, 1)));
      SELECT COALESCE(SUM(GREATEST(0, o.extra_price)), 0) INTO v_extra
      FROM public.options o
      JOIN public.option_groups og ON og.id = o.group_id
      WHERE og.item_id = (it->>'item_id')::bigint
        AND o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));

      INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
      VALUES (v_order_id, (it->>'item_id')::bigint, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', ''))
      RETURNING id INTO v_oi_id;

      INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
      SELECT v_oi_id, o.name, GREATEST(0, o.extra_price)
      FROM public.options o
      JOIN public.option_groups og ON og.id = o.group_id
      WHERE og.item_id = (it->>'item_id')::bigint
        AND o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
    END LOOP;

    IF v_status = 'placed'::public.order_status THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_mid,
        'order'::public.notif_type,
        CASE WHEN v_shop_cnt >= 2 THEN '🛍️ มีออเดอร์สั่งพ่วงใหม่ (เงินสด)' ELSE 'มีออเดอร์ใหม่เข้ามา (เงินสด)' END,
        'ยอดอาหารร้านคุณ ฿' || round(v_food_total)::text ||
          CASE WHEN v_shop_cnt >= 2 THEN ' (จุดแวะที่ ' || v_idx::text || '/' || v_shop_cnt::text || ')' ELSE '' END,
        v_order_id,
        jsonb_build_object(
          'event', 'merchant_new_order_cash',
          'order_id', v_order_id,
          'bundle_group_id', v_bundle_group_id,
          'bundle_sequence', v_idx,
          'bundle_shop_count', v_shop_cnt,
          'total_amount', v_sub_total_amt,
          'subtotal', v_net_sub,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'merchant'
        )
      );
    END IF;

    v_stops_out := v_stops_out || jsonb_build_array(
      jsonb_build_object(
        'order_id', v_order_id,
        'merchant_id', v_mid,
        'shop_name', COALESCE(m.shop_name, 'ร้านค้า'),
        'sequence', v_idx,
        'hop_distance_km', CASE WHEN v_idx = 1 THEN v_base_dist ELSE v_hop_dist END,
        'delivery_fee', v_hop_fee,
        'food_total', v_food_total,
        'platform_fee', v_pf,
        'sub_total_amount', v_sub_total_amt
      )
    );

    v_cur_lat := m.lat;
    v_cur_lng := m.lng;
  END LOOP;

  -- Enforce <= 500 THB cash cap across the ENTIRE bundle!
  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_grand_total > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อรวมทุกร้าน (฿%) เกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์ QR (สแกนจ่ายครั้งเดียวครบทุกร้าน)',
        v_grand_total USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'bundle_group_id', v_bundle_group_id,
    'primary_order_id', v_primary_order_id,
    'order_ids', to_jsonb(v_order_ids),
    'shop_count', v_shop_cnt,
    'base_distance_km', v_base_dist,
    'base_delivery_fee', v_base_fee,
    'total_delivery_fee', v_total_delivery_fee,
    'total_food_amount', v_total_food_amount,
    'platform_fee', 2,
    'grand_total', v_grand_total,
    'stops', v_stops_out
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_place_multi_shop_food_order(jsonb, bigint, public.payment_method, text, numeric, numeric, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_place_multi_shop_food_order(jsonb, bigint, public.payment_method, text, numeric, numeric, text, text, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Single-QR Bundle Payment Unlock (Auto-Verify Slip, Submit Slip, Admin Verify)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_service_record_auto_verified_payment(
  p_order_id bigint,
  p_method text,
  p_amount numeric,
  p_slip_url text,
  p_slip_hash text,
  p_bank_trans_ref text,
  p_verified_provider text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_sib record;
  v_now timestamptz := now();
  v_next_status public.order_status;
  v_method public.payment_method;
  v_pay_id bigint;
  v_first_pay_id bigint := NULL;
  v_slip_path text;
BEGIN
  PERFORM public.fn_assert_slip_not_replayed(p_slip_hash, p_bank_trans_ref, NULL, NULL);

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ORDER_NOT_FOUND', 'status_code', 404, 'error', 'ไม่พบคำสั่งซื้อ');
  END IF;

  v_method := COALESCE(v_o.payment_method, 'promptpay'::public.payment_method);
  v_slip_path := COALESCE(NULLIF(btrim(p_slip_url), ''), 'inline/' || v_o.id::text || '/' || extract(epoch from v_now)::bigint::text || '.jpg');

  IF v_o.bundle_group_id IS NOT NULL THEN
    FOR v_sib IN
      SELECT o.*
      FROM public.orders o
      WHERE o.bundle_group_id = v_o.bundle_group_id
        AND o.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status)
        AND o.payment_status <> 'paid'::public.payment_status
      ORDER BY (o.id = v_o.id) DESC, COALESCE(o.bundle_sequence, 1) ASC, o.id ASC
      FOR UPDATE
    LOOP
      v_next_status := CASE
        WHEN v_sib.status = 'pending_payment'::public.order_status THEN 'placed'::public.order_status
        ELSE v_sib.status
      END;

      INSERT INTO public.payments (
        order_id, method, amount, status, slip_url, slip_hash,
        bank_trans_ref, verified_provider, verified_at, paid_at, payment_part
      ) VALUES (
        v_sib.id,
        v_method,
        ROUND(COALESCE(v_sib.total_amount, 0), 2),
        'paid',
        v_slip_path,
        CASE WHEN v_first_pay_id IS NULL THEN NULLIF(btrim(COALESCE(p_slip_hash, '')), '') ELSE NULL END,
        CASE WHEN v_first_pay_id IS NULL THEN NULLIF(btrim(COALESCE(p_bank_trans_ref, '')), '') ELSE NULL END,
        CASE
          WHEN v_first_pay_id IS NULL THEN NULLIF(btrim(COALESCE(p_verified_provider, '')), '')
          ELSE COALESCE(NULLIF(btrim(p_verified_provider), ''), 'slipok') || ':bundle:' || v_o.bundle_group_id
        END,
        v_now,
        v_now,
        'full'
      )
      RETURNING id INTO v_pay_id;

      IF v_first_pay_id IS NULL THEN
        v_first_pay_id := v_pay_id;
      END IF;

      UPDATE public.orders
      SET payment_status = 'paid'::public.payment_status,
          status = v_next_status
      WHERE id = v_sib.id;
    END LOOP;

    IF v_first_pay_id IS NULL THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'ORDER_STATE_CONFLICT',
        'status_code', 409,
        'error', 'สถานะออเดอร์เปลี่ยนแปลงระหว่างตรวจสลิป (อาจถูกยกเลิกหรือชำระเงินไปแล้ว)'
      );
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'payment'::public.notif_type,
      '✅ ยืนยันชำระเงินชุดสั่งพ่วงสำเร็จ!',
      'ตรวจสลิปเรียบร้อยแล้ว (฿' || to_char(ROUND(COALESCE(p_amount, 0), 2), 'FM999,999,990.00') || ') ส่งออเดอร์ให้ครบทุกร้านทันที',
      v_o.id,
      jsonb_build_object(
        'event', 'payment_approved',
        'order_id', v_o.id,
        'order_no', v_o.order_no,
        'bundle_group_id', v_o.bundle_group_id,
        'target_app_variant', 'customer'
      )
    );

    RETURN jsonb_build_object('ok', true, 'payment_id', v_first_pay_id, 'order_id', v_o.id, 'bundle_group_id', v_o.bundle_group_id, 'status', 'placed');
  END IF;

  -- Standard single-shop order flow
  IF v_o.payment_status = 'paid'::public.payment_status
     OR v_o.status NOT IN ('pending_payment'::public.order_status, 'placed'::public.order_status) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'ORDER_STATE_CONFLICT',
      'status_code', 409,
      'error', 'สถานะออเดอร์เปลี่ยนแปลงระหว่างตรวจสลิป (อาจถูกยกเลิกหรือชำระเงินไปแล้ว)'
    );
  END IF;

  v_next_status := CASE
    WHEN v_o.status = 'pending_payment'::public.order_status THEN 'placed'::public.order_status
    ELSE v_o.status
  END;

  INSERT INTO public.payments (
    order_id, method, amount, status, slip_url, slip_hash,
    bank_trans_ref, verified_provider, verified_at, paid_at, payment_part
  ) VALUES (
    v_o.id,
    v_method,
    ROUND(COALESCE(p_amount, 0), 2),
    'paid',
    v_slip_path,
    NULLIF(btrim(COALESCE(p_slip_hash, '')), ''),
    NULLIF(btrim(COALESCE(p_bank_trans_ref, '')), ''),
    NULLIF(btrim(COALESCE(p_verified_provider, '')), ''),
    v_now,
    v_now,
    'full'
  )
  RETURNING id INTO v_pay_id;

  UPDATE public.orders
  SET payment_status = 'paid'::public.payment_status,
      status = v_next_status
  WHERE id = v_o.id;

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_o.customer_id,
    'payment'::public.notif_type,
    '✅ ยืนยันการชำระเงินอัตโนมัติสำเร็จ',
    'ระบบตรวจสลิปกับธนาคารเรียบร้อยแล้ว (฿' || to_char(ROUND(COALESCE(p_amount, 0), 2), 'FM999,999,990.00') || ')',
    v_o.id,
    jsonb_build_object(
      'event', 'payment_approved',
      'order_id', v_o.id,
      'order_no', v_o.order_no,
      'target_app_variant', 'customer'
    )
  );

  RETURN jsonb_build_object('ok', true, 'payment_id', v_pay_id, 'order_id', v_o.id, 'status', v_next_status::text);
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'UNIQUE_VIOLATION', 'status_code', 409, 'error', SQLERRM);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_service_record_auto_verified_payment(bigint, text, numeric, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_service_record_auto_verified_payment(bigint, text, numeric, text, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_submit_payment(
  p_order_id bigint,
  p_method public.payment_method,
  p_slip_url text,
  p_slip_hash text,
  p_bank_trans_ref text
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_o public.orders%ROWTYPE;
  v_payment_id bigint;
  v_slip text := btrim(COALESCE(p_slip_url, ''));
  v_slip_hash text := NULLIF(btrim(COALESCE(p_slip_hash, '')), '');
  v_trans_ref text := NULLIF(btrim(COALESCE(p_bank_trans_ref, '')), '');
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_method IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลการชำระเงินไม่ครบ' USING ERRCODE = '22023';
  END IF;
  IF p_method NOT IN ('transfer'::public.payment_method, 'promptpay'::public.payment_method) THEN
    RAISE EXCEPTION 'ขณะนี้รองรับการส่งหลักฐานโอนเงินหรือพร้อมเพย์เท่านั้น' USING ERRCODE = '22023';
  END IF;
  IF length(v_slip) < 5 OR length(v_slip) > 500 THEN
    RAISE EXCEPTION 'กรุณาแนบหลักฐานการชำระเงินที่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_slip_hash IS NULL OR length(v_slip_hash) < 16 THEN
    RAISE EXCEPTION 'ไม่พบรหัสตรวจสอบความถูกต้องของรูปสลิป กรุณาเลือกรูปสลิปใหม่อีกครั้ง' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND customer_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;
  IF v_o.status NOT IN ('pending_payment'::public.order_status, 'placed'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่รองรับการส่งหลักฐานชำระเงิน';
  END IF;
  IF v_o.payment_method IS DISTINCT FROM p_method THEN
    RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์';
  END IF;
  IF v_o.payment_status = 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ชำระครบแล้ว';
  END IF;

  IF v_o.bundle_group_id IS NOT NULL THEN
    v_part := 'full';
    SELECT COALESCE(SUM(round(o.total_amount, 2)), round(v_o.total_amount, 2))
      INTO v_amount
    FROM public.orders o
    WHERE o.bundle_group_id = v_o.bundle_group_id
      AND o.customer_id = v_me
      AND o.payment_status <> 'paid'::public.payment_status
      AND o.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status);
  ELSIF v_o.payment_plan = 'deposit' THEN
    IF EXISTS (SELECT 1 FROM public.payments WHERE order_id = p_order_id AND payment_part = 'deposit' AND status = 'paid') THEN
      v_part := 'balance';
      v_amount := round(v_o.total_amount - round(v_o.total_amount / 2, 2), 2);
    ELSE
      v_part := 'deposit';
      v_amount := round(v_o.total_amount / 2, 2);
    END IF;
  ELSE
    v_part := 'full';
    v_amount := round(v_o.total_amount, 2);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments
    WHERE order_id = p_order_id AND payment_part = v_part AND status IN ('pending', 'paid')
  ) THEN
    RAISE EXCEPTION 'งวดนี้มีรายการชำระเงินที่กำลังตรวจสอบหรือชำระแล้ว';
  END IF;

  IF v_slip !~ ('^' || v_me::text || '/' || p_order_id::text || '/[^/]+$') THEN
    RAISE EXCEPTION 'ตำแหน่งไฟล์หลักฐานไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects so WHERE so.bucket_id = 'payment-slips' AND so.name = v_slip) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์หลักฐานในระบบ กรุณาอัปโหลดใหม่' USING ERRCODE = '22023';
  END IF;

  PERFORM public.fn_assert_slip_not_replayed(v_slip_hash, v_trans_ref, NULL, NULL);

  BEGIN
    INSERT INTO public.payments (order_id, method, amount, status, slip_url, payment_part, slip_hash, bank_trans_ref)
    VALUES (p_order_id, p_method, v_amount, 'pending', v_slip, v_part, v_slip_hash, v_trans_ref)
    RETURNING id INTO v_payment_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ตรวจพบการใช้รูปสลิปซ้ำกับรายการอื่น ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ กรุณาแนบสลิปโอนเงินฉบับจริง'
      USING ERRCODE = '23505';
  END;

  PERFORM public.fn_notify_active_admins(
    'payments.verify',
    'payment'::public.notif_type,
    '🧾 มีสลิปรอตรวจสอบยอด',
    'ออเดอร์ ' || COALESCE(v_o.bundle_group_id, v_o.order_no, '#' || p_order_id::text) || ' ยอด ฿' || round(v_amount)::text || ' รอแอดมินยืนยันสลิป',
    p_order_id,
    jsonb_build_object(
      'event', 'admin_pending_slip',
      'order_id', p_order_id,
      'bundle_group_id', v_o.bundle_group_id,
      'payment_id', v_payment_id,
      'amount', v_amount,
      'action_url', '/(admin)/verify?tab=slips',
      'target_app_variant', 'admin'
    )
  );

  PERFORM public.fn_log(
    'SUBMIT_PAYMENT',
    'payment',
    v_payment_id,
    'ส่งหลักฐานงวด ' || v_part || ' สำหรับออเดอร์ ' || COALESCE(v_o.bundle_group_id, v_o.order_no, p_order_id::text)
  );
  RETURN v_payment_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_submit_payment(bigint, public.payment_method, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_submit_payment(bigint, public.payment_method, text, text, text) TO authenticated, service_role;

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
  v_order_no text;
  v_bundle_expected numeric;
  v_sib record;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501'; END IF;
  IF p_payment_id IS NULL OR p_ok IS NULL THEN RAISE EXCEPTION 'ข้อมูลตรวจสอบการชำระเงินไม่ครบ' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_payment FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการชำระเงิน'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = v_payment.order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์ที่ผูกกับรายการชำระเงิน'; END IF;
  IF v_payment.status <> 'pending' THEN RAISE EXCEPTION 'รายการชำระเงินนี้ถูกตรวจสอบไปแล้ว'; END IF;
  v_order_no := COALESCE(v_order.bundle_group_id, v_order.order_no, '#' || v_order.id::text);

  IF p_ok THEN
    IF v_order.status IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status) THEN
      RAISE EXCEPTION 'ไม่สามารถยืนยันการชำระเงินของออเดอร์ที่ยกเลิก ร้านปฏิเสธ หรือส่งสำเร็จแล้ว';
    END IF;
    IF v_order.payment_method = 'cash'::public.payment_method THEN RAISE EXCEPTION 'ออเดอร์เงินสดไม่ควรยืนยันผ่านรายการโอนเงิน'; END IF;
    IF v_payment.method IS DISTINCT FROM v_order.payment_method THEN RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์'; END IF;
    IF v_order.payment_status <> 'unpaid'::public.payment_status THEN RAISE EXCEPTION 'สถานะการชำระเงินของออเดอร์ไม่ใช่รอชำระ'; END IF;

    PERFORM public.fn_assert_slip_not_replayed(v_payment.slip_hash, v_payment.bank_trans_ref, 'payments', p_payment_id);

    IF v_order.bundle_group_id IS NOT NULL THEN
      SELECT COALESCE(SUM(round(o.total_amount, 2)), 0)
        INTO v_bundle_expected
      FROM public.orders o
      WHERE o.bundle_group_id = v_order.bundle_group_id
        AND o.payment_status <> 'paid'::public.payment_status
        AND o.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status);

      IF round(v_payment.amount, 2) < round(v_bundle_expected, 2) THEN
        RAISE EXCEPTION 'ยอดชำระไม่ครบตามยอดรวมชุดสั่งพ่วง';
      END IF;

      UPDATE public.payments
      SET status = 'paid',
          amount = round(v_order.total_amount, 2),
          verified_by = v_me,
          paid_at = now()
      WHERE id = p_payment_id;

      UPDATE public.orders
      SET payment_status = 'paid'::public.payment_status,
          status = CASE WHEN status = 'pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END
      WHERE id = v_order.id;

      FOR v_sib IN
        SELECT o.*
        FROM public.orders o
        WHERE o.bundle_group_id = v_order.bundle_group_id
          AND o.id <> v_order.id
          AND o.payment_status <> 'paid'::public.payment_status
          AND o.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status)
        ORDER BY COALESCE(o.bundle_sequence, 1) ASC, o.id ASC
        FOR UPDATE
      LOOP
        INSERT INTO public.payments (
          order_id, method, amount, status, slip_url, verified_by, paid_at, payment_part, verified_provider
        ) VALUES (
          v_sib.id, v_payment.method, round(v_sib.total_amount, 2), 'paid',
          v_payment.slip_url, v_me, now(), 'full', 'admin:bundle:' || v_order.bundle_group_id
        );
        UPDATE public.orders
        SET payment_status = 'paid'::public.payment_status,
            status = CASE WHEN status = 'pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END
        WHERE id = v_sib.id;
      END LOOP;
    ELSIF v_payment.payment_part = 'full' THEN
      IF round(v_payment.amount, 2) <> round(v_order.total_amount, 2) OR v_order.payment_plan <> 'full' THEN
        RAISE EXCEPTION 'ยอดชำระหรือแผนการชำระเงินไม่ตรงกับออเดอร์';
      END IF;
      UPDATE public.payments SET status = 'paid', verified_by = v_me, paid_at = now() WHERE id = p_payment_id;
      UPDATE public.orders SET payment_status = 'paid'::public.payment_status, status = CASE WHEN status = 'pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END WHERE id = v_order.id;
    ELSIF v_payment.payment_part = 'deposit' THEN
      IF v_order.payment_plan <> 'deposit' OR round(v_payment.amount, 2) <> round(v_order.total_amount / 2, 2) THEN
        RAISE EXCEPTION 'ยอดมัดจำไม่ตรงกับออเดอร์';
      END IF;
      IF EXISTS (SELECT 1 FROM public.payments WHERE order_id = v_order.id AND payment_part = 'deposit' AND status = 'paid') THEN
        RAISE EXCEPTION 'ออเดอร์นี้ชำระมัดจำแล้ว';
      END IF;
      UPDATE public.payments SET status = 'paid', verified_by = v_me, paid_at = now() WHERE id = p_payment_id;
    ELSIF v_payment.payment_part = 'balance' THEN
      IF v_order.payment_plan <> 'deposit' OR round(v_payment.amount, 2) <> round(v_order.total_amount - round(v_order.total_amount / 2, 2), 2) OR NOT EXISTS (SELECT 1 FROM public.payments WHERE order_id = v_order.id AND payment_part = 'deposit' AND status = 'paid') THEN
        RAISE EXCEPTION 'ยอดคงเหลือไม่ถูกต้อง หรือยังไม่ยืนยันมัดจำ';
      END IF;
      UPDATE public.payments SET status = 'paid', verified_by = v_me, paid_at = now() WHERE id = p_payment_id;
      UPDATE public.orders SET payment_status = 'paid'::public.payment_status, status = CASE WHEN status = 'pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END WHERE id = v_order.id;
    ELSE
      RAISE EXCEPTION 'ประเภทการชำระเงินไม่ถูกต้อง';
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_order.customer_id, 'payment'::public.notif_type, '✅ แอดมินยืนยันยอดโอนแล้ว',
      'ออเดอร์ ' || v_order_no || ' ยอด ฿' || round(v_payment.amount, 2)::text || ' ยืนยันการชำระเงินเรียบร้อย ระบบส่งออเดอร์ให้ร้านแล้ว',
      v_order.id, jsonb_build_object('event', 'payment_approved', 'order_id', v_order.id, 'order_no', v_order.order_no, 'bundle_group_id', v_order.bundle_group_id, 'target_app_variant', 'customer')
    );
  ELSE
    UPDATE public.payments SET status = 'rejected', verified_by = v_me, paid_at = NULL WHERE id = p_payment_id;
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_order.customer_id, 'payment'::public.notif_type, '❌ สลิปโอนเงินไม่ผ่านการตรวจสอบ',
      'ออเดอร์ ' || v_order_no || ' กรุณาตรวจสอบยอดโอนและแนบหลักฐานสลิปโอนเงินใหม่อีกครั้ง',
      v_order.id, jsonb_build_object('event', 'payment_rejected', 'order_id', v_order.id, 'order_no', v_order.order_no, 'target_app_variant', 'customer')
    );
  END IF;

  PERFORM public.fn_log(CASE WHEN p_ok THEN 'VERIFY_PAYMENT' ELSE 'REJECT_PAYMENT' END, 'payment', p_payment_id, 'ออเดอร์ ID ' || v_order.id || ' งวด ' || v_payment.payment_part);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_verify_payment(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_verify_payment(bigint, boolean) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. Wire Partial Bundle Rebalance into Merchant Reject, Auto-Cancel, & Customer Cancel
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_merchant_set_order_status(
  p_order_id bigint,
  p_new public.order_status,
  p_reason text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_o public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_restore_payload jsonb;
  v_shop_name text;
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
    'ready_for_pickup'::public.order_status,
    'delivered'::public.order_status
  ) THEN
    RAISE EXCEPTION 'ร้านค้าไม่สามารถเปลี่ยนเป็นสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;

  SELECT u.status INTO v_user_status
  FROM public.users u
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE;

  SELECT mp.is_verified, mp.shop_name INTO v_verified, v_shop_name
  FROM public.merchant_profiles mp
  WHERE mp.user_id = v_me
  FOR UPDATE;

  IF v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีร้านค้ายังไม่ผ่านการอนุมัติหรือไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND merchant_id = v_me FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้หรือออเดอร์ไม่ได้เป็นของร้านคุณ' USING ERRCODE = '42501';
  END IF;

  IF p_new IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status)
     AND COALESCE(v_o.is_scheduled, false) = true
     AND v_o.merchant_alert_at IS NOT NULL
     AND now() < v_o.merchant_alert_at THEN
    RAISE EXCEPTION 'ออเดอร์สั่งล่วงหน้าจะเปิดให้กดรับและเริ่มเตรียมเวลา % น. (55 นาทีก่อนเวลานัดรับ)',
      to_char(v_o.merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI')
      USING ERRCODE = '22023';
  END IF;

  IF p_new = 'merchant_accepted' THEN
    IF v_o.status <> 'placed'::public.order_status THEN RAISE EXCEPTION 'รับออเดอร์ได้เฉพาะออเดอร์ที่รอร้านยืนยัน'; END IF;
    IF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;
    UPDATE public.orders SET status = 'merchant_accepted'::public.order_status, accepted_at = now() WHERE id = p_order_id;
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้ารับออเดอร์แล้ว',
      'ร้าน ' || COALESCE(v_shop_name, '') || ' กำลังเตรียมออเดอร์ของคุณ', p_order_id,
      jsonb_build_object('event', 'merchant_accepted', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'merchant_accepted', 'target_app_variant', 'customer'));

  ELSIF p_new = 'merchant_rejected' THEN
    IF v_o.status <> 'placed'::public.order_status THEN RAISE EXCEPTION 'ปฏิเสธได้เฉพาะออเดอร์ที่ยังรอร้านยืนยัน'; END IF;
    IF length(v_reason) < 3 OR length(v_reason) > 500 THEN RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธ 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023'; END IF;
    UPDATE public.orders SET status = 'merchant_rejected'::public.order_status, cancel_reason = v_reason, cancelled_by = v_me, cancelled_at = now() WHERE id = p_order_id;
    UPDATE public.payments SET status = 'rejected', paid_at = NULL WHERE order_id = p_order_id AND status = 'pending';
    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
      INTO v_restore_payload FROM public.order_items oi WHERE oi.order_id = p_order_id AND oi.item_id IS NOT NULL;
    IF jsonb_array_length(v_restore_payload) > 0 THEN PERFORM public.fn_restore_menu_item_stock(v_restore_payload); END IF;

    IF v_o.bundle_group_id IS NOT NULL THEN
      PERFORM public.fn_rebalance_bundle_on_suborder_cancel(
        v_o.bundle_group_id,
        p_order_id,
        'ร้าน "' || COALESCE(v_shop_name, '') || '" ปฏิเสธรับออเดอร์ในชุดสั่งพ่วง: ' || v_reason
      );
      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (v_o.customer_id, 'order'::public.notif_type,
        'ร้าน ' || COALESCE(v_shop_name, '') || ' ไม่สามารถรับออเดอร์ได้ (ร้านอื่นในชุดยังจัดส่งปกติ)',
        'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status THEN ' • ระบบสร้างคิวคืนเงินเฉพาะส่วนร้านนี้ให้อัตโนมัติแล้ว' ELSE ' • ระบบหักยอดเก็บเงินสดของร้านนี้ออกให้อัตโนมัติแล้ว' END,
        p_order_id, jsonb_build_object('event', 'merchant_rejected', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'merchant_rejected', 'target_app_variant', 'customer'));
    ELSE
      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้าไม่สามารถรับออเดอร์ได้',
        'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status THEN ' หากชำระเงินแล้ว กรุณากดขอคืนเงินในหน้าออเดอร์ได้ทันที' ELSE '' END,
        p_order_id, jsonb_build_object('event', 'merchant_rejected', 'order_id', p_order_id, 'order_no', v_o.order_no, 'status', 'merchant_rejected', 'target_app_variant', 'customer'));
    END IF;
    PERFORM public.fn_log('MERCHANT_REJECT_ORDER', 'order', p_order_id, COALESCE(v_o.order_no, p_order_id::text) || ' : ' || v_reason);

  ELSIF p_new = 'preparing' THEN
    IF v_o.status NOT IN ('placed'::public.order_status, 'merchant_accepted'::public.order_status) THEN
      RAISE EXCEPTION 'เริ่มเตรียมอาหารได้เฉพาะออเดอร์ที่รอร้านรับหรือรับออเดอร์แล้วเท่านั้น';
    END IF;
    IF v_o.status = 'placed'::public.order_status AND v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;
    UPDATE public.orders SET status = 'preparing'::public.order_status, accepted_at = COALESCE(accepted_at, now()) WHERE id = p_order_id;
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้ากำลังเตรียมอาหาร',
      'ร้าน ' || COALESCE(v_shop_name, '') || ' รับออเดอร์และเริ่มเตรียมอาหารให้คุณแล้ว', p_order_id,
      jsonb_build_object('event', 'order_preparing', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'preparing', 'target_app_variant', 'customer'));

  ELSIF p_new = 'ready_for_pickup' THEN
    IF v_o.status = 'rider_assigned'::public.order_status THEN
      IF v_o.ready_at IS NOT NULL THEN RAISE EXCEPTION 'แจ้งอาหารพร้อมรับไปแล้ว'; END IF;
      UPDATE public.orders SET ready_at = now() WHERE id = p_order_id;
      IF v_o.rider_id IS NOT NULL THEN
        INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
        VALUES (v_o.rider_id, 'order'::public.notif_type, '🍽️ อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
          'ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text) || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' ทำเสร็จแล้ว เข้ารับได้เลย',
          p_order_id, jsonb_build_object('event', 'rider_food_ready', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'shop_name', COALESCE(v_shop_name, ''), 'channel_id', 'dumri-orders-alert-v2', 'target_app_variant', 'rider'));
      END IF;
      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (v_o.customer_id, 'order'::public.notif_type, 'อาหารพร้อมรับแล้ว',
        'ร้าน ' || COALESCE(v_shop_name, '') || ' เตรียมอาหารเสร็จแล้ว ไรเดอร์กำลังเข้ารับอาหาร', p_order_id,
        jsonb_build_object('event', 'order_ready_for_pickup', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'ready_for_pickup', 'target_app_variant', 'customer'));
    ELSIF v_o.status = 'preparing'::public.order_status THEN
      UPDATE public.orders SET status = 'ready_for_pickup'::public.order_status, ready_at = now() WHERE id = p_order_id;
      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (v_o.customer_id, 'order'::public.notif_type,
        CASE WHEN COALESCE(v_o.delivery_mode, 'delivery') = 'pickup' THEN '🛍️ อาหารทำเสร็จแล้ว มารับที่ร้านได้เลย!' ELSE 'อาหารพร้อมรับแล้ว' END,
        CASE WHEN COALESCE(v_o.delivery_mode, 'delivery') = 'pickup' THEN 'ร้าน ' || COALESCE(v_shop_name, '') || ' เตรียมอาหารเสร็จเรียบร้อยแล้ว เชิญรับที่หน้าร้านได้เลยครับ' ELSE 'ร้าน ' || COALESCE(v_shop_name, '') || ' เตรียมอาหารเสร็จแล้ว' END,
        p_order_id,
        jsonb_build_object('event', 'order_ready_for_pickup', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'ready_for_pickup', 'delivery_mode', COALESCE(v_o.delivery_mode, 'delivery'), 'target_app_variant', 'customer'));
    ELSE
      RAISE EXCEPTION 'แจ้งอาหารพร้อมรับได้หลังเริ่มเตรียมอาหารแล้วเท่านั้น';
    END IF;

  ELSIF p_new = 'delivered' THEN
    IF COALESCE(v_o.delivery_mode, 'delivery') <> 'pickup' THEN
      RAISE EXCEPTION 'ร้านค้าไม่สามารถกดส่งสำเร็จให้ออเดอร์จัดส่งโดยไรเดอร์ได้' USING ERRCODE = '42501';
    END IF;
    IF v_o.status <> 'ready_for_pickup'::public.order_status THEN
      RAISE EXCEPTION 'ลูกค้ารับอาหารได้เมื่อสถานะพร้อมรับเท่านั้น';
    END IF;
    IF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ออเดอร์รับเองต้องยืนยันการชำระเงินก่อนส่งมอบ';
    END IF;
    UPDATE public.orders
    SET status = 'delivered'::public.order_status,
        delivered_at = now(),
        payment_status = CASE WHEN payment_method = 'cash'::public.payment_method THEN 'paid'::public.payment_status ELSE payment_status END
    WHERE id = p_order_id;
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'รับอาหารสำเร็จแล้ว', 'ขอบคุณที่ใช้บริการ DUMRI', p_order_id,
      jsonb_build_object('event', 'order_delivered', 'order_id', p_order_id, 'order_no', v_o.order_no, 'status', 'delivered', 'target_app_variant', 'customer'));
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_merchant_set_order_status(bigint, public.order_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_merchant_set_order_status(bigint, public.order_status, text) TO authenticated, service_role;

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
  v_restore_payload jsonb;
  v_payment_id bigint;
  v_admin_rec record;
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

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;

  IF v_ord.status NOT IN ('placed'::public.order_status, 'pending_payment'::public.order_status)
     OR v_ord.rider_id IS NOT NULL THEN
    RAISE EXCEPTION 'ร้านค้าหรือไรเดอร์รับออเดอร์แล้ว ไม่สามารถยกเลิกได้ (กฎข้อ 26)';
  END IF;

  UPDATE public.orders
  SET status = 'cancelled'::public.order_status,
      cancel_reason = v_reason,
      cancelled_by = v_me,
      cancelled_at = now()
  WHERE id = p_order_id;

  UPDATE public.payments
  SET status = 'rejected', paid_at = NULL
  WHERE order_id = p_order_id AND status = 'pending';

  SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
    INTO v_restore_payload
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND oi.item_id IS NOT NULL;
  IF jsonb_array_length(v_restore_payload) > 0 THEN
    PERFORM public.fn_restore_menu_item_stock(v_restore_payload);
  END IF;

  IF v_ord.bundle_group_id IS NOT NULL THEN
    PERFORM public.fn_rebalance_bundle_on_suborder_cancel(
      v_ord.bundle_group_id,
      p_order_id,
      'ลูกค้ายกเลิกร้านค้าในชุดสั่งพ่วงก่อนร้านรับ: ' || v_reason
    );
  ELSIF v_ord.payment_status = 'paid'::public.payment_status AND COALESCE(v_ord.total_amount, 0) > 0 THEN
    SELECT p.id INTO v_payment_id
    FROM public.payments p
    WHERE p.order_id = p_order_id
    ORDER BY p.id DESC
    LIMIT 1;

    IF NOT EXISTS (
      SELECT 1 FROM public.refund_requests rr
      WHERE rr.order_id = p_order_id AND rr.status IN ('requested', 'approved', 'paid', 'refunded', 'completed')
    ) THEN
      INSERT INTO public.refund_requests (order_id, payment_id, customer_id, amount, reason, status, requested_at)
      VALUES (
        p_order_id,
        v_payment_id,
        v_me,
        ROUND(v_ord.total_amount, 2),
        'ลูกค้ายกเลิกก่อนร้านรับออเดอร์: ' || v_reason,
        'requested',
        now()
      );
    END IF;

    FOR v_admin_rec IN
      SELECT u.id AS admin_uid
      FROM public.users u
      JOIN public.admin_profiles ap ON ap.user_id = u.id
      WHERE u.role = 'admin'::public.user_role
        AND u.status = 'active'::public.user_status
        AND ap.is_active = true
        AND (ap.admin_level = 'owner' OR COALESCE((ap.permissions->>'refunds.resolve')::boolean, false) = true)
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_admin_rec.admin_uid,
        'payment'::public.notif_type,
        '💸 คำขอคืนเงินอัตโนมัติ (ยกเลิกก่อนร้านรับ)',
        'ออเดอร์ ' || COALESCE(v_ord.order_no, '#' || p_order_id::text) || ' ยอด ฿' || ROUND(v_ord.total_amount, 2)::text || ' รอโอนคืนลูกค้า',
        p_order_id,
        jsonb_build_object(
          'event', 'admin_refund_requested',
          'order_id', p_order_id,
          'order_no', v_ord.order_no,
          'amount', ROUND(v_ord.total_amount, 2),
          'target_app_variant', 'admin'
        )
      );
    END LOOP;
  END IF;

  IF v_ord.merchant_id IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (
      v_ord.merchant_id,
      'order'::public.notif_type,
      'ลูกค้ายกเลิกออเดอร์',
      'ออเดอร์ ' || COALESCE(v_ord.order_no, p_order_id::text) || ' ถูกยกเลิกก่อนร้านรับ เหตุผล: ' || v_reason,
      p_order_id,
      jsonb_build_object('event', 'order_cancelled_by_customer', 'order_id', p_order_id, 'target_app_variant', 'merchant')
    );
  END IF;

  PERFORM public.fn_log('CANCEL_ORDER', 'order', p_order_id, COALESCE(v_ord.order_no, p_order_id::text) || ' : ' || v_reason);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_cancel_order_by_customer(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_cancel_order_by_customer(bigint, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. Rider Workload Capacity Lock (>= 3-Shop Bundle Locks Rider Queue),
--    Grouped Bundle Available Jobs Board, Atomic Bundle Accept & Delivery
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_total_active_workload(p_rider_id bigint)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT (
    COALESCE((
      SELECT SUM(
        CASE
          WHEN grp.bundle_key LIKE 'single:%' THEN 1
          WHEN grp.shop_cnt >= 3 THEN 3
          ELSE grp.shop_cnt
        END
      )::int
      FROM (
        SELECT
          COALESCE('bundle:' || ao.bundle_group_id, 'single:' || ao.id::text) AS bundle_key,
          COUNT(*)::int AS shop_cnt
        FROM public.orders ao
        WHERE ao.rider_id = p_rider_id
          AND COALESCE(ao.delivery_mode, 'delivery') <> 'pickup'
          AND ao.status IN (
            'rider_assigned'::public.order_status,
            'picked_up'::public.order_status,
            'delivering'::public.order_status
          )
        GROUP BY COALESCE('bundle:' || ao.bundle_group_id, 'single:' || ao.id::text)
      ) grp
    ), 0)
    +
    (
      SELECT COUNT(*)::int
      FROM public.laundry_orders lo
      WHERE lo.status NOT IN ('completed', 'cancelled')
        AND (
          (lo.leg1_rider_id = p_rider_id AND lo.leg1_status IN ('assigned', 'picked_up'))
          OR (lo.leg2_rider_id = p_rider_id AND lo.leg2_status IN ('assigned', 'picked_up'))
        )
    )
  );
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_total_active_workload(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_total_active_workload(bigint) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs_v2()
RETURNS TABLE(
  id bigint,
  order_no character varying,
  shop_name character varying,
  shop_address text,
  shop_lat numeric,
  shop_lng numeric,
  drop_zone text,
  distance_km numeric,
  rider_payout numeric,
  total_amount numeric,
  payment_method character varying,
  item_count integer,
  ready_at timestamp with time zone,
  subtotal numeric,
  platform_fee numeric,
  service_type character varying,
  vehicle_type character varying,
  required_credit numeric,
  can_accept_now boolean,
  shortfall_amount numeric,
  rider_to_shop_km numeric,
  dispatch_wave integer,
  wave2_opens_at timestamp with time zone
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT
    o.id,
    COALESCE(o.bundle_group_id, o.order_no)::varchar AS order_no,
    CASE
      WHEN b_agg.shop_cnt >= 2 THEN
        ('🛍️ งานพ่วง ' || b_agg.shop_cnt::text || ' ร้าน: ' || COALESCE(NULLIF(btrim(m.shop_name), ''), 'ร้านที่ 1') || ' (+อีก ' || (b_agg.shop_cnt - 1)::text || ' ร้าน)')::varchar
      ELSE
        COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address, 'จุดรับงาน')::varchar
    END AS shop_name,
    COALESCE(NULLIF(btrim(m.address_text), ''), o.pickup_address, '')::text AS shop_address,
    COALESCE(o.pickup_lat, m.lat) AS shop_lat,
    COALESCE(o.pickup_lng, m.lng) AS shop_lng,
    COALESCE(NULLIF(split_part(COALESCE(o.drop_address, ''), ' ', 1), ''), 'ปลายทาง') || ' (พื้นที่ส่ง)' AS drop_zone,
    b_agg.sum_distance_km AS distance_km,
    b_agg.sum_rider_payout AS rider_payout,
    b_agg.sum_total_amount AS total_amount,
    o.payment_method::varchar,
    b_agg.sum_item_count AS item_count,
    COALESCE(o.ready_at, o.accepted_at, o.placed_at) AS ready_at,
    b_agg.sum_subtotal AS subtotal,
    b_agg.sum_platform_fee AS platform_fee,
    COALESCE(o.service_type, 'food')::varchar AS service_type,
    public.fn_order_required_vehicle(o.service_type, o.vehicle_type)::varchar AS vehicle_type,
    calc.req_credit AS required_credit,
    calc.can_accept AS can_accept_now,
    calc.shortfall AS shortfall_amount,
    dist_calc.rider_to_shop_km,
    CASE
      WHEN o.rider_wave2_at IS NOT NULL AND now() < o.rider_wave2_at THEN 1
      ELSE 2
    END::integer AS dispatch_wave,
    o.rider_wave2_at AS wave2_opens_at
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  JOIN public.users rider_user ON rider_user.id = public.fn_my_user_id()
  JOIN public.rider_profiles rp ON rp.user_id = rider_user.id
  CROSS JOIN LATERAL public.fn_rider_credit_policy(rider_user.id) pol
  CROSS JOIN LATERAL (
    SELECT
      COUNT(*)::int AS shop_cnt,
      MIN(bo.id) FILTER (
        WHERE bo.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status, 'placed'::public.order_status)
      ) AS lead_id,
      COALESCE(SUM(COALESCE(bo.distance_km, 0)), 0)::numeric AS sum_distance_km,
      COALESCE(SUM(COALESCE(bo.rider_payout, 0)), 0)::numeric AS sum_rider_payout,
      COALESCE(SUM(COALESCE(bo.total_amount, 0)), 0)::numeric AS sum_total_amount,
      COALESCE(SUM(COALESCE(bo.subtotal, 0)), 0)::numeric AS sum_subtotal,
      COALESCE(SUM(COALESCE(bo.platform_fee, 0)), 0)::numeric AS sum_platform_fee,
      COALESCE(SUM(
        GREATEST(
          (SELECT COUNT(*)::int FROM public.order_items oi WHERE oi.order_id = bo.id),
          CASE WHEN jsonb_typeof(bo.shopping_items) = 'array' THEN jsonb_array_length(bo.shopping_items) ELSE 0 END
        )
      ), 0)::int AS sum_item_count,
      COALESCE(SUM(
        public.fn_required_rider_cash_credit(bo.service_type, bo.subtotal, bo.platform_fee, bo.payment_method::text)
      ), 0)::numeric AS sum_req_credit
    FROM public.orders bo
    WHERE (
      (o.bundle_group_id IS NOT NULL AND bo.bundle_group_id = o.bundle_group_id)
      OR (o.bundle_group_id IS NULL AND bo.id = o.id)
    )
      AND bo.rider_id IS NULL
      AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status)
  ) b_agg
  CROSS JOIN LATERAL (
    SELECT
      CASE
        WHEN COALESCE(o.pickup_lat, m.lat) IS NOT NULL
         AND COALESCE(o.pickup_lng, m.lng) IS NOT NULL
         AND rp.last_lat IS NOT NULL
         AND rp.last_lng IS NOT NULL
          THEN public.fn_distance_km(
            COALESCE(o.pickup_lat, m.lat),
            COALESCE(o.pickup_lng, m.lng),
            rp.last_lat,
            rp.last_lng
          )
        ELSE NULL::numeric
      END AS rider_to_shop_km
  ) dist_calc
  CROSS JOIN LATERAL (
    SELECT
      b_agg.sum_req_credit AS req_credit,
      (b_agg.sum_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= b_agg.sum_req_credit) AS can_accept,
      CASE
        WHEN b_agg.sum_req_credit <= 0 THEN 0::numeric
        ELSE GREATEST(0::numeric, ROUND(b_agg.sum_req_credit - GREATEST(COALESCE(pol.effective_available_credit, 0), 0), 2))
      END AS shortfall
  ) calc
  WHERE auth.uid() IS NOT NULL
    AND public.fn_my_role() = 'rider'::public.user_role
    AND rider_user.auth_uid = auth.uid()
    AND rider_user.role = 'rider'::public.user_role
    AND rider_user.status = 'active'::public.user_status
    AND rp.is_verified = true
    AND rp.is_online = true
    AND pol.is_debt_overdue = false
    AND o.rider_id IS NULL
    AND o.customer_id IS DISTINCT FROM rider_user.id
    AND o.merchant_id IS DISTINCT FROM rider_user.id
    AND (
      o.bundle_group_id IS NULL
      OR o.id = (
        SELECT bo2.id
        FROM public.orders bo2
        WHERE bo2.bundle_group_id = o.bundle_group_id
          AND bo2.rider_id IS NULL
          AND bo2.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
        ORDER BY COALESCE(bo2.bundle_sequence, 1) ASC, bo2.id ASC
        LIMIT 1
      )
    )
    AND public.fn_order_required_vehicle(o.service_type, o.vehicle_type) = public.fn_rider_active_vehicle(rider_user.id)
    AND (
      (COALESCE(o.service_type, 'food') = 'food'
        AND COALESCE(o.delivery_mode, 'delivery') = 'delivery'
        AND o.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
      OR (COALESCE(o.service_type, 'food') IN ('ride', 'parcel', 'express', 'mart')
        AND o.status IN ('placed'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
    )
    AND (
      COALESCE(o.is_scheduled, false) = false
      OR (o.rider_dispatch_at IS NOT NULL AND now() >= o.rider_dispatch_at)
      OR o.rider_scheduled_dispatched_at IS NOT NULL
    )
    AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
    AND (
      CASE
        WHEN o.rider_wave2_at IS NOT NULL AND now() < o.rider_wave2_at THEN
          (
            rider_user.id = ANY(COALESCE(o.rider_wave1_rider_ids, '{}'::bigint[]))
            OR (
              COALESCE(cardinality(o.rider_wave1_rider_ids), 0) < 5
              AND dist_calc.rider_to_shop_km IS NOT NULL
              AND dist_calc.rider_to_shop_km <= 3.0
              AND rp.last_location_at IS NOT NULL
              AND rp.last_location_at >= now() - interval '15 minutes'
            )
          )
        ELSE
          public.fn_is_rider_in_local_district_wave2(
            COALESCE(o.pickup_lat, m.lat),
            COALESCE(o.pickup_lng, m.lng),
            m.zone_id,
            COALESCE(NULLIF(btrim(m.address_text), ''), o.pickup_address, ''),
            rp.last_lat,
            rp.last_lng,
            rp.last_location_at,
            rp.zone_id,
            rp.zone
          )
      END
    )
  ORDER BY
    calc.can_accept DESC,
    dist_calc.rider_to_shop_km ASC NULLS LAST,
    COALESCE(o.ready_at, o.accepted_at, o.placed_at) ASC;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_available_jobs_v2() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_available_jobs_v2() TO authenticated, service_role;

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
  v_rp public.rider_profiles%ROWTYPE;
  v_o public.orders%ROWTYPE;
  v_sib record;
  v_shop_lat numeric := NULL;
  v_shop_lng numeric := NULL;
  v_shop_zone_id bigint := NULL;
  v_shop_addr text := '';
  v_origin_lat numeric;
  v_origin_lng numeric;
  v_dist_km numeric := NULL;
  v_total_busy integer := 0;
  v_bundle_cnt integer := 1;
  v_incoming_slots integer := 1;
  v_required_credit numeric(12,2) := 0;
  v_shortfall numeric(12,2) := 0;
  v_policy record;
  v_need_vehicle text;
  v_my_vehicle text;
  v_svc text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุงานที่ต้องการรับ' USING ERRCODE = '22023';
  END IF;

  SELECT u.status INTO v_user_status
  FROM public.users u
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT rp.* INTO v_rp
  FROM public.rider_profiles rp
  WHERE rp.user_id = v_me
  FOR UPDATE;

  IF NOT FOUND OR v_rp.is_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;
  IF v_rp.is_online IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'กรุณาเปิดรับงานก่อนรับออเดอร์' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_accept:' || v_me::text));
  PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || v_me::text));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบงานนี้';
  END IF;
  v_svc := COALESCE(v_o.service_type, 'food');

  IF v_o.rider_id IS NOT NULL OR NOT (
       (v_svc = 'food' AND COALESCE(v_o.delivery_mode, 'delivery') = 'delivery'
         AND v_o.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
       OR (v_svc IN ('ride', 'parcel', 'express', 'mart')
         AND v_o.status IN ('placed'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
     ) THEN
    RAISE EXCEPTION 'งานนี้ไม่พร้อมรับ หรือมีไรเดอร์ท่านอื่นรับไปแล้ว';
  END IF;

  v_need_vehicle := public.fn_order_required_vehicle(v_svc, v_o.vehicle_type);
  v_my_vehicle := COALESCE(public.fn_rider_active_vehicle(v_me), 'motorcycle');
  IF v_need_vehicle <> v_my_vehicle THEN
    RAISE EXCEPTION '%', CASE WHEN v_need_vehicle = 'car'
      THEN 'งานนี้ต้องใช้รถยนต์ กรุณาสลับเป็นโหมดรถยนต์ก่อนรับงาน'
      ELSE 'งานนี้ต้องใช้รถมอเตอร์ไซค์ (ส่งอาหาร/พัสดุเล็ก) กรุณาสลับเป็นโหมดมอเตอร์ไซค์ก่อนรับงาน' END
      USING ERRCODE = '42501';
  END IF;

  IF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'งานนี้ยังไม่ได้ยืนยันการชำระเงิน';
  END IF;

  IF v_o.merchant_id IS NOT NULL THEN
    SELECT mp.lat, mp.lng, mp.zone_id, COALESCE(mp.address_text, '')
      INTO v_shop_lat, v_shop_lng, v_shop_zone_id, v_shop_addr
    FROM public.merchant_profiles mp
    WHERE mp.user_id = v_o.merchant_id
    LIMIT 1;
  END IF;
  v_origin_lat := COALESCE(v_o.pickup_lat, v_shop_lat);
  v_origin_lng := COALESCE(v_o.pickup_lng, v_shop_lng);

  IF v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND v_rp.last_lat IS NOT NULL AND v_rp.last_lng IS NOT NULL THEN
    v_dist_km := public.fn_distance_km(v_origin_lat, v_origin_lng, v_rp.last_lat, v_rp.last_lng);
  END IF;

  IF v_o.rider_wave2_at IS NOT NULL AND now() < v_o.rider_wave2_at THEN
    IF NOT (
      v_me = ANY(COALESCE(v_o.rider_wave1_rider_ids, '{}'::bigint[]))
      OR (
        COALESCE(cardinality(v_o.rider_wave1_rider_ids), 0) < 5
        AND v_dist_km IS NOT NULL
        AND v_dist_km <= 3.0
        AND v_rp.last_location_at IS NOT NULL
        AND v_rp.last_location_at >= now() - interval '15 minutes'
      )
    ) THEN
      RAISE EXCEPTION 'ออเดอร์นี้อยู่ในช่วง 20 วินาทีแรกสำหรับไรเดอร์ใกล้ร้าน (≤ 3 กม.) กรุณารอสักครู่'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NOT public.fn_is_rider_in_local_district_wave2(
      v_origin_lat,
      v_origin_lng,
      v_shop_zone_id,
      COALESCE(NULLIF(btrim(v_shop_addr), ''), v_o.pickup_address, ''),
      v_rp.last_lat,
      v_rp.last_lng,
      v_rp.last_location_at,
      v_rp.zone_id,
      v_rp.zone
    ) THEN
      RAISE EXCEPTION 'จุดรับงานอยู่นอกรัศมีพื้นที่ให้บริการของคุณ (เกิน 15 กม.) ไม่สามารถรับงานข้ามพื้นที่ได้'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Compute bundle shop count & total required cash credit across all active sibling orders
  IF v_o.bundle_group_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('bundle_accept:' || v_o.bundle_group_id));
    SELECT
      COUNT(*)::int,
      COALESCE(SUM(public.fn_required_rider_cash_credit(bo.service_type, bo.subtotal, bo.platform_fee, bo.payment_method::text)), 0)::numeric(12,2)
      INTO v_bundle_cnt, v_required_credit
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.rider_id IS NULL
      AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status);
  ELSE
    v_bundle_cnt := 1;
    v_required_credit := public.fn_required_rider_cash_credit(v_o.service_type, v_o.subtotal, v_o.platform_fee, v_o.payment_method::text);
  END IF;

  v_incoming_slots := CASE
    WHEN v_bundle_cnt >= 3 THEN 3
    ELSE GREATEST(1, v_bundle_cnt)
  END;

  v_total_busy := public.fn_rider_total_active_workload(v_me);
  IF v_total_busy >= 3 THEN
    RAISE EXCEPTION 'คุณมีงานค้างในคิวครบสูงสุดแล้ว (งานพ่วง ≥ 3 ร้านจะล็อกคิวจนกว่าจะส่งเสร็จ) กรุณาปิดงานเดิมก่อนรับงานใหม่';
  END IF;
  IF (v_total_busy + v_incoming_slots) > 3 THEN
    RAISE EXCEPTION 'งานพ่วง % ร้านต้องใช้ความจุคิว % ช่อง (ขณะนี้คุณมีงานค้างอยู่ % งาน) กรุณาส่งงานเดิมให้เสร็จก่อนรับงานพ่วงชุดนี้',
      v_bundle_cnt, v_incoming_slots, v_total_busy;
  END IF;

  SELECT * INTO v_policy FROM public.fn_rider_credit_policy(v_me);
  IF COALESCE(v_policy.is_debt_overdue, false) THEN
    RAISE EXCEPTION 'บัญชีถูกล็อกชั่วคราวเนื่องจากมียอดเงินสดค้างส่ง ฿% เกิน % ชั่วโมง กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกทันที',
      v_policy.debt_amount, v_policy.lock_hours USING ERRCODE = 'P0001';
  END IF;

  IF v_required_credit > 0 AND COALESCE(v_policy.effective_available_credit, 0) < v_required_credit THEN
    v_shortfall := GREATEST(0, ROUND(v_required_credit - GREATEST(COALESCE(v_policy.effective_available_credit, 0), 0), 2));
    RAISE EXCEPTION 'ยอดเงินเติมรับงานเงินสดไม่เพียงพอ (งานนี้ใช้ ฿% | ยอดเติมใช้ได้ ฿% | ขาดอีก ฿%) กรุณาเติมเงินผ่านพร้อมเพย์ QR หรือโยกโบนัส/รายได้เข้ากระเป๋าเครดิตก่อนครับ',
      v_required_credit, GREATEST(COALESCE(v_policy.effective_available_credit, 0), 0), v_shortfall USING ERRCODE = 'P0001';
  END IF;

  IF v_o.bundle_group_id IS NOT NULL THEN
    FOR v_sib IN
      SELECT bo.*
      FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.rider_id IS NULL
        AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status)
      ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
      FOR UPDATE
    LOOP
      UPDATE public.orders
      SET rider_id = v_me,
          status = 'rider_assigned'::public.order_status,
          accepted_at = COALESCE(accepted_at, now()),
          rider_wave2_notified = true
      WHERE id = v_sib.id AND rider_id IS NULL;

      IF v_sib.merchant_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
        VALUES (
          v_sib.merchant_id, 'order'::public.notif_type, 'ไรเดอร์รับงานพ่วงแล้ว',
          'มีไรเดอร์รับงานจัดส่งชุดสั่งพ่วงแล้ว (จุดแวะที่ ' || COALESCE(v_sib.bundle_sequence, 1)::text || '/' || v_bundle_cnt::text || ')',
          v_sib.id,
          jsonb_build_object('event', 'rider_assigned', 'order_id', v_sib.id, 'order_no', v_sib.order_no, 'bundle_group_id', v_o.bundle_group_id, 'rider_id', v_me, 'target_app_variant', 'merchant')
        );
      END IF;
    END LOOP;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id, 'order'::public.notif_type, '🛵 ไรเดอร์รับงานชุดสั่งพ่วงแล้ว!',
      'ไรเดอร์กำลังเดินทางไปรับอาหารตามลำดับครบทั้ง ' || v_bundle_cnt::text || ' ร้านมาส่งให้คุณในรอบเดียว',
      p_order_id,
      jsonb_build_object('event', 'rider_assigned', 'order_id', p_order_id, 'bundle_group_id', v_o.bundle_group_id, 'rider_id', v_me, 'service_type', v_svc, 'target_app_variant', 'customer')
    );

    PERFORM public.fn_log('RIDER_ACCEPT_BUNDLE', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' รับงานพ่วง ' || v_o.bundle_group_id || ' (' || v_bundle_cnt || ' ร้าน)');
    RETURN;
  END IF;

  -- Single-shop accept
  UPDATE public.orders
  SET rider_id = v_me,
      status = 'rider_assigned'::public.order_status,
      rider_wave2_notified = true
  WHERE id = p_order_id
    AND status IN ('placed'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
    AND rider_id IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'งานนี้ถูกไรเดอร์ท่านอื่นรับไปแล้ว';
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_o.customer_id, 'order'::public.notif_type, 'ไรเดอร์รับงานแล้ว',
    CASE v_svc
      WHEN 'ride' THEN 'คนขับกำลังเดินทางไปรับคุณที่จุดนัดรับ'
      WHEN 'parcel' THEN 'ไรเดอร์กำลังเดินทางไปรับพัสดุที่จุดรับ'
      WHEN 'express' THEN 'ไรเดอร์กำลังเดินทางไปรับพัสดุที่จุดรับ'
      WHEN 'mart' THEN 'ไรเดอร์กำลังเดินทางไปร้านที่ฝากซื้อ'
      ELSE 'ไรเดอร์กำลังเดินทางไปรับอาหารที่ร้าน' END,
    p_order_id,
    jsonb_build_object('event', 'rider_assigned', 'order_id', p_order_id, 'order_no', v_o.order_no, 'rider_id', v_me, 'service_type', v_svc, 'target_app_variant', 'customer')
  );

  IF v_o.merchant_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_o.merchant_id, 'order'::public.notif_type, 'ไรเดอร์รับงานแล้ว', 'มีไรเดอร์รับงานจัดส่งออเดอร์นี้แล้ว', p_order_id,
      jsonb_build_object('event', 'rider_assigned', 'order_id', p_order_id, 'order_no', v_o.order_no, 'rider_id', v_me, 'target_app_variant', 'merchant')
    );
  END IF;

  PERFORM public.fn_log('RIDER_ACCEPT_JOB', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' รับงาน (' || v_my_vehicle || ')');
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_accept_job(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_accept_job(bigint) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_rider_set_status(
  p_order_id bigint,
  p_new public.order_status,
  p_photo_url text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_sib record;
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_order_seq integer;
  v_gp numeric;
  v_gp_base numeric;
  v_merchant_gross numeric;
  v_gp_amt numeric;
  v_month_start timestamptz;
  v_next_month timestamptz;
  v_photo_url text := NULLIF(left(btrim(COALESCE(p_photo_url, '')), 1000), '');
  v_order_no text;
  v_service_type text;
  v_notif_title text;
  v_notif_body text;
  v_notif_event text;
  v_unpicked_cnt integer := 0;
  v_bundle_payout numeric := 0;
  v_bundle_cnt integer := 0;
  v_shop_name text := NULL;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501'; END IF;
  v_me := public.fn_my_user_id();
  v_role := public.fn_my_role();
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider role required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_new IS NULL THEN RAISE EXCEPTION 'กรุณาระบุออเดอร์และสถานะใหม่' USING ERRCODE = '22023'; END IF;
  IF p_new NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'delivered'::public.order_status) THEN
    RAISE EXCEPTION 'ไรเดอร์ไม่สามารถเปลี่ยนสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;
  IF v_photo_url IS NOT NULL THEN
    IF NOT public.fn_is_trusted_media_url(v_photo_url)
       OR (
         v_photo_url !~ ('^' || v_me::text || '/')
         AND v_photo_url !~ ('/delivery-proofs/' || v_me::text || '/')
       ) THEN
      v_photo_url := NULL;
    END IF;
  END IF;

  SELECT u.status INTO v_user_status
  FROM public.users u WHERE u.id = v_me AND u.auth_uid = auth.uid() FOR UPDATE;

  SELECT rp.is_verified INTO v_verified
  FROM public.rider_profiles rp WHERE rp.user_id = v_me FOR UPDATE;

  IF v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ'; END IF;
  v_service_type := COALESCE(v_o.service_type::text, 'food');

  -- Multi-shop bundle atomic delivery completion once all active stops are picked up
  IF p_new = 'delivered'::public.order_status AND v_o.bundle_group_id IS NOT NULL THEN
    IF v_service_type <> 'ride' AND v_photo_url IS NULL AND NULLIF(btrim(COALESCE(v_o.delivery_photo_url, '')), '') IS NULL THEN
      RAISE EXCEPTION 'กรุณาถ่ายรูปยืนยันการส่งมอบก่อนปิดงาน' USING ERRCODE = '22023';
    END IF;

    SELECT COUNT(*)::int
      INTO v_unpicked_cnt
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.rider_id = v_me
      AND bo.status NOT IN (
        'picked_up'::public.order_status,
        'delivering'::public.order_status,
        'delivered'::public.order_status,
        'cancelled'::public.order_status,
        'merchant_rejected'::public.order_status
      );

    IF v_unpicked_cnt > 0 THEN
      RAISE EXCEPTION 'กรุณารับอาหารและถ่ายรูปยืนยันให้ครบทุกร้านในชุดงานพ่วง (เหลืออีก % ร้าน) ก่อนกดส่งสำเร็จ', v_unpicked_cnt
        USING ERRCODE = '22023';
    END IF;

    v_month_start := date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
    v_next_month := (date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';

    FOR v_sib IN
      SELECT bo.*
      FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.rider_id = v_me
        AND bo.status IN ('picked_up'::public.order_status, 'delivering'::public.order_status)
      ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
      FOR UPDATE
    LOOP
      IF v_sib.payment_method <> 'cash'::public.payment_method AND v_sib.payment_status <> 'paid'::public.payment_status THEN
        RAISE EXCEPTION 'ชุดออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน';
      END IF;

      PERFORM pg_advisory_xact_lock(hashtext('merchant_gp:' || COALESCE(v_sib.merchant_id, 0)::text));

      UPDATE public.orders
      SET status = 'delivered'::public.order_status,
          delivered_at = now(),
          delivery_photo_url = COALESCE(v_photo_url, delivery_photo_url),
          payment_status = CASE WHEN payment_method = 'cash'::public.payment_method THEN 'paid'::public.payment_status ELSE payment_status END
      WHERE id = v_sib.id;

      IF v_sib.merchant_id IS NOT NULL THEN
        SELECT COUNT(*)::integer + 1 INTO v_order_seq FROM public.orders
        WHERE merchant_id = v_sib.merchant_id AND id <> v_sib.id
          AND status = 'delivered'::public.order_status AND payment_status = 'paid'::public.payment_status
          AND delivered_at >= v_month_start AND delivered_at < v_next_month AND gp_excluded = false;

        IF NOT v_sib.gp_excluded AND COALESCE(v_sib.subtotal, 0) > 0 THEN
          SELECT gp_percent INTO v_gp FROM public.gp_tiers
          WHERE is_active AND min_monthly_orders <= v_order_seq
          ORDER BY min_monthly_orders DESC LIMIT 1;
          IF v_gp IS NULL THEN
            SELECT gp_percent INTO v_gp FROM public.gp_tiers WHERE is_active ORDER BY min_monthly_orders ASC LIMIT 1;
          END IF;
          v_gp := COALESCE(v_gp, 5.00);
          v_gp_base := COALESCE(v_sib.pre_vat_subtotal, v_sib.subtotal, 0);
          v_merchant_gross := CASE
            WHEN COALESCE(v_sib.vat_enabled, false) AND COALESCE(v_sib.vat_mode, 'exclusive') = 'exclusive'
              THEN COALESCE(v_sib.subtotal, 0) + COALESCE(v_sib.vat_amount, 0)
            ELSE COALESCE(v_sib.subtotal, 0)
          END;
          v_gp_amt := ROUND(v_gp_base * v_gp / 100.0, 2);
          UPDATE public.orders
          SET gp_percent = v_gp,
              gp_amount = v_gp_amt,
              merchant_payout = GREATEST(0, ROUND(v_merchant_gross - v_gp_amt - COALESCE(merchant_platform_fee, 0), 2))
          WHERE id = v_sib.id;
        END IF;
      END IF;

      v_bundle_payout := v_bundle_payout + COALESCE(v_sib.rider_payout, 0);
      v_bundle_cnt := v_bundle_cnt + 1;
    END LOOP;

    UPDATE public.rider_profiles
    SET total_earned = total_earned + v_bundle_payout,
        completed_jobs = completed_jobs + 1
    WHERE user_id = v_me;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id, 'order'::public.notif_type,
      '🎉 จัดส่งชุดสั่งพ่วงครบทั้ง ' || v_bundle_cnt::text || ' ร้านสำเร็จแล้ว!',
      'ไรเดอร์ส่งอาหารครบทุกร้านเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนนร้านค้า/ไรเดอร์',
      p_order_id,
      jsonb_build_object(
        'event', 'order_delivered',
        'status', 'delivered',
        'order_id', p_order_id,
        'bundle_group_id', v_o.bundle_group_id,
        'service_type', v_service_type,
        'delivery_photo_url', COALESCE(v_photo_url, v_o.delivery_photo_url),
        'target_app_variant', 'customer'
      )
    );
    RETURN;
  END IF;

  -- Standard single-order (or per-stop pickup inside a bundle)
  IF p_new = 'picked_up' AND v_o.status <> 'rider_assigned'::public.order_status THEN
    RAISE EXCEPTION 'รับอาหารได้หลังจากรับงานแล้วเท่านั้น';
  END IF;
  IF p_new = 'delivering' AND v_o.status NOT IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status) THEN
    RAISE EXCEPTION 'ต้องรับงานหรือรับอาหารจากร้านก่อนจึงจะเริ่มจัดส่งได้';
  END IF;
  IF p_new = 'delivered' AND v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะกดส่งสำเร็จได้';
  END IF;
  IF p_new = 'delivered' AND v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน';
  END IF;

  IF v_service_type = 'mart'
     AND p_new IN ('picked_up'::public.order_status, 'delivering'::public.order_status)
     AND v_o.status = 'rider_assigned'::public.order_status
     AND NOT EXISTS (
       SELECT 1 FROM public.order_chat_messages cm
       WHERE cm.order_id = v_o.id
         AND cm.sender_user_id = v_me
         AND cm.sender_role = 'rider'
         AND cm.chat_channel = 'customer_rider'
         AND NULLIF(btrim(COALESCE(cm.image_url, '')), '') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'กฎข้อ 29: กรุณาถ่ายรูปสดสินค้าคู่ป้าย QR พร้อมเพย์ของร้าน แล้วส่งในแชทลูกค้าก่อนกดรับของ' USING ERRCODE = '22023';
  END IF;

  IF p_new = 'delivered' AND v_service_type <> 'ride' AND v_photo_url IS NULL
     AND NULLIF(btrim(COALESCE(v_o.delivery_photo_url, '')), '') IS NULL THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปยืนยันการส่งมอบก่อนปิดงาน' USING ERRCODE = '22023';
  END IF;

  IF p_new = 'delivered' THEN
    PERFORM pg_advisory_xact_lock(hashtext('merchant_gp:' || COALESCE(v_o.merchant_id, 0)::text));
  END IF;

  UPDATE public.orders
  SET status = p_new,
      picked_up_at = CASE WHEN p_new IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN COALESCE(picked_up_at, now()) ELSE picked_up_at END,
      delivered_at = CASE WHEN p_new = 'delivered'::public.order_status THEN now() ELSE delivered_at END,
      pickup_photo_url = CASE WHEN p_new IN ('picked_up'::public.order_status, 'delivering'::public.order_status) AND v_photo_url IS NOT NULL THEN v_photo_url ELSE pickup_photo_url END,
      delivery_photo_url = CASE WHEN p_new = 'delivered'::public.order_status AND v_photo_url IS NOT NULL THEN v_photo_url ELSE delivery_photo_url END,
      payment_status = CASE WHEN p_new = 'delivered'::public.order_status AND payment_method = 'cash'::public.payment_method THEN 'paid'::public.payment_status ELSE payment_status END
  WHERE id = p_order_id;

  IF p_new = 'delivered' THEN
    IF v_o.merchant_id IS NOT NULL THEN
      v_month_start := date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
      v_next_month := (date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';
      SELECT COUNT(*)::integer + 1 INTO v_order_seq FROM public.orders
      WHERE merchant_id = v_o.merchant_id AND id <> p_order_id
        AND status = 'delivered'::public.order_status AND payment_status = 'paid'::public.payment_status
        AND delivered_at >= v_month_start AND delivered_at < v_next_month AND gp_excluded = false;

      IF NOT v_o.gp_excluded AND COALESCE(v_o.subtotal, 0) > 0 THEN
        SELECT gp_percent INTO v_gp FROM public.gp_tiers
        WHERE is_active AND min_monthly_orders <= v_order_seq
        ORDER BY min_monthly_orders DESC LIMIT 1;
        IF v_gp IS NULL THEN
          SELECT gp_percent INTO v_gp FROM public.gp_tiers WHERE is_active ORDER BY min_monthly_orders ASC LIMIT 1;
        END IF;
        v_gp := COALESCE(v_gp, 5.00);
        v_gp_base := COALESCE(v_o.pre_vat_subtotal, v_o.subtotal, 0);
        v_merchant_gross := CASE
          WHEN COALESCE(v_o.vat_enabled, false) AND COALESCE(v_o.vat_mode, 'exclusive') = 'exclusive'
            THEN COALESCE(v_o.subtotal, 0) + COALESCE(v_o.vat_amount, 0)
          ELSE COALESCE(v_o.subtotal, 0)
        END;
        v_gp_amt := ROUND(v_gp_base * v_gp / 100.0, 2);
        UPDATE public.orders
        SET gp_percent = v_gp, gp_amount = v_gp_amt,
            merchant_payout = GREATEST(0, ROUND(v_merchant_gross - v_gp_amt - COALESCE(merchant_platform_fee, 0), 2))
        WHERE id = p_order_id;
      END IF;
    END IF;

    UPDATE public.rider_profiles
    SET total_earned = total_earned + COALESCE(v_o.rider_payout, 0), completed_jobs = completed_jobs + 1
    WHERE user_id = v_me;
  END IF;

  v_order_no := COALESCE(v_o.order_no, '#' || p_order_id::text);
  IF v_o.merchant_id IS NOT NULL THEN
    SELECT mp.shop_name INTO v_shop_name FROM public.merchant_profiles mp WHERE mp.user_id = v_o.merchant_id LIMIT 1;
  END IF;

  IF p_new = 'delivered' THEN
    v_notif_event := 'order_delivered';
    v_notif_title := '🎉 จัดส่งสำเร็จแล้ว! ออเดอร์ ' || v_order_no;
    v_notif_body := CASE
      WHEN v_service_type = 'ride' THEN 'ถึงจุดหมายปลายทางเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ DUMRI ครับ'
      WHEN v_service_type IN ('parcel', 'express') THEN 'ไรเดอร์จัดส่งพัสดุเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนน'
      WHEN v_service_type = 'mart' THEN 'ไรเดอร์ส่งของที่ฝากซื้อถึงมือเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนน'
      ELSE 'ไรเดอร์ส่งอาหารถึงมือเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนนร้านค้า/ไรเดอร์'
    END;
  ELSIF p_new IN ('picked_up', 'delivering') AND v_o.bundle_group_id IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_unpicked_cnt
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.rider_id = v_me
      AND bo.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'delivered'::public.order_status, 'cancelled'::public.order_status, 'merchant_rejected'::public.order_status);

    v_notif_event := CASE WHEN v_unpicked_cnt = 0 THEN 'order_delivering' ELSE 'order_picked_up' END;
    v_notif_title := CASE
      WHEN v_unpicked_cnt = 0 THEN '🛵 ไรเดอร์รับของครบทุกร้านแล้ว กำลังไปส่งคุณ!'
      ELSE '🛍️ ไรเดอร์รับของจากร้าน ' || COALESCE(v_shop_name, 'จุดแวะ') || ' แล้ว'
    END;
    v_notif_body := CASE
      WHEN v_unpicked_cnt = 0 THEN 'รับอาหารครบทุกจุดแล้ว กำลังมุ่งหน้าไปยังที่อยู่ของคุณ'
      ELSE 'กำลังเดินทางแวะรับร้านถัดไปในชุดสั่งพ่วง (เหลืออีก ' || v_unpicked_cnt::text || ' ร้าน)'
    END;
  ELSIF p_new = 'picked_up' THEN
    v_notif_event := 'order_picked_up';
    v_notif_title := '🛵 อัปเดตออเดอร์ ' || v_order_no;
    v_notif_body := CASE
      WHEN v_service_type = 'ride' THEN 'รับผู้โดยสารแล้ว กำลังเดินทางไปปลายทาง'
      WHEN v_service_type IN ('parcel', 'express') THEN 'ไรเดอร์รับพัสดุแล้ว กำลังนำส่ง'
      WHEN v_service_type = 'mart' THEN 'ไรเดอร์ซื้อของครบแล้ว กำลังนำส่งถึงคุณ'
      ELSE 'ไรเดอร์รับอาหารจากร้านแล้ว กำลังออกเดินทางไปส่งคุณ' END;
  ELSE
    v_notif_event := 'order_delivering';
    v_notif_title := '🛵 อัปเดตออเดอร์ ' || v_order_no;
    v_notif_body := CASE WHEN v_service_type = 'ride' THEN 'กำลังเดินทางไปปลายทาง' ELSE 'ไรเดอร์กำลังนำส่งถึงคุณ' END;
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_o.customer_id, 'order'::public.notif_type, v_notif_title, v_notif_body, p_order_id,
    jsonb_build_object(
      'event', v_notif_event, 'status', p_new::text, 'order_id', p_order_id, 'order_no', v_o.order_no,
      'bundle_group_id', v_o.bundle_group_id,
      'service_type', v_service_type,
      'delivery_photo_url', CASE WHEN p_new = 'delivered' THEN COALESCE(v_photo_url, v_o.delivery_photo_url) ELSE NULL END,
      'target_app_variant', 'customer'
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_set_status(bigint, public.order_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_set_status(bigint, public.order_status, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 9. Enrich fn_order_detail with bundle_orders & bundle_payable_total
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name', COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address),
      'shop_phone', COALESCE(NULLIF(btrim(m.phone), ''), mu.phone),
      'shop_slug', m.shop_slug,
      'merchant_avatar_url', COALESCE(NULLIF(btrim(mu.avatar_url), ''), NULLIF(btrim(m.cover_url), '')),
      'rider_name', ru.full_name,
      'rider_phone', ru.phone,
      'rider_plate', rp.vehicle_plate,
      'rider_model', rp.vehicle_model,
      'rider_avatar_url', ru.avatar_url,
      'rider_rating_avg', COALESCE(rp.rating_avg, 0),
      'rider_rating_count', COALESCE(rp.rating_count, 0),
      'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'),
      'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone),
      'customer_avatar_url', cu.avatar_url,
      'is_approaching', (o.approaching_at IS NOT NULL),
      'approaching_at', o.approaching_at,
      'has_review', EXISTS (SELECT 1 FROM public.reviews WHERE order_id = o.id),
      'review_rating', (
        SELECT COALESCE(MAX(rv.rating) FILTER (WHERE rv.target_type = 'merchant'), MAX(rv.rating))
        FROM public.reviews rv WHERE rv.order_id = o.id
      ),
      'has_pending_payment', EXISTS (
        SELECT 1 FROM public.payments p
        WHERE (
          p.order_id = o.id
          OR (o.bundle_group_id IS NOT NULL AND p.order_id IN (SELECT bo.id FROM public.orders bo WHERE bo.bundle_group_id = o.bundle_group_id))
        )
          AND p.status = 'pending'
      ),
      'latest_payment_status', (SELECT p.status FROM public.payments p WHERE p.order_id = o.id ORDER BY p.id DESC LIMIT 1),
      'refund_status', (SELECT rr.status FROM public.refund_requests rr WHERE rr.order_id = o.id ORDER BY rr.id DESC LIMIT 1),
      'bundle_payable_total', CASE
        WHEN o.bundle_group_id IS NOT NULL THEN (
          SELECT COALESCE(SUM(ROUND(bo.total_amount, 2)), ROUND(o.total_amount, 2))
          FROM public.orders bo
          WHERE bo.bundle_group_id = o.bundle_group_id
            AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
        )
        ELSE ROUND(o.total_amount, 2)
      END,
      'bundle_orders', CASE
        WHEN o.bundle_group_id IS NOT NULL AND (
          o.customer_id = public.fn_my_user_id()
          OR o.rider_id = public.fn_my_user_id()
          OR public.fn_can_admin_read_orders()
        ) THEN (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'id', bo.id,
              'order_no', bo.order_no,
              'merchant_id', bo.merchant_id,
              'shop_name', COALESCE(NULLIF(btrim(bm.shop_name), ''), bo.pickup_address, 'ร้านค้า'),
              'shop_phone', COALESCE(NULLIF(btrim(bm.phone), ''), bmu.phone),
              'pickup_address', COALESCE(NULLIF(btrim(bm.address_text), ''), bo.pickup_address),
              'pickup_lat', COALESCE(bo.pickup_lat, bm.lat),
              'pickup_lng', COALESCE(bo.pickup_lng, bm.lng),
              'bundle_sequence', COALESCE(bo.bundle_sequence, 1),
              'bundle_hop_distance_km', COALESCE(bo.bundle_hop_distance_km, 0),
              'bundle_hop_fee', COALESCE(bo.bundle_hop_fee, 0),
              'status', bo.status,
              'payment_status', bo.payment_status,
              'subtotal', bo.subtotal,
              'delivery_fee', bo.delivery_fee,
              'rider_payout', bo.rider_payout,
              'platform_fee', bo.platform_fee,
              'total_amount', bo.total_amount,
              'pickup_photo_url', bo.pickup_photo_url,
              'delivery_photo_url', bo.delivery_photo_url,
              'cancel_reason', bo.cancel_reason,
              'items', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'item_name', boi.item_name,
                  'quantity', boi.quantity,
                  'line_total', boi.line_total,
                  'note', boi.note,
                  'options', COALESCE((SELECT jsonb_agg(boo.option_name) FROM public.order_item_options boo WHERE boo.order_item_id = boi.id), '[]'::jsonb)
                ))
                FROM public.order_items boi WHERE boi.order_id = bo.id
              ), '[]'::jsonb)
            ) ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
          ), '[]'::jsonb)
          FROM public.orders bo
          LEFT JOIN public.merchant_profiles bm ON bm.user_id = bo.merchant_id
          LEFT JOIN public.users bmu ON bmu.id = bo.merchant_id
          WHERE bo.bundle_group_id = o.bundle_group_id
        )
        ELSE '[]'::jsonb
      END,
      'items', COALESCE(
        (
          SELECT jsonb_agg(jsonb_build_object(
            'item_name', oi.item_name, 'quantity', oi.quantity, 'line_total', oi.line_total, 'note', oi.note,
            'options', COALESCE((SELECT jsonb_agg(oo.option_name) FROM public.order_item_options oo WHERE oo.order_item_id = oi.id), '[]'::jsonb)
          ))
          FROM public.order_items oi WHERE oi.order_id = o.id
        ),
        (
          SELECT jsonb_agg(jsonb_build_object(
            'item_name', COALESCE(NULLIF(btrim(si->>'name'), ''), NULLIF(btrim(si->>'item_name'), ''), 'สินค้าฝากซื้อ'),
            'quantity', GREATEST(1, COALESCE(NULLIF(si->>'quantity', '')::numeric, NULLIF(si->>'qty', '')::numeric, 1))::int,
            'line_total', 0,
            'note', NULLIF(btrim(COALESCE(si->>'note', '')), ''),
            'options', '[]'::jsonb
          ))
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o.shopping_items) = 'array' THEN o.shopping_items ELSE '[]'::jsonb END) si
        ),
        '[]'::jsonb
      )
    )
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  WHERE o.id = p_order_id
    AND (
      o.customer_id = public.fn_my_user_id()
      OR o.merchant_id = public.fn_my_user_id()
      OR o.rider_id = public.fn_my_user_id()
      OR public.fn_can_admin_read_orders()
    );
$function$;

REVOKE ALL ON FUNCTION public.fn_order_detail(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_order_detail(bigint) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 10. Rider Delivery Bonus Engine (+1฿ Every 2 Single Jobs >= 100฿ &
--     +1฿ IMMEDIATELY on Every Multi-Shop Job -> Month-End Payout OR Instant
--     Prepaid Cash-Job Credit Conversion!)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_award_rider_delivery_bonus_for_order(p_order_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_acc public.rider_bonus_accounts%ROWTYPE;
  v_bundle_total_active integer := 0;
  v_bundle_delivered integer := 0;
  v_ref text;
  v_pair_ref text;
  v_new_avail numeric(12,2);
BEGIN
  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND OR v_o.rider_id IS NULL OR v_o.status <> 'delivered'::public.order_status THEN
    RETURN;
  END IF;
  IF COALESCE(v_o.delivery_mode, 'delivery') = 'pickup' THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_bonus:' || v_o.rider_id::text));

  INSERT INTO public.rider_bonus_accounts (rider_id)
  VALUES (v_o.rider_id)
  ON CONFLICT (rider_id) DO NOTHING;

  SELECT * INTO v_acc
  FROM public.rider_bonus_accounts
  WHERE rider_id = v_o.rider_id
  FOR UPDATE;

  -- Case A: Multi-shop bundle job (>= 2 delivered shops in bundle_group_id) -> +1.00฿ IMMEDIATELY!
  IF v_o.bundle_group_id IS NOT NULL THEN
    SELECT
      COUNT(*) FILTER (WHERE bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status))::int,
      COUNT(*) FILTER (WHERE bo.status = 'delivered'::public.order_status)::int
      INTO v_bundle_total_active, v_bundle_delivered
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.rider_id = v_o.rider_id;

    -- Wait until all surviving stops in the bundle are delivered
    IF v_bundle_delivered < v_bundle_total_active THEN
      RETURN;
    END IF;

    IF v_bundle_delivered >= 2 THEN
      v_ref := 'bonus_multishop_' || v_o.bundle_group_id;
      IF NOT EXISTS (SELECT 1 FROM public.rider_bonus_events WHERE external_reference = v_ref) THEN
        v_new_avail := ROUND(v_acc.available_balance + 1.00, 2);
        UPDATE public.rider_bonus_accounts
        SET total_earned = ROUND(total_earned + 1.00, 2),
            available_balance = v_new_avail,
            multishop_jobs_count = multishop_jobs_count + 1,
            updated_at = now()
        WHERE rider_id = v_o.rider_id;

        INSERT INTO public.rider_bonus_events (
          rider_id, event_type, amount, balance_after, order_id, bundle_group_id, description, external_reference
        ) VALUES (
          v_o.rider_id,
          'earn_multishop',
          1.00,
          v_new_avail,
          v_o.id,
          v_o.bundle_group_id,
          'โบนัสงานพ่วงหลายร้าน (' || v_bundle_delivered::text || ' ร้าน • ชุด ' || v_o.bundle_group_id || ') +฿1.00 ทันที',
          v_ref
        );
      END IF;
      RETURN;
    END IF;
  END IF;

  -- Case B: Single-shop order >= 100 THB -> Every 2 qualifying jobs = +1.00฿ into Bonus Wallet!
  IF GREATEST(COALESCE(v_o.subtotal, 0), COALESCE(v_o.total_amount, 0)) < 100 THEN
    RETURN;
  END IF;

  v_ref := 'bonus_qual_single_' || v_o.id::text;
  IF EXISTS (SELECT 1 FROM public.rider_bonus_events WHERE external_reference = v_ref) THEN
    RETURN;
  END IF;

  IF (v_acc.unpaired_single_count + 1) >= 2 THEN
    v_new_avail := ROUND(v_acc.available_balance + 1.00, 2);
    UPDATE public.rider_bonus_accounts
    SET qualifying_single_count = qualifying_single_count + 1,
        unpaired_single_count = GREATEST(0, unpaired_single_count + 1 - 2),
        total_earned = ROUND(total_earned + 1.00, 2),
        available_balance = v_new_avail,
        updated_at = now()
    WHERE rider_id = v_o.rider_id;

    INSERT INTO public.rider_bonus_events (
      rider_id, event_type, amount, balance_after, order_id, description, external_reference
    ) VALUES (
      v_o.rider_id,
      'qualifying_single',
      0.00,
      v_acc.available_balance,
      v_o.id,
      'สะสมงาน ≥฿100 ครบคู่ที่ ' || ((v_acc.qualifying_single_count + 1) / 2)::text || ' (ออเดอร์ ' || COALESCE(v_o.order_no, '#' || v_o.id::text) || ')',
      v_ref
    );

    v_pair_ref := 'bonus_pair_earn_' || v_o.id::text;
    INSERT INTO public.rider_bonus_events (
      rider_id, event_type, amount, balance_after, order_id, description, external_reference
    ) VALUES (
      v_o.rider_id,
      'earn_pair',
      1.00,
      v_new_avail,
      v_o.id,
      'โบนัสครบ 2 งาน (งานละ ≥฿100) +฿1.00 เข้ากระเป๋าโบนัสสะสม',
      v_pair_ref
    );
  ELSE
    UPDATE public.rider_bonus_accounts
    SET qualifying_single_count = qualifying_single_count + 1,
        unpaired_single_count = unpaired_single_count + 1,
        updated_at = now()
    WHERE rider_id = v_o.rider_id;

    INSERT INTO public.rider_bonus_events (
      rider_id, event_type, amount, balance_after, order_id, description, external_reference
    ) VALUES (
      v_o.rider_id,
      'qualifying_single',
      0.00,
      v_acc.available_balance,
      v_o.id,
      'สะสมงาน ≥฿100 (1/2 งาน • ออเดอร์ ' || COALESCE(v_o.order_no, '#' || v_o.id::text) || ' — อีก 1 งานรับ +฿1)',
      v_ref
    );
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_award_rider_delivery_bonus_for_order(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_award_rider_delivery_bonus_for_order(bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_trg_award_rider_delivery_bonus()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.status = 'delivered'::public.order_status
     AND OLD.status IS DISTINCT FROM 'delivered'::public.order_status
     AND NEW.rider_id IS NOT NULL THEN
    PERFORM public.fn_award_rider_delivery_bonus_for_order(NEW.id);
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'fn_trg_award_rider_delivery_bonus warning on order %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_award_rider_delivery_bonus() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_award_rider_delivery_bonus'
      AND tgrelid = 'public.orders'::regclass
  ) THEN
    CREATE TRIGGER trg_award_rider_delivery_bonus
      AFTER UPDATE OF status ON public.orders
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_trg_award_rider_delivery_bonus();
  END IF;
END $$;

-- Backfill any existing delivered qualifying orders into rider_bonus_accounts idempotently
DO $$
DECLARE
  v_ord record;
BEGIN
  FOR v_ord IN
    SELECT o.id
    FROM public.orders o
    WHERE o.status = 'delivered'::public.order_status
      AND o.rider_id IS NOT NULL
    ORDER BY COALESCE(o.delivered_at, o.placed_at) ASC, o.id ASC
  LOOP
    PERFORM public.fn_award_rider_delivery_bonus_for_order(v_ord.id);
  END LOOP;
END $$;

-- Rider RPC: View Own Bonus Wallet + Recent Events
CREATE OR REPLACE FUNCTION public.fn_get_my_rider_bonus_wallet()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_acc public.rider_bonus_accounts%ROWTYPE;
  v_events jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_acc FROM public.rider_bonus_accounts WHERE rider_id = v_me;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'event_type', e.event_type,
    'amount', e.amount,
    'balance_after', e.balance_after,
    'order_id', e.order_id,
    'bundle_group_id', e.bundle_group_id,
    'description', e.description,
    'created_at', e.created_at
  ) ORDER BY e.created_at DESC, e.id DESC), '[]'::jsonb)
    INTO v_events
  FROM (
    SELECT * FROM public.rider_bonus_events
    WHERE rider_id = v_me
    ORDER BY created_at DESC, id DESC
    LIMIT 30
  ) e;

  RETURN jsonb_build_object(
    'rider_id', v_me,
    'total_earned', COALESCE(v_acc.total_earned, 0),
    'converted_to_credit', COALESCE(v_acc.converted_to_credit, 0),
    'paid_monthly', COALESCE(v_acc.paid_monthly, 0),
    'available_balance', COALESCE(v_acc.available_balance, 0),
    'qualifying_single_count', COALESCE(v_acc.qualifying_single_count, 0),
    'unpaired_single_count', COALESCE(v_acc.unpaired_single_count, 0),
    'multishop_jobs_count', COALESCE(v_acc.multishop_jobs_count, 0),
    'events', COALESCE(v_events, '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_my_rider_bonus_wallet() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_my_rider_bonus_wallet() TO authenticated, service_role;

-- Rider RPC: Convert Accumulated Bonus -> Prepaid Cash-Job Credit Immediately (0฿ Fee)
CREATE OR REPLACE FUNCTION public.fn_rider_convert_bonus_to_credit(p_amount numeric DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_acc public.rider_bonus_accounts%ROWTYPE;
  v_amt numeric(12,2);
  v_new_bonus numeric(12,2);
  v_new_credit numeric(12,2);
  v_ref text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_bonus:' || v_me::text));
  PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || v_me::text));

  SELECT * INTO v_acc
  FROM public.rider_bonus_accounts
  WHERE rider_id = v_me
  FOR UPDATE;

  IF NOT FOUND OR COALESCE(v_acc.available_balance, 0) < 1.00 THEN
    RAISE EXCEPTION 'ยอดโบนัสสะสมคงเหลือยังไม่ถึงขั้นต่ำ ฿1.00 สำหรับโยกเข้ากระเป๋าเครดิต' USING ERRCODE = '22023';
  END IF;

  v_amt := CASE
    WHEN p_amount IS NULL OR p_amount <= 0 THEN ROUND(v_acc.available_balance, 2)
    ELSE ROUND(p_amount, 2)
  END;

  IF v_amt < 1.00 OR v_amt > v_acc.available_balance THEN
    RAISE EXCEPTION 'จำนวนโบนัสที่ต้องการโยกต้องอยู่ระหว่าง ฿1.00 ถึง ฿%', v_acc.available_balance
      USING ERRCODE = '22023';
  END IF;

  v_new_bonus := ROUND(v_acc.available_balance - v_amt, 2);
  UPDATE public.rider_bonus_accounts
  SET available_balance = v_new_bonus,
      converted_to_credit = ROUND(converted_to_credit + v_amt, 2),
      updated_at = now()
  WHERE rider_id = v_me;

  INSERT INTO public.rider_wallet_accounts (rider_id, balance, negative_since)
  VALUES (v_me, 0, NULL)
  ON CONFLICT (rider_id) DO NOTHING;

  UPDATE public.rider_wallet_accounts
  SET balance = ROUND(balance + v_amt, 2),
      negative_since = CASE WHEN ROUND(balance + v_amt, 2) >= 0 THEN NULL ELSE negative_since END,
      updated_at = now()
  WHERE rider_id = v_me
  RETURNING balance INTO v_new_credit;

  v_ref := 'RBONUS-CRED-' || v_me::text || '-' || extract(epoch from clock_timestamp())::bigint::text;

  INSERT INTO public.rider_bonus_events (
    rider_id, event_type, amount, balance_after, description, external_reference, created_by
  ) VALUES (
    v_me,
    'convert_to_credit',
    -v_amt,
    v_new_bonus,
    'โยกโบนัสสะสมเข้ากระเป๋าเครดิตรับงานเงินสด ฿' || to_char(v_amt, 'FM999,990.00'),
    v_ref,
    v_me
  );

  INSERT INTO public.rider_wallet_transactions (
    rider_id, order_id, transaction_type, amount, balance_after, description, created_by, external_reference
  ) VALUES (
    v_me,
    NULL,
    'bonus_to_credit',
    v_amt,
    v_new_credit,
    'รับโอนจากกระเป๋าโบนัสสะสมไรเดอร์ (+฿' || to_char(v_amt, 'FM999,990.00') || ' ไว้รับงานเงินสด)',
    v_me,
    v_ref
  );

  INSERT INTO public.system_operating_expenses (
    title, category, amount, billing_cycle, status, expense_date, vendor, reference_no, detail
  ) VALUES (
    'โบนัสไรเดอร์ #' || v_me::text || ' (แลกเป็นเครดิตรับงานเงินสด)',
    'marketing_ops',
    v_amt,
    'one_time',
    'paid',
    (now() AT TIME ZONE 'Asia/Bangkok')::date,
    'DUMRI Rider Bonus',
    v_ref,
    'ไรเดอร์กดโยกโบนัสสะสมเข้ากระเป๋าเครดิตรับงานเงินสดจำนวน ฿' || to_char(v_amt, 'FM999,990.00')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'converted_amount', v_amt,
    'available_bonus', v_new_bonus,
    'new_credit_balance', v_new_credit
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_convert_bonus_to_credit(numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_convert_bonus_to_credit(numeric) TO authenticated, service_role;

-- Admin RPCs: List Rider Bonus Wallets & Settle Month-End Bank Transfer Payout
CREATE OR REPLACE FUNCTION public.fn_admin_list_rider_bonus_wallets()
RETURNS TABLE(
  rider_id bigint,
  full_name text,
  phone text,
  vehicle_plate text,
  bank_name text,
  bank_account text,
  bank_account_name text,
  total_earned numeric,
  converted_to_credit numeric,
  paid_monthly numeric,
  available_balance numeric,
  qualifying_single_count integer,
  unpaired_single_count integer,
  multishop_jobs_count integer,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_admin record;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin login required' USING ERRCODE = '42501';
  END IF;

  SELECT ap.admin_level, ap.sub_role, ap.is_active, ap.permissions
    INTO v_admin
  FROM public.admin_profiles ap
  WHERE ap.user_id = v_me;

  IF NOT FOUND OR v_admin.is_active IS DISTINCT FROM true OR COALESCE(v_admin.sub_role, '') = 'investor' THEN
    RAISE EXCEPTION 'forbidden: finance or super admin required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    rp.user_id AS rider_id,
    COALESCE(NULLIF(btrim(u.full_name), ''), 'ไรเดอร์ #' || rp.user_id::text)::text AS full_name,
    COALESCE(u.phone, '')::text AS phone,
    COALESCE(rp.vehicle_plate, '')::text AS vehicle_plate,
    COALESCE(rp.bank_name, 'พร้อมเพย์')::text AS bank_name,
    COALESCE(rp.bank_account, COALESCE(u.phone, ''))::text AS bank_account,
    COALESCE(rp.bank_account_name, COALESCE(u.full_name, ''))::text AS bank_account_name,
    COALESCE(ba.total_earned, 0)::numeric AS total_earned,
    COALESCE(ba.converted_to_credit, 0)::numeric AS converted_to_credit,
    COALESCE(ba.paid_monthly, 0)::numeric AS paid_monthly,
    COALESCE(ba.available_balance, 0)::numeric AS available_balance,
    COALESCE(ba.qualifying_single_count, 0)::integer AS qualifying_single_count,
    COALESCE(ba.unpaired_single_count, 0)::integer AS unpaired_single_count,
    COALESCE(ba.multishop_jobs_count, 0)::integer AS multishop_jobs_count,
    COALESCE(ba.updated_at, rp.approved_at, now()) AS updated_at
  FROM public.rider_profiles rp
  JOIN public.users u ON u.id = rp.user_id
  LEFT JOIN public.rider_bonus_accounts ba ON ba.rider_id = rp.user_id
  WHERE u.role = 'rider'::public.user_role
    AND (rp.is_verified = true OR COALESCE(ba.total_earned, 0) > 0)
  ORDER BY COALESCE(ba.available_balance, 0) DESC, COALESCE(ba.total_earned, 0) DESC, rp.user_id ASC;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_list_rider_bonus_wallets() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_rider_bonus_wallets() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_admin_settle_rider_monthly_bonus(
  p_rider_id bigint,
  p_payout_reference text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_admin record;
  v_acc public.rider_bonus_accounts%ROWTYPE;
  v_ref text := btrim(COALESCE(p_payout_reference, ''));
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_amt numeric(12,2);
  v_rider_name text;
  v_rider_phone text;
  v_bank_name text;
  v_bank_acct text;
  v_bank_holder text;
  v_exp_ref text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin login required' USING ERRCODE = '42501';
  END IF;

  SELECT ap.admin_level, ap.sub_role, ap.is_active
    INTO v_admin
  FROM public.admin_profiles ap
  WHERE ap.user_id = v_me;

  IF NOT FOUND
     OR v_admin.is_active IS DISTINCT FROM true
     OR COALESCE(v_admin.sub_role, '') = 'investor'
     OR NOT (COALESCE(v_admin.admin_level, '') = 'owner' OR COALESCE(v_admin.sub_role, '') IN ('super_admin', 'finance')) THEN
    RAISE EXCEPTION 'forbidden: owner or finance admin required' USING ERRCODE = '42501';
  END IF;

  IF p_rider_id IS NULL OR length(v_ref) < 3 OR length(v_ref) > 200 THEN
    RAISE EXCEPTION 'กรุณาระบุเลขอ้างอิงการโอนโบนัสสิ้นเดือนอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_bonus:' || p_rider_id::text));

  SELECT * INTO v_acc
  FROM public.rider_bonus_accounts
  WHERE rider_id = p_rider_id
  FOR UPDATE;

  IF NOT FOUND OR COALESCE(v_acc.available_balance, 0) <= 0 THEN
    RAISE EXCEPTION 'ไรเดอร์รายนี้ไม่มียอดโบนัสคงเหลือรอโอนในรอบนี้' USING ERRCODE = '22023';
  END IF;

  v_amt := ROUND(v_acc.available_balance, 2);

  SELECT
    COALESCE(NULLIF(btrim(u.full_name), ''), 'ไรเดอร์ #' || p_rider_id::text),
    COALESCE(u.phone, ''),
    COALESCE(NULLIF(btrim(rp.bank_name), ''), 'พร้อมเพย์'),
    COALESCE(NULLIF(btrim(rp.bank_account), ''), COALESCE(u.phone, '-')),
    COALESCE(NULLIF(btrim(rp.bank_account_name), ''), COALESCE(u.full_name, 'ไรเดอร์'))
    INTO v_rider_name, v_rider_phone, v_bank_name, v_bank_acct, v_bank_holder
  FROM public.users u
  LEFT JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = p_rider_id;

  UPDATE public.rider_bonus_accounts
  SET available_balance = 0,
      paid_monthly = ROUND(paid_monthly + v_amt, 2),
      updated_at = now()
  WHERE rider_id = p_rider_id;

  v_exp_ref := 'RBONUS-PAID-' || p_rider_id::text || '-' || extract(epoch from clock_timestamp())::bigint::text;

  INSERT INTO public.rider_bonus_events (
    rider_id, event_type, amount, balance_after, description, external_reference, created_by
  ) VALUES (
    p_rider_id,
    'monthly_payout',
    -v_amt,
    0,
    'โอนโบนัสสะสมประจำสิ้นเดือนเข้าบัญชีธนาคาร (อ้างอิง: ' || v_ref || ')' || COALESCE(' • ' || v_note, ''),
    v_exp_ref,
    v_me
  );

  INSERT INTO public.system_operating_expenses (
    title, category, amount, billing_cycle, status, expense_date, vendor, reference_no, detail
  ) VALUES (
    'โอนโบนัสสิ้นเดือนไรเดอร์ ' || v_rider_name,
    'marketing_ops',
    v_amt,
    'one_time',
    'paid',
    (now() AT TIME ZONE 'Asia/Bangkok')::date,
    v_rider_name,
    v_exp_ref,
    'โอนเข้า ' || v_bank_name || ' (' || v_bank_acct || ') เลขอ้างอิงธนาคาร: ' || v_ref
  );

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    p_rider_id,
    'payment'::public.notif_type,
    '🎁 โอนเงินโบนัสสะสมสิ้นเดือนเรียบร้อยแล้ว!',
    'ระบบโอนเงินโบนัสสะสมจำนวน ฿' || to_char(v_amt, 'FM999,990.00') || ' เข้าบัญชีของคุณแล้ว (อ้างอิง: ' || v_ref || ')',
    jsonb_build_object(
      'event', 'rider_monthly_bonus_paid',
      'amount', v_amt,
      'reference', v_ref,
      'target_app_variant', 'rider'
    )
  );

  PERFORM public.fn_log('SETTLE_RIDER_MONTHLY_BONUS', 'rider', p_rider_id, 'โอนโบนัส ฿' || v_amt || ' อ้างอิง ' || v_ref);

  RETURN jsonb_build_object(
    'ok', true,
    'rider_id', p_rider_id,
    'paid_amount', v_amt,
    'reference', v_ref
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_settle_rider_monthly_bonus(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_settle_rider_monthly_bonus(bigint, text, text) TO authenticated, service_role;

-- Upgrade 10-minute auto-cancel so partial bundle timeouts rebalance surviving shops cleanly
CREATE OR REPLACE FUNCTION public.fn_auto_cancel_unaccepted_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_rec RECORD;
  v_paid_payment_id bigint;
  v_paid_amount numeric(12,2);
  v_restore_payload jsonb;
  v_cancelled integer := 0;
  v_order_no text;
  v_refund_queued boolean;
BEGIN
  IF NOT pg_try_advisory_xact_lock(73510001) THEN
    RETURN 0;
  END IF;

  FOR v_rec IN
    SELECT o.id, o.order_no, o.bundle_group_id, o.customer_id, o.merchant_id, o.payment_method, o.payment_status, o.total_amount
    FROM public.orders o
    WHERE o.status = 'placed'::public.order_status
      AND o.merchant_id IS NOT NULL
      AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
      AND (COALESCE(o.is_scheduled, false) = false OR o.merchant_scheduled_notified_at IS NOT NULL)
      AND now() >= COALESCE(
        o.merchant_scheduled_notified_at,
        o.merchant_alert_at,
        (SELECT MAX(p.paid_at) FROM public.payments p WHERE p.order_id = o.id AND p.status = 'paid'),
        o.placed_at
      ) + interval '10 minutes'
    ORDER BY o.placed_at ASC
    LIMIT 50
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    v_order_no := COALESCE(v_rec.order_no, '#' || v_rec.id::text);
    v_refund_queued := false;

    UPDATE public.orders
    SET status = 'cancelled'::public.order_status,
        cancel_reason = 'ร้านค้าไม่ได้กดรับออเดอร์ภายใน 10 นาที (ระบบยกเลิกอัตโนมัติ)',
        cancelled_at = now()
    WHERE id = v_rec.id AND status = 'placed'::public.order_status;
    IF NOT FOUND THEN CONTINUE; END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
      INTO v_restore_payload
    FROM public.order_items oi
    WHERE oi.order_id = v_rec.id AND oi.item_id IS NOT NULL;
    IF jsonb_array_length(v_restore_payload) > 0 THEN
      PERFORM public.fn_restore_menu_item_stock(v_restore_payload);
    END IF;

    IF v_rec.bundle_group_id IS NOT NULL THEN
      PERFORM public.fn_rebalance_bundle_on_suborder_cancel(
        v_rec.bundle_group_id,
        v_rec.id,
        'ร้านค้าไม่ได้กดรับออเดอร์ในชุดสั่งพ่วงภายใน 10 นาที (ระบบยกเลิกร้านนี้และคืนเงินส่วนต่างอัตโนมัติ)'
      );
      v_refund_queued := (v_rec.payment_method <> 'cash'::public.payment_method AND v_rec.payment_status = 'paid'::public.payment_status);
    ELSIF v_rec.payment_method <> 'cash'::public.payment_method AND v_rec.payment_status = 'paid'::public.payment_status THEN
      SELECT p.id, p.amount INTO v_paid_payment_id, v_paid_amount
      FROM public.payments p
      WHERE p.order_id = v_rec.id AND p.status = 'paid'
      ORDER BY p.paid_at DESC NULLS LAST, p.id DESC LIMIT 1;

      IF v_paid_payment_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.refund_requests rr WHERE rr.order_id = v_rec.id) THEN
        INSERT INTO public.refund_requests (order_id, payment_id, customer_id, amount, reason)
        VALUES (v_rec.id, v_paid_payment_id, v_rec.customer_id, COALESCE(v_paid_amount, v_rec.total_amount), 'ร้านค้าไม่ได้กดรับออเดอร์ภายใน 10 นาที (ระบบสร้างคำขอคืนเงินอัตโนมัติ)');
        v_refund_queued := true;

        PERFORM public.fn_notify_active_admins(
          'refunds.resolve',
          'payment'::public.notif_type,
          '💸 คิวคืนเงินอัตโนมัติ ฿' || to_char(COALESCE(v_paid_amount, v_rec.total_amount), 'FM999,999,990.00'),
          'ออเดอร์ ' || v_order_no || ' ร้านไม่กดรับเกิน 10 นาที — กรุณาโอนคืนลูกค้าและบันทึกเลขอ้างอิง',
          v_rec.id,
          jsonb_build_object('event', 'admin_refund_requested', 'order_id', v_rec.id, 'order_no', v_rec.order_no, 'amount', COALESCE(v_paid_amount, v_rec.total_amount), 'action_url', '/(admin)/ledger?tab=refunds')
        );
      END IF;
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_rec.customer_id,
      'order'::public.notif_type,
      '⏰ ออเดอร์ถูกยกเลิกอัตโนมัติ (ร้านไม่กดรับใน 10 นาที)',
      'ออเดอร์ ' || v_order_no || CASE WHEN v_refund_queued THEN ' ถูกยกเลิกอัตโนมัติ และระบบส่งคำขอคืนเงินให้แอดมินเรียบร้อยแล้ว' ELSE ' ถูกยกเลิกอัตโนมัติเนื่องจากร้านไม่กดรับภายใน 10 นาที' END,
      v_rec.id,
      jsonb_build_object('event', 'order_timeout_cancelled', 'order_id', v_rec.id, 'order_no', v_rec.order_no, 'bundle_group_id', v_rec.bundle_group_id, 'refund_queued', v_refund_queued, 'target_app_variant', 'customer')
    );

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_rec.merchant_id,
      'system'::public.notif_type,
      '⏰ ออเดอร์หมดเวลารอรับ (10 นาที)',
      'ออเดอร์ ' || v_order_no || ' ถูกยกเลิกอัตโนมัติเนื่องจากไม่มีการกดรับภายใน 10 นาที และคืนสต็อกแล้ว',
      v_rec.id,
      jsonb_build_object('event', 'order_timeout_cancelled', 'order_id', v_rec.id, 'order_no', v_rec.order_no, 'target_app_variant', 'merchant')
    );

    v_cancelled := v_cancelled + 1;
  END LOOP;
  RETURN v_cancelled;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_auto_cancel_unaccepted_orders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_auto_cancel_unaccepted_orders() TO service_role;
