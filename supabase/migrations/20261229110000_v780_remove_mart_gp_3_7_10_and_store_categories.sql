-- ============================================================================
-- Migration: v7.80 Retire Standalone Mart + Lock GP 3% / 7% / 10% Defaults
--
-- 1. Neutralize public.fn_get_popular_mart_places() (non-destructive empty set)
--    and revoke PUBLIC/anon/authenticated execute access.
-- 2. Update public.fn_place_service_order() to allow ONLY ('ride', 'parcel').
--    Fresh produce, groceries, hardware & supplies now join as partner stores
--    under merchant_profiles.category (ordered through the standard food/store flow).
-- 3. Update public.fn_get_merchant_monthly_gp_rate() final fallback from 5.00% -> 3.00%
--    to match the Founder's 3% / 7% / 10% GP tier rule (editable by Super Admin).
-- 4. Remove MART_SERVICE_ENABLED from public.system_feature_flags (inside DO block;
--    audit log FK is ON DELETE CASCADE) and align app_settings gp_percent -> 3 when
--    gp_tier_1_percent = 3 and gp_percent = 7.
-- ============================================================================

-- 1) Neutralize fn_get_popular_mart_places (returns 0 rows, zero PUBLIC/anon access)
CREATE OR REPLACE FUNCTION public.fn_get_popular_mart_places(p_limit integer DEFAULT 12)
RETURNS TABLE(
  place_key text,
  name text,
  address text,
  lat numeric,
  lng numeric,
  order_count bigint,
  first_ordered_at timestamp with time zone,
  last_ordered_at timestamp with time zone
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  -- Mart standalone service retired permanently in v7.80.
  RETURN;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_popular_mart_places(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_get_popular_mart_places(integer) TO service_role;

-- 2) Update fn_place_service_order: support ONLY ride / parcel (reject mart)
CREATE OR REPLACE FUNCTION public.fn_place_service_order(
  p_service_type text,
  p_vehicle_type text,
  p_pickup_lat numeric,
  p_pickup_lng numeric,
  p_pickup_address text,
  p_drop_lat numeric,
  p_drop_lng numeric,
  p_drop_address text,
  p_drop_detail text DEFAULT NULL::text,
  p_contact_phone text DEFAULT NULL::text,
  p_payment_method payment_method DEFAULT 'cash'::payment_method,
  p_distance_km numeric DEFAULT NULL::numeric,
  p_parcel_weight_kg numeric DEFAULT 0,
  p_shopping_items jsonb DEFAULT '[]'::jsonb,
  p_note text DEFAULT NULL::text
)
RETURNS TABLE(
  order_id bigint,
  order_no text,
  distance_km numeric,
  delivery_fee integer,
  platform_fee integer,
  total_amount numeric,
  status order_status
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust BIGINT := public.fn_uid();
  v_user_role public.user_role;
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
  v_ver INTEGER := 1;
  v_base_fare INTEGER;
  v_per_km INTEGER;
  v_extra_km INTEGER;
  v_weight_kg NUMERIC;
  v_parcel_free_kg NUMERIC := 20;
  v_parcel_kg_rate INTEGER := 5;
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
  SELECT u.role, u.phone INTO v_user_role, v_user_phone FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND OR v_user_role <> 'customer'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่ใช้บริการนี้ได้' USING ERRCODE = '42501';
  END IF;

  IF p_pickup_lat IS NULL OR p_pickup_lng IS NULL OR p_drop_lat IS NULL OR p_drop_lng IS NULL
     OR p_pickup_lat = 'NaN'::numeric OR p_pickup_lng = 'NaN'::numeric
     OR p_drop_lat = 'NaN'::numeric OR p_drop_lng = 'NaN'::numeric
     OR p_pickup_lat < -90 OR p_pickup_lat > 90 OR p_pickup_lng < -180 OR p_pickup_lng > 180
     OR p_drop_lat < -90 OR p_drop_lat > 90 OR p_drop_lng < -180 OR p_drop_lng > 180 THEN
    RAISE EXCEPTION 'พิกัดจุดรับหรือจุดส่งไม่ถูกต้อง กรุณาปักหมุดใหม่อีกครั้ง' USING ERRCODE = '22023';
  END IF;

  IF p_distance_km = 'NaN'::numeric OR p_parcel_weight_kg = 'NaN'::numeric THEN
    RAISE EXCEPTION 'ข้อมูลระยะทางหรือน้ำหนักพัสดุไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  v_weight_kg := GREATEST(0, LEAST(200, COALESCE(p_parcel_weight_kg, 0)));

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การใช้บริการ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501'; END IF;

  IF v_svc NOT IN ('ride', 'parcel') THEN
    RAISE EXCEPTION 'ประเภทบริการไม่ถูกต้อง (รองรับเฉพาะ ride / parcel — สินค้าของสดและร้านค้าทั่วไปสั่งซื้อผ่านหน้าร้านค้าได้โดยตรง)' USING ERRCODE = '22023';
  END IF;

  v_flag_key := CASE v_svc WHEN 'ride' THEN 'RIDE_SERVICE_ENABLED' ELSE 'PARCEL_SERVICE_ENABLED' END;
  IF NOT EXISTS (SELECT 1 FROM public.system_feature_flags f WHERE f.flag_key = v_flag_key AND f.is_enabled = true) THEN
    RAISE EXCEPTION '%', CASE v_svc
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

  BEGIN
    SELECT COALESCE(NULLIF(value, '')::integer, 1) INTO v_ver FROM public.app_settings WHERE key = 'pricing_version';
  EXCEPTION WHEN OTHERS THEN v_ver := 1;
  END;
  v_ver := COALESCE(v_ver, 1);

  v_is_car := v_veh IN ('car', 'sedan', 'pickup', 'suv', 'รถยนต์') OR (v_svc = 'parcel' AND v_weight_kg > 20);
  v_pf := GREATEST(0, COALESCE((v_cfg->>'ride_platform_fee')::numeric, 2))::integer;
  v_parcel_free_kg := GREATEST(0, LEAST(200, COALESCE((v_cfg->>'parcel_free_weight_kg')::numeric, 20)));
  v_parcel_kg_rate := GREATEST(0, COALESCE((v_cfg->>'parcel_overweight_per_kg')::numeric, 5))::integer;

  IF v_svc = 'parcel' THEN
    IF v_weight_kg > v_parcel_free_kg THEN
      v_weight_surcharge := (CEIL(v_weight_kg - v_parcel_free_kg)::integer) * v_parcel_kg_rate;
    END IF;
    IF NOT v_is_car THEN
      v_fee := public.fn_delivery_fee(v_dist_km, v_ver) + v_weight_surcharge;
    ELSE
      v_base_fare := GREATEST(0, COALESCE((v_cfg->>'parcel_car_base_fare')::numeric, (v_cfg->>'ride_car_base_fare')::numeric, 35))::integer;
      v_per_km := GREATEST(0, COALESCE((v_cfg->>'parcel_car_km_rate')::numeric, (v_cfg->>'ride_car_km_rate')::numeric, 10))::integer;
      v_extra_km := CEIL(GREATEST(0, v_dist_km - 1.0))::integer;
      v_fee := v_base_fare + (v_extra_km * v_per_km) + v_weight_surcharge;
    END IF;
  ELSE
    v_base_fare := GREATEST(0, COALESCE(CASE WHEN v_is_car THEN (v_cfg->>'ride_car_base_fare')::numeric ELSE (v_cfg->>'ride_bike_base_fare')::numeric END, CASE WHEN v_is_car THEN 35 ELSE 20 END))::integer;
    v_per_km := GREATEST(0, COALESCE(CASE WHEN v_is_car THEN (v_cfg->>'ride_car_km_rate')::numeric ELSE (v_cfg->>'ride_bike_km_rate')::numeric END, CASE WHEN v_is_car THEN 10 ELSE 5 END))::integer;
    v_extra_km := CEIL(GREATEST(0, v_dist_km - 1.0))::integer;
    v_fee := v_base_fare + (v_extra_km * v_per_km);
  END IF;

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
    v_dist_km, v_ver, v_fee, 0, v_pf, 0,
    v_total, 0, 0, 0, v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(btrim(COALESCE(p_note, '')), '')
  )
  RETURNING id, orders.order_no INTO v_order_id, v_order_no;

  RETURN QUERY SELECT v_order_id, v_order_no, v_dist_km, v_fee, v_pf, v_total, v_status;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_place_service_order(text, text, numeric, numeric, text, numeric, numeric, text, text, text, public.payment_method, numeric, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_place_service_order(text, text, numeric, numeric, text, numeric, numeric, text, text, text, public.payment_method, numeric, numeric, jsonb, text) TO authenticated, service_role;

-- 3) Update fn_get_merchant_monthly_gp_rate fallback: 5.00% -> 3.00% (Founder GP 3%/7%/10%)
CREATE OR REPLACE FUNCTION public.fn_get_merchant_monthly_gp_rate(
  p_merchant_id bigint,
  p_check_time timestamp with time zone DEFAULT now()
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_month_start timestamptz;
  v_next_month timestamptz;
  v_order_seq integer;
  v_fixed_tier_id bigint;
  v_gp numeric;
BEGIN
  SELECT mp.gp_tier_id INTO v_fixed_tier_id
  FROM public.merchant_profiles mp
  WHERE mp.user_id = p_merchant_id;

  IF v_fixed_tier_id IS NOT NULL THEN
    SELECT gt.gp_percent INTO v_gp
    FROM public.gp_tiers gt
    WHERE gt.id = v_fixed_tier_id AND gt.is_active = true;
    IF v_gp IS NOT NULL THEN
      RETURN v_gp;
    END IF;
  END IF;

  v_month_start := date_trunc('month', p_check_time AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
  v_next_month := (date_trunc('month', p_check_time AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';

  SELECT COUNT(*)::integer + 1
    INTO v_order_seq
  FROM public.orders
  WHERE merchant_id = p_merchant_id
    AND status = 'delivered'
    AND (payment_method = 'cash'::public.payment_method OR payment_status = 'paid'::public.payment_status)
    AND COALESCE(delivered_at, placed_at) >= v_month_start
    AND COALESCE(delivered_at, placed_at) < v_next_month
    AND COALESCE(gp_excluded, false) = false;

  SELECT gp_percent INTO v_gp
  FROM public.gp_tiers
  WHERE is_active AND min_monthly_orders <= v_order_seq
  ORDER BY min_monthly_orders DESC
  LIMIT 1;

  IF v_gp IS NULL THEN
    SELECT gp_percent INTO v_gp
    FROM public.gp_tiers
    WHERE is_active
    ORDER BY min_monthly_orders ASC
    LIMIT 1;
  END IF;

  RETURN COALESCE(v_gp, 3.00);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_merchant_monthly_gp_rate(bigint, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_merchant_monthly_gp_rate(bigint, timestamp with time zone) TO authenticated, service_role;

-- 4) Retire MART_SERVICE_ENABLED flag & align gp_percent base to Tier 1 (3%)
DO $$
BEGIN
  DELETE FROM public.system_feature_flags
  WHERE flag_key = 'MART_SERVICE_ENABLED';

  UPDATE public.app_settings
  SET value = jsonb_set(value::jsonb, '{gp_percent}', '3'::jsonb)::text
  WHERE key = 'platform_finance_settings_v1'
    AND NULLIF(value, '') IS NOT NULL
    AND COALESCE((value::jsonb->>'gp_tier_1_percent')::numeric, -1) = 3
    AND COALESCE((value::jsonb->>'gp_percent')::numeric, -1) = 7;
END $$;
