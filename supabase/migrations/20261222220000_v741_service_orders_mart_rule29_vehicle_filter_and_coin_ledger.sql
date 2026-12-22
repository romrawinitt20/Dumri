-- =============================================================================
-- Migration: 20261222220000_v741_service_orders_mart_rule29_vehicle_filter_and_coin_ledger.sql
-- Round 2 (v7.41):
--   1. Zero merchant_platform_fee on non-merchant orders (Mart/Ride/Parcel) via BEFORE trigger.
--   2. fn_place_service_order: RIDE_SERVICE_ENABLED + PARCEL_SERVICE_ENABLED flags, admin rates
--      from platform_finance_settings_v1, QR-probation (cash_restricted) also on rides.
--   3. Strict vehicle separation (motorcycle vs car) in fn_rider_available_jobs, fn_rider_accept_job,
--      fn_laundry_rider_accept_leg (food & laundry = motorcycle only).
--   4. Mart Rule #29 server gate in fn_rider_set_status (live photo in customer_rider chat first).
--   5. fn_order_detail falls back to shopping_items for Mart item lists.
--   6. DUMRI Coin real ledger: auto-mint on delivery (1,000,000 global cap), PromptPay-only
--      redemption, auto-restore on cancel, platform-funded discount booked as paid expense.
-- =============================================================================

-- 1) Columns ------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS coin_redeemed integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS coin_discount_amount numeric(12,2) NOT NULL DEFAULT 0;

-- 2) Zero merchant fee on non-merchant orders ---------------------------------
CREATE OR REPLACE FUNCTION public.fn_trg_zero_merchant_fee_for_non_merchant_orders()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.merchant_id IS NULL THEN
    NEW.merchant_platform_fee := 0;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_zero_merchant_fee_for_non_merchant_orders() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_zero_merchant_fee_for_non_merchant_orders ON public.orders;
CREATE TRIGGER trg_zero_merchant_fee_for_non_merchant_orders
BEFORE INSERT OR UPDATE OF merchant_id, merchant_platform_fee ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.fn_trg_zero_merchant_fee_for_non_merchant_orders();

UPDATE public.orders SET merchant_platform_fee = 0 WHERE merchant_id IS NULL AND merchant_platform_fee <> 0;

-- 3) Parcel feature flag (keep parcel live) -----------------------------------
INSERT INTO public.system_feature_flags (flag_key, title_th, description_th, is_enabled, rollout_scope)
VALUES ('PARCEL_SERVICE_ENABLED', 'บริการส่งพัสดุ (Express)', 'เปิด-ปิดบริการส่งพัสดุทั้งระบบ', true, 'global')
ON CONFLICT (flag_key) DO NOTHING;

-- 4) Vehicle helpers ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_active_vehicle(p_rider_id bigint)
RETURNS text
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    WHEN rp.vehicle_type = 'dual' THEN COALESCE(NULLIF(rp.active_vehicle_type, ''), 'motorcycle')
    WHEN rp.vehicle_type = 'car' THEN 'car'
    ELSE 'motorcycle'
  END
  FROM public.rider_profiles rp
  WHERE rp.user_id = p_rider_id;
$function$;

CREATE OR REPLACE FUNCTION public.fn_order_required_vehicle(p_service_type text, p_vehicle_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    WHEN lower(COALESCE(p_service_type, 'food')) IN ('food', 'laundry') THEN 'motorcycle'
    WHEN lower(COALESCE(p_vehicle_type, 'motorcycle')) IN ('car', 'sedan', 'pickup', 'suv') THEN 'car'
    ELSE 'motorcycle'
  END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_active_vehicle(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_order_required_vehicle(text, text) FROM PUBLIC, anon;

-- 5) fn_place_service_order ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_place_service_order(
  p_service_type text, p_vehicle_type text,
  p_pickup_lat numeric, p_pickup_lng numeric, p_pickup_address text,
  p_drop_lat numeric, p_drop_lng numeric, p_drop_address text,
  p_drop_detail text DEFAULT NULL::text, p_contact_phone text DEFAULT NULL::text,
  p_payment_method public.payment_method DEFAULT 'cash'::public.payment_method,
  p_distance_km numeric DEFAULT NULL::numeric, p_parcel_weight_kg numeric DEFAULT 0,
  p_shopping_items jsonb DEFAULT '[]'::jsonb, p_note text DEFAULT NULL::text
)
RETURNS TABLE(order_id bigint, order_no text, distance_km numeric, delivery_fee integer, platform_fee integer, total_amount numeric, status public.order_status)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust BIGINT := public.fn_uid();
  v_user_phone TEXT;
  v_is_blacklisted BOOLEAN := false;
  v_norm_user_phone TEXT;
  v_norm_contact_phone TEXT;
  v_ban public.banned_phones%ROWTYPE;
  v_svc TEXT := lower(btrim(COALESCE(p_service_type, '')));
  v_veh TEXT := lower(btrim(COALESCE(p_vehicle_type, 'motorcycle')));
  v_is_car BOOLEAN;
  v_straight_km NUMERIC;
  v_max_allowed_km NUMERIC;
  v_dist_km NUMERIC;
  v_cfg JSONB := '{}'::jsonb;
  v_base_fare INTEGER;
  v_per_km INTEGER;
  v_extra_km INTEGER;
  v_weight_kg NUMERIC := GREATEST(0, LEAST(200, COALESCE(p_parcel_weight_kg, 0)));
  v_weight_surcharge INTEGER := 0;
  v_fee INTEGER;
  v_pf INTEGER := 2;
  v_total NUMERIC;
  v_status public.order_status;
  v_order_id BIGINT;
  v_order_no TEXT;
  v_flag_key TEXT;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนใช้บริการ' USING ERRCODE = '42501';
  END IF;
  SELECT u.phone INTO v_user_phone FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND THEN RAISE EXCEPTION 'บัญชีผู้ใช้ยังไม่พร้อมใช้งาน' USING ERRCODE = '42501'; END IF;

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การใช้บริการ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501'; END IF;

  IF v_svc NOT IN ('ride', 'parcel', 'mart') THEN
    RAISE EXCEPTION 'ประเภทบริการไม่ถูกต้อง (รองรับ ride / parcel / mart)' USING ERRCODE = '22023';
  END IF;

  v_flag_key := CASE v_svc WHEN 'mart' THEN 'MART_SERVICE_ENABLED' WHEN 'ride' THEN 'RIDE_SERVICE_ENABLED' ELSE 'PARCEL_SERVICE_ENABLED' END;
  IF NOT EXISTS (SELECT 1 FROM public.system_feature_flags f WHERE f.flag_key = v_flag_key AND f.is_enabled = true) THEN
    RAISE EXCEPTION '%', CASE v_svc
      WHEN 'mart' THEN 'บริการฝากซื้อของ (Mart) ปิดให้บริการชั่วคราว'
      WHEN 'ride' THEN 'บริการเรียกรถยังไม่เปิดให้บริการ (รอใบอนุญาตกรมการขนส่งทางบก)'
      ELSE 'บริการส่งพัสดุปิดให้บริการชั่วคราว' END
      USING ERRCODE = '42501';
  END IF;

  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกเงินสดหรือพร้อมเพย์' USING ERRCODE = '22023';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_contact_phone := public.fn_normalize_thai_phone(COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone));

  SELECT * INTO v_ban FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_contact_phone <> '' AND bp.normalized_phone = v_norm_contact_phone))
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501';
  END IF;

  v_straight_km := public.fn_distance_km(p_pickup_lat, p_pickup_lng, p_drop_lat, p_drop_lng);
  v_max_allowed_km := LEAST(100.0, GREATEST(v_straight_km * 2.5 + 3.0, 5.0));
  v_dist_km := LEAST(v_max_allowed_km, GREATEST(v_straight_km, ROUND(GREATEST(0, COALESCE(p_distance_km, v_straight_km)), 1)));

  BEGIN
    SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb) INTO v_cfg FROM public.app_settings WHERE key = 'platform_finance_settings_v1';
  EXCEPTION WHEN OTHERS THEN v_cfg := '{}'::jsonb;
  END;
  v_cfg := COALESCE(v_cfg, '{}'::jsonb);

  v_is_car := v_veh IN ('car', 'sedan', 'pickup', 'suv', 'รถยนต์') OR (v_svc IN ('parcel', 'mart') AND v_weight_kg > 20);
  v_base_fare := GREATEST(0, COALESCE(CASE WHEN v_is_car THEN (v_cfg->>'ride_car_base_fare')::numeric ELSE (v_cfg->>'ride_bike_base_fare')::numeric END, CASE WHEN v_is_car THEN 35 ELSE 20 END))::integer;
  v_per_km := GREATEST(0, COALESCE(CASE WHEN v_is_car THEN (v_cfg->>'ride_car_km_rate')::numeric ELSE (v_cfg->>'ride_bike_km_rate')::numeric END, CASE WHEN v_is_car THEN 10 ELSE 5 END))::integer;
  v_pf := GREATEST(0, COALESCE((v_cfg->>'ride_platform_fee')::numeric, 2))::integer;
  v_extra_km := CEIL(GREATEST(0, v_dist_km - 1.0))::INTEGER;

  IF v_svc IN ('parcel', 'mart') AND v_weight_kg > 20 THEN
    v_weight_surcharge := (CEIL(v_weight_kg - 20.0)::INTEGER) * 5;
  END IF;

  v_fee := v_base_fare + (v_extra_km * v_per_km) + v_weight_surcharge;
  v_total := ROUND((v_fee + v_pf)::NUMERIC, 2);

  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_svc <> 'ride' AND v_total > 500 THEN
      RAISE EXCEPTION 'ยอดค่าบริการเกิน 500 บาท ไม่อนุญาตให้ชำระเงินสด กรุณาเลือกพร้อมเพย์ QR' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_contact_phone <> '' AND bp.normalized_phone = v_norm_contact_phone))
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถใช้เงินสดได้ (รวมงานเรียกรถ)' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_status := CASE WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status ELSE 'pending_payment'::public.order_status END;

  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, vehicle_type, parcel_weight_kg, shopping_items,
    status, delivery_mode, pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee, merchant_platform_fee,
    total_amount, gp_percent, gp_amount, merchant_payout, rider_payout,
    payment_method, payment_status, note
  ) VALUES (
    v_cust, NULL, v_svc, CASE WHEN v_is_car THEN 'car' ELSE 'motorcycle' END, v_weight_kg,
    COALESCE(p_shopping_items, '[]'::jsonb),
    v_status, 'delivery', p_pickup_lat, p_pickup_lng, btrim(COALESCE(p_pickup_address, 'จุดรับ')),
    p_drop_lat, p_drop_lng, btrim(COALESCE(p_drop_address, 'จุดส่ง')), NULLIF(btrim(COALESCE(p_drop_detail, '')), ''),
    COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone),
    v_dist_km, 1, v_fee, 0, v_pf, 0,
    v_total, 0, 0, 0, v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(btrim(COALESCE(p_note, '')), '')
  )
  RETURNING id, orders.order_no INTO v_order_id, v_order_no;

  RETURN QUERY SELECT v_order_id, v_order_no, v_dist_km, v_fee, v_pf, v_total, v_status;
END;
$function$;

-- 6) Rider available jobs (vehicle-matched) ------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs()
RETURNS TABLE(id bigint, order_no character varying, shop_name character varying, shop_address text, shop_lat numeric, shop_lng numeric, drop_zone text, distance_km numeric, rider_payout numeric, total_amount numeric, payment_method character varying, item_count integer, ready_at timestamp with time zone, subtotal numeric, platform_fee numeric, service_type character varying, vehicle_type character varying, required_credit numeric, can_accept_now boolean, shortfall_amount numeric)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT
    o.id,
    o.order_no,
    COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address, 'จุดรับงาน')::varchar AS shop_name,
    COALESCE(NULLIF(btrim(m.address_text), ''), o.pickup_address, '')::text AS shop_address,
    COALESCE(m.lat, o.pickup_lat) AS shop_lat,
    COALESCE(m.lng, o.pickup_lng) AS shop_lng,
    COALESCE(NULLIF(split_part(COALESCE(o.drop_address, ''), ' ', 1), ''), 'ปลายทาง') || ' (พื้นที่ส่ง)' AS drop_zone,
    o.distance_km,
    o.rider_payout::numeric,
    o.total_amount,
    o.payment_method::varchar,
    GREATEST(
      (SELECT COUNT(*)::INT FROM public.order_items oi WHERE oi.order_id = o.id),
      CASE WHEN jsonb_typeof(o.shopping_items) = 'array' THEN jsonb_array_length(o.shopping_items) ELSE 0 END
    ) AS item_count,
    COALESCE(o.ready_at, o.accepted_at, o.placed_at) AS ready_at,
    COALESCE(o.subtotal, 0)::numeric AS subtotal,
    COALESCE(o.platform_fee, 0)::numeric AS platform_fee,
    COALESCE(o.service_type, 'food')::varchar AS service_type,
    public.fn_order_required_vehicle(o.service_type, o.vehicle_type)::varchar AS vehicle_type,
    calc.req_credit AS required_credit,
    calc.can_accept AS can_accept_now,
    calc.shortfall AS shortfall_amount
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  JOIN public.users rider_user ON rider_user.id = public.fn_my_user_id()
  JOIN public.rider_profiles rp ON rp.user_id = rider_user.id
  CROSS JOIN LATERAL public.fn_rider_credit_policy(rider_user.id) pol
  CROSS JOIN LATERAL (
    SELECT
      rc.req_credit,
      (rc.req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= rc.req_credit) AS can_accept,
      CASE
        WHEN rc.req_credit <= 0 THEN 0::numeric
        ELSE GREATEST(0::numeric, ROUND(rc.req_credit - GREATEST(COALESCE(pol.effective_available_credit, 0), 0), 2))
      END AS shortfall
    FROM (
      SELECT public.fn_required_rider_cash_credit(o.service_type, o.subtotal, o.platform_fee, o.payment_method::text) AS req_credit
    ) rc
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
  ORDER BY calc.can_accept DESC, COALESCE(o.ready_at, o.accepted_at, o.placed_at) ASC;
$function$;

-- 7) Rider accept job (vehicle check + laundry legs in 3-job cap) ---------------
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
  v_busy_laundry integer;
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
  IF p_order_id IS NULL THEN RAISE EXCEPTION 'กรุณาระบุงานที่ต้องการรับ' USING ERRCODE = '22023'; END IF;

  SELECT u.status, rp.is_verified, rp.is_online INTO v_user_status, v_verified, v_is_online
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;

  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;
  IF v_is_online IS DISTINCT FROM true THEN RAISE EXCEPTION 'กรุณาเปิดรับงานก่อนรับออเดอร์' USING ERRCODE = '42501'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_accept:' || v_me::text));
  PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || v_me::text));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้'; END IF;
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

  SELECT * INTO v_policy FROM public.fn_rider_credit_policy(v_me);
  IF COALESCE(v_policy.is_debt_overdue, false) THEN
    RAISE EXCEPTION 'บัญชีถูกล็อกชั่วคราวเนื่องจากมียอดเงินสดค้างส่ง ฿% เกิน % ชั่วโมง กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกทันที',
      v_policy.debt_amount, v_policy.lock_hours USING ERRCODE = 'P0001';
  END IF;

  v_required_credit := public.fn_required_rider_cash_credit(v_o.service_type, v_o.subtotal, v_o.platform_fee, v_o.payment_method::text);
  IF v_required_credit > 0 AND COALESCE(v_policy.effective_available_credit, 0) < v_required_credit THEN
    v_shortfall := GREATEST(0, ROUND(v_required_credit - GREATEST(COALESCE(v_policy.effective_available_credit, 0), 0), 2));
    RAISE EXCEPTION 'ยอดเงินเติมรับงานเงินสดไม่เพียงพอ (งานนี้ใช้ ฿% | ยอดเติมใช้ได้ ฿% | ขาดอีก ฿%) กรุณาเติมเงินผ่านพร้อมเพย์ QR หรือโยกจากกระเป๋ารายได้ก่อนครับ',
      v_required_credit, GREATEST(COALESCE(v_policy.effective_available_credit, 0), 0), v_shortfall USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_busy FROM public.orders
  WHERE rider_id = v_me AND status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status);
  SELECT count(*) INTO v_busy_laundry FROM public.laundry_orders lo
  WHERE lo.status NOT IN ('completed', 'cancelled')
    AND ((lo.leg1_rider_id = v_me AND lo.leg1_status IN ('assigned', 'picked_up'))
      OR (lo.leg2_rider_id = v_me AND lo.leg2_status IN ('assigned', 'picked_up')));
  IF (v_busy + v_busy_laundry) >= 3 THEN
    RAISE EXCEPTION 'คุณมีงานค้างในคิวครบสูงสุด 3 งานแล้ว (รวมงานซักผ้า) กรุณาปิดงานเดิมก่อนรับงานใหม่';
  END IF;

  UPDATE public.orders SET rider_id = v_me, status = 'rider_assigned'::public.order_status
  WHERE id = p_order_id
    AND status IN ('placed'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
    AND rider_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'งานนี้ถูกไรเดอร์ท่านอื่นรับไปแล้ว'; END IF;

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
    VALUES (v_o.merchant_id, 'order'::public.notif_type, 'ไรเดอร์รับงานแล้ว', 'มีไรเดอร์รับงานจัดส่งออเดอร์นี้แล้ว', p_order_id,
      jsonb_build_object('event', 'rider_assigned', 'order_id', p_order_id, 'order_no', v_o.order_no, 'rider_id', v_me, 'target_app_variant', 'merchant'));
  END IF;

  PERFORM public.fn_log('RIDER_ACCEPT_JOB', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' รับงาน (' || v_my_vehicle || ')');
END;
$function$;

-- 8) Laundry legs: motorcycle only -------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_laundry_rider_accept_leg(p_order_id bigint, p_leg text)
RETURNS public.laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_active_orders integer := 0;
  v_active_laundry integer := 0;
  v_lo public.laundry_orders%ROWTYPE;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL OR v_role <> 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่ผ่านการยืนยันแล้วเท่านั้นที่รับงานได้' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
    WHERE u.id = v_uid AND u.status = 'active'::public.user_status AND rp.is_verified = true
  ) THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ของคุณยังไม่เปิดใช้งานหรือยังไม่ผ่าน KYC' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(public.fn_rider_active_vehicle(v_uid), 'motorcycle') <> 'motorcycle' THEN
    RAISE EXCEPTION 'งานรับ-ส่งผ้าใช้รถมอเตอร์ไซค์ กรุณาสลับเป็นโหมดมอเตอร์ไซค์ก่อนรับงาน' USING ERRCODE = '42501';
  END IF;
  IF p_leg NOT IN ('leg1', 'leg2') THEN RAISE EXCEPTION 'ระบุขาจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023'; END IF;

  SELECT COUNT(*) INTO v_active_orders FROM public.orders
  WHERE rider_id = v_uid AND status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status);
  SELECT COUNT(*) INTO v_active_laundry FROM public.laundry_orders
  WHERE status NOT IN ('completed', 'cancelled')
    AND ((leg1_rider_id = v_uid AND leg1_status IN ('assigned', 'picked_up'))
      OR (leg2_rider_id = v_uid AND leg2_status IN ('assigned', 'picked_up')));
  IF (v_active_orders + v_active_laundry) >= 3 THEN
    RAISE EXCEPTION 'คิวงานของคุณเต็ม 3/3 งานแล้ว กรุณาปิดงานปัจจุบันก่อนรับงานใหม่' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์ซักผ้า #% ในระบบ', p_order_id; END IF;

  IF p_leg = 'leg1' THEN
    IF v_lo.status <> 'pickup_in_progress' OR v_lo.leg1_status <> 'open' OR v_lo.leg1_rider_id IS NOT NULL THEN
      RAISE EXCEPTION 'งานขาที่ 1 ถูกรับไปแล้วหรือไม่อยู่ในสถานะเปิดรับ' USING ERRCODE = '23514';
    END IF;
    UPDATE public.laundry_orders SET leg1_rider_id = v_uid, leg1_status = 'assigned', updated_at = now()
    WHERE id = p_order_id RETURNING * INTO v_out;
    INSERT INTO public.laundry_status_logs (laundry_order_id, status, actor_user_id, actor_type, note)
    VALUES (p_order_id, 'pickup_in_progress', v_uid, 'rider', 'ไรเดอร์ขา 1 รับงานไปรับตะกร้าผ้าแล้ว');
    RETURN v_out;
  END IF;

  IF v_lo.status <> 'ready_for_return' OR v_lo.leg2_status <> 'open' OR v_lo.leg2_rider_id IS NOT NULL OR v_lo.payment_status <> 'paid' THEN
    RAISE EXCEPTION 'งานขาที่ 2 ถูกรับไปแล้วหรือยังไม่พร้อมส่ง' USING ERRCODE = '23514';
  END IF;
  UPDATE public.laundry_orders SET leg2_rider_id = v_uid, leg2_status = 'assigned', status = 'returning', updated_at = now()
  WHERE id = p_order_id RETURNING * INTO v_out;
  INSERT INTO public.laundry_status_logs (laundry_order_id, status, actor_user_id, actor_type, note)
  VALUES (p_order_id, 'returning', v_uid, 'rider', 'ไรเดอร์ขา 2 รับงานส่งผ้าสะอาดคืนลูกค้าแล้ว');
  RETURN v_out;
END;
$function$;

-- 9) Rider set status with Mart Rule #29 gate ---------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_set_status(p_order_id bigint, p_new public.order_status, p_photo_url text DEFAULT NULL::text)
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
  IF v_photo_url IS NOT NULL AND v_photo_url !~ '^(https?://|[0-9]+/)' THEN v_photo_url := NULL; END IF;

  SELECT u.status, rp.is_verified INTO v_user_status, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ'; END IF;
  v_service_type := COALESCE(v_o.service_type::text, 'food');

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

  -- Mart Rule #29: live photo of goods + shop PromptPay QR must be sent in customer chat before pickup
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

  IF p_new = 'delivered' THEN
    v_notif_event := 'order_delivered';
    v_notif_title := '🎉 จัดส่งสำเร็จแล้ว! ออเดอร์ ' || v_order_no;
    v_notif_body := CASE
      WHEN v_service_type = 'ride' THEN 'ถึงจุดหมายปลายทางเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ DUMRI ครับ'
      WHEN v_service_type IN ('parcel', 'express') THEN 'ไรเดอร์จัดส่งพัสดุเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนน'
      WHEN v_service_type = 'mart' THEN 'ไรเดอร์ส่งของที่ฝากซื้อถึงมือเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนน'
      ELSE 'ไรเดอร์ส่งอาหารถึงมือเรียบร้อยแล้ว แตะเพื่อดูรูปยืนยันและให้คะแนนร้านค้า/ไรเดอร์'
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
      'service_type', v_service_type,
      'delivery_photo_url', CASE WHEN p_new = 'delivered' THEN COALESCE(v_photo_url, v_o.delivery_photo_url) ELSE NULL END,
      'target_app_variant', 'customer'
    )
  );
END;
$function$;

-- 10) Order detail: Mart shopping_items fallback -----------------------------
CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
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
      'has_pending_payment', EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = o.id AND p.status = 'pending'),
      'latest_payment_status', (SELECT p.status FROM public.payments p WHERE p.order_id = o.id ORDER BY p.id DESC LIMIT 1),
      'refund_status', (SELECT rr.status FROM public.refund_requests rr WHERE rr.order_id = o.id ORDER BY rr.id DESC LIMIT 1),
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
      OR public.fn_my_role() = 'admin'
    );
$function$;

-- 11) DUMRI Coin ledger --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_coin_cap_per_coin()
RETURNS numeric
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT COALESCE((
    SELECT l.max_redemption_baht_per_coin FROM public.dumri_coin_policy_and_ledger l
    WHERE l.entry_type = 'policy_baseline' ORDER BY l.created_at DESC, l.id DESC LIMIT 1
  ), 10.00);
$function$;

CREATE OR REPLACE FUNCTION public.fn_coin_balance(p_user_id bigint)
RETURNS integer
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT COALESCE(SUM(l.coins_delta), 0)::int FROM public.dumri_coin_policy_and_ledger l
  WHERE l.user_id = p_user_id AND l.entry_type IN ('issue', 'redeem', 'adjust');
$function$;

CREATE OR REPLACE FUNCTION public.fn_coin_eligible_orders(p_user_id bigint)
RETURNS integer
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT COUNT(*)::int
  FROM public.orders o
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.merchant_profiles mp ON mp.user_id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  WHERE o.customer_id = p_user_id
    AND o.status = 'delivered'::public.order_status
    AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
    AND (COALESCE(o.total_amount, o.subtotal, 0) + COALESCE(o.coin_discount_amount, 0)) >= 200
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
    );
$function$;

REVOKE ALL ON FUNCTION public.fn_coin_cap_per_coin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_coin_balance(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_coin_eligible_orders(bigint) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_trg_mint_dumri_coins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_eligible int;
  v_target int;
  v_issued int;
  v_global int;
  v_mint int;
  v_cap numeric;
BEGIN
  -- Mint on delivery
  IF NEW.status = 'delivered'::public.order_status
     AND OLD.status IS DISTINCT FROM 'delivered'::public.order_status
     AND NEW.customer_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('dumri_coin_mint'));
    v_eligible := public.fn_coin_eligible_orders(NEW.customer_id);
    v_target := floor(v_eligible / 10.0)::int;
    SELECT COALESCE(SUM(coins_delta), 0)::int INTO v_issued FROM public.dumri_coin_policy_and_ledger
    WHERE user_id = NEW.customer_id AND entry_type = 'issue';
    IF v_target > v_issued THEN
      SELECT COALESCE(SUM(coins_delta), 0)::int INTO v_global FROM public.dumri_coin_policy_and_ledger WHERE entry_type = 'issue';
      v_mint := LEAST(v_target - v_issued, GREATEST(0, 1000000 - v_global));
      IF v_mint > 0 THEN
        v_cap := public.fn_coin_cap_per_coin();
        INSERT INTO public.dumri_coin_policy_and_ledger (entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note)
        VALUES ('issue', NEW.customer_id, NEW.id, v_mint, v_cap, ROUND(v_mint * v_cap, 2),
          'สะสมครบ ' || (v_target * 10)::text || ' ออเดอร์ (ยอด >= 200 บาท) ได้รับเหรียญดำริ ' || v_mint::text || ' เหรียญ');
        INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
        VALUES (NEW.customer_id, 'system'::public.notif_type, '🪙 ได้รับเหรียญดำริใหม่!',
          'ยินดีด้วย คุณได้รับเหรียญดำริ ' || v_mint::text || ' เหรียญ ใช้เป็นส่วนลดค่าส่ง/ค่าอาหารได้ (ชำระพร้อมเพย์ QR)', NEW.id,
          jsonb_build_object('event', 'dumri_coin_issued', 'coins', v_mint, 'order_id', NEW.id, 'target_app_variant', 'customer'));
      END IF;
    END IF;

    -- Platform-funded coin discount booked as a paid marketing expense (reconciles every dashboard)
    IF COALESCE(NEW.coin_discount_amount, 0) > 0
       AND NOT EXISTS (SELECT 1 FROM public.system_operating_expenses se WHERE se.reference_no = 'COIN-ORDER-' || NEW.id::text) THEN
      INSERT INTO public.system_operating_expenses (title, category, amount, billing_cycle, status, expense_date, vendor, reference_no, detail)
      VALUES ('ส่วนลดเหรียญดำริ ออเดอร์ ' || COALESCE(NEW.order_no, '#' || NEW.id::text), 'marketing_ops',
        ROUND(NEW.coin_discount_amount, 2), 'one_time', 'paid', (now() AT TIME ZONE 'Asia/Bangkok')::date,
        'DUMRI Coin', 'COIN-ORDER-' || NEW.id::text,
        'แพลตฟอร์มรับภาระส่วนลดเหรียญ ' || NEW.coin_redeemed::text || ' เหรียญ (ไม่หักร้านค้า/ไรเดอร์)');
    END IF;
  END IF;

  -- Restore redeemed coins when order is cancelled / rejected before completion
  IF NEW.status IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
     AND OLD.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status)
     AND COALESCE(NEW.coin_redeemed, 0) > 0
     AND NOT EXISTS (
       SELECT 1 FROM public.dumri_coin_policy_and_ledger l
       WHERE l.order_id = NEW.id AND l.entry_type = 'adjust' AND l.coins_delta > 0
     ) THEN
    INSERT INTO public.dumri_coin_policy_and_ledger (entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note)
    VALUES ('adjust', NEW.customer_id, NEW.id, NEW.coin_redeemed, public.fn_coin_cap_per_coin(),
      ROUND(NEW.coin_discount_amount, 2), 'คืนเหรียญอัตโนมัติ เนื่องจากออเดอร์ถูกยกเลิก');
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'fn_trg_mint_dumri_coins skipped for order %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_mint_dumri_coins() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_mint_dumri_coins ON public.orders;
CREATE TRIGGER trg_mint_dumri_coins
AFTER UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.fn_trg_mint_dumri_coins();

CREATE OR REPLACE FUNCTION public.fn_customer_redeem_coins_on_order(p_order_id bigint, p_coins integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_o public.orders%ROWTYPE;
  v_balance int;
  v_cap numeric;
  v_discount numeric(12,2);
  v_new_total numeric(12,2);
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบด้วยบัญชีลูกค้า' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_coins IS NULL OR p_coins < 1 OR p_coins > 5 THEN
    RAISE EXCEPTION 'ใช้เหรียญได้ครั้งละ 1-5 เหรียญต่อออเดอร์' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('dumri_coin_user:' || v_me::text));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND customer_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้' USING ERRCODE = '42501'; END IF;
  IF v_o.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ใช้เหรียญดำริได้เฉพาะออเดอร์ที่ชำระผ่านพร้อมเพย์ QR' USING ERRCODE = '22023';
  END IF;
  IF v_o.status <> 'pending_payment'::public.order_status OR v_o.payment_status <> 'unpaid'::public.payment_status THEN
    RAISE EXCEPTION 'ใช้เหรียญได้เฉพาะก่อนชำระเงินเท่านั้น' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(v_o.coin_redeemed, 0) > 0 THEN
    RAISE EXCEPTION 'ออเดอร์นี้ใช้เหรียญไปแล้ว' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = p_order_id AND p.status IN ('pending', 'verified', 'paid')) THEN
    RAISE EXCEPTION 'มีการแนบสลิปแล้ว ไม่สามารถใช้เหรียญเพิ่มได้' USING ERRCODE = '22023';
  END IF;

  v_balance := public.fn_coin_balance(v_me);
  IF v_balance < p_coins THEN
    RAISE EXCEPTION 'เหรียญดำริไม่พอ (มี % เหรียญ)', v_balance USING ERRCODE = '22023';
  END IF;

  v_cap := public.fn_coin_cap_per_coin();
  v_discount := LEAST(ROUND(p_coins * v_cap, 2), GREATEST(0, ROUND(COALESCE(v_o.total_amount, 0) - 1, 2)));
  IF v_discount <= 0 THEN RAISE EXCEPTION 'ยอดออเดอร์ต่ำเกินกว่าจะใช้เหรียญได้' USING ERRCODE = '22023'; END IF;
  v_new_total := ROUND(v_o.total_amount - v_discount, 2);

  UPDATE public.orders
  SET total_amount = v_new_total, coin_redeemed = p_coins, coin_discount_amount = v_discount
  WHERE id = p_order_id;

  INSERT INTO public.dumri_coin_policy_and_ledger (entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note, created_by)
  VALUES ('redeem', v_me, p_order_id, -p_coins, v_cap, -v_discount,
    'ใช้เหรียญเป็นส่วนลด ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text), v_me);

  RETURN jsonb_build_object('ok', true, 'coins_redeemed', p_coins, 'discount_amount', v_discount,
    'new_total_amount', v_new_total, 'balance_after', v_balance - p_coins);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_customer_redeem_coins_on_order(bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_customer_redeem_coins_on_order(bigint, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_customer_coin_ledger(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT COALESCE(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb)
  FROM (
    SELECT l.id, l.entry_type, l.coins_delta, l.order_id, o.order_no, l.note, l.created_at
    FROM public.dumri_coin_policy_and_ledger l
    LEFT JOIN public.orders o ON o.id = l.order_id
    WHERE l.user_id = public.fn_my_user_id()
      AND l.entry_type IN ('issue', 'redeem', 'adjust')
    ORDER BY l.created_at DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)
  ) x;
$function$;

REVOKE ALL ON FUNCTION public.fn_customer_coin_ledger(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_customer_coin_ledger(integer) TO authenticated;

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
BEGIN
  IF v_caller_id IS NULL THEN RAISE EXCEPTION 'Unauthorized: authentication required' USING ERRCODE = '42501'; END IF;
  IF NOT v_is_admin AND v_target_id <> v_caller_id THEN
    RAISE EXCEPTION 'Forbidden: cannot inspect another customer coin balance' USING ERRCODE = '42501';
  END IF;

  v_eligible := public.fn_coin_eligible_orders(v_target_id);
  SELECT
    COALESCE(SUM(coins_delta) FILTER (WHERE entry_type = 'issue'), 0)::int,
    COALESCE(SUM(ABS(coins_delta)) FILTER (WHERE entry_type = 'redeem'), 0)::int,
    COALESCE(SUM(coins_delta) FILTER (WHERE entry_type IN ('issue', 'redeem', 'adjust')), 0)::int
  INTO v_issued, v_redeemed, v_balance
  FROM public.dumri_coin_policy_and_ledger WHERE user_id = v_target_id;
  SELECT COALESCE(SUM(coins_delta), 0)::int INTO v_system FROM public.dumri_coin_policy_and_ledger WHERE entry_type = 'issue';

  RETURN jsonb_build_object(
    'customer_id', v_target_id,
    'total_eligible_orders', v_eligible,
    'excluded_self_dealing_orders', 0,
    'coins', GREATEST(v_balance, 0),
    'issued_coins', v_issued,
    'redeemed_coins', v_redeemed,
    'current_cycle_orders', (v_eligible % 10),
    'orders_needed_for_next_coin', 10 - (v_eligible % 10),
    'max_redemption_baht_per_coin', public.fn_coin_cap_per_coin(),
    'system_issued_coins', v_system,
    'max_system_coins', 1000000
  );
END;
$function$;
