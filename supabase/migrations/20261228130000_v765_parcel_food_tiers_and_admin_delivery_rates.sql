-- =============================================================================
-- Migration: 20261228130000_v765_parcel_food_tiers_and_admin_delivery_rates.sql
-- Founder Approved Option 1 (v7.65):
--   1. Express Parcel (Bike <= 20 kg): uses 7-tier smooth Food Delivery schedule
--      (`public.fn_delivery_fee` / `public.pricing_tiers`) + configurable parcel
--      weight surcharge (default free <= 20 kg, +5 THB/kg).
--   2. Express Parcel (Car or > 20 kg safety rule): uses configurable dedicated
--      Car Express rate (default 35 THB base + 10 THB/km) + parcel weight surcharge.
--   3. Unified Super Admin Delivery Rate Sync (`fn_sync_gp_tiers_from_finance_json`):
--      auto-syncs all 7 continuous Food tiers in `public.pricing_tiers` (zero jumps)
--      whenever `public.app_settings` (`platform_finance_settings_v1`) updates.
--   4. `fn_laundry_calc_food_delivery_fee` & `fn_calc_bundle_hop_fee` now read live
--      admin-configured rates instead of hardcoded literals.
--   5. Non-destructive backfill of `platform_finance_settings_v1` (preserves ALL
--      existing Founder-customized live values).
-- =============================================================================

BEGIN;

-- 1) Dynamic 7-Tier Smooth Food Delivery Function (reads active pricing_tiers rates)
CREATE OR REPLACE FUNCTION public.fn_delivery_fee(p_distance numeric, p_version integer DEFAULT 1)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  t        public.pricing_tiers%ROWTYPE;
  fee      numeric;
  extra_km numeric;
BEGIN
  IF p_distance IS NULL OR p_distance = 'NaN'::numeric OR p_distance < 0 THEN
    RAISE EXCEPTION 'ระยะทางไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO t
  FROM public.pricing_tiers
  WHERE is_active = true
    AND version = p_version
    AND (max_km IS NULL OR p_distance <= max_km)
  ORDER BY min_km ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบเรทค่าส่งสำหรับระยะ % กม.', p_distance USING ERRCODE = '22023';
  END IF;

  fee := GREATEST(0, COALESCE(t.base_fare, 0));
  IF t.base_at_km IS NOT NULL THEN
    extra_km := GREATEST(p_distance - t.base_at_km, 0);
    IF t.max_km IS NOT NULL AND t.max_km <= 5.00 THEN
      -- Short-distance smooth step-up tiers (1.01-1.5 / 1.51-2.5 / 2.51-5.0 km)
      fee := fee + CEIL(ROUND(extra_km * GREATEST(0, COALESCE(t.per_km_rate, 0)), 6));
    ELSE
      -- Long-distance continuous tiers (5.01-10 / 10.01-15 / >15 km)
      fee := fee + ROUND(extra_km * GREATEST(0, COALESCE(t.per_km_rate, 0)), 6);
    END IF;
  END IF;

  RETURN GREATEST(0, TRUNC(fee)::integer);
END;
$function$;

-- 2) Laundry leg fee delegates to live `fn_delivery_fee` (single source of truth)
CREATE OR REPLACE FUNCTION public.fn_laundry_calc_food_delivery_fee(p_distance_km numeric)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_d numeric := CASE
    WHEN p_distance_km IS NULL OR p_distance_km = 'NaN'::numeric THEN 0
    ELSE GREATEST(0, p_distance_km)
  END;
  v_ver integer := 1;
BEGIN
  BEGIN
    SELECT COALESCE(NULLIF(value, '')::integer, 1)
      INTO v_ver
    FROM public.app_settings
    WHERE key = 'pricing_version';
  EXCEPTION WHEN OTHERS THEN
    v_ver := 1;
  END;

  RETURN public.fn_delivery_fee(v_d, COALESCE(v_ver, 1));
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_laundry_calc_food_delivery_fee(numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_calc_food_delivery_fee(numeric) TO authenticated, service_role;

-- 3) Multi-shop bundle inter-shop hop fee reads admin-configured rates
CREATE OR REPLACE FUNCTION public.fn_calc_bundle_hop_fee(p_hop_distance_km numeric)
RETURNS integer
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_d numeric := CASE
    WHEN p_hop_distance_km IS NULL OR p_hop_distance_km = 'NaN'::numeric THEN 0
    ELSE GREATEST(0, ROUND(p_hop_distance_km, 3))
  END;
  v_cfg jsonb := '{}'::jsonb;
  v_hop_base integer := 5;
  v_hop_rate integer := 5;
  v_extra_km integer;
BEGIN
  BEGIN
    SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb)
      INTO v_cfg
    FROM public.app_settings
    WHERE key = 'platform_finance_settings_v1';
  EXCEPTION WHEN OTHERS THEN
    v_cfg := '{}'::jsonb;
  END;

  v_hop_base := GREATEST(0, LEAST(1000, COALESCE((v_cfg->>'bundle_hop_base_fee')::numeric, 5)))::integer;
  v_hop_rate := GREATEST(0, LEAST(500, COALESCE((v_cfg->>'bundle_hop_per_km_rate')::numeric, 5)))::integer;

  IF v_d <= 1.000 THEN
    RETURN v_hop_base;
  END IF;
  v_extra_km := CEIL(v_d - 1.000)::integer;
  RETURN v_hop_base + (GREATEST(1, v_extra_km) * v_hop_rate);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_calc_bundle_hop_fee(numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_calc_bundle_hop_fee(numeric) TO authenticated, service_role;

-- 4) Auto-sync BOTH `gp_tiers` AND 7 continuous `pricing_tiers` rows from `app_settings`
CREATE OR REPLACE FUNCTION public.fn_sync_gp_tiers_from_finance_json(p_raw_value text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_json jsonb;
  v_t1 numeric;
  v_t2 numeric;
  v_t3 numeric;
  v_m1 integer;
  v_m2 integer;
  v_b1 numeric;
  v_r2 numeric;
  v_r3 numeric;
  v_r4 numeric;
  v_r5 numeric;
  v_r6 numeric;
  v_r7 numeric;
  v_b2 numeric;
  v_b3 numeric;
  v_b4 numeric;
  v_b5 numeric;
  v_b6 numeric;
  v_b7 numeric;
BEGIN
  IF p_raw_value IS NULL OR btrim(p_raw_value) = '' THEN
    RETURN;
  END IF;
  v_json := p_raw_value::jsonb;

  -- A) GP Tiers sync (preserved from v7.40)
  v_t1 := GREATEST(0, COALESCE((v_json->>'gp_tier_1_percent')::numeric, (v_json->>'gp_percent')::numeric, 5));
  v_t2 := GREATEST(0, COALESCE((v_json->>'gp_tier_2_percent')::numeric, 7));
  v_t3 := GREATEST(0, COALESCE((v_json->>'gp_tier_3_percent')::numeric, 10));
  v_m1 := GREATEST(1, COALESCE((v_json->>'gp_tier_1_max_orders')::integer, 500));
  v_m2 := GREATEST(v_m1 + 1, COALESCE((v_json->>'gp_tier_2_max_orders')::integer, 1000));

  UPDATE public.gp_tiers SET gp_percent = v_t1 WHERE is_active = true AND min_monthly_orders = 0;
  UPDATE public.gp_tiers SET gp_percent = v_t2, min_monthly_orders = v_m1
   WHERE id = (
     SELECT id FROM public.gp_tiers WHERE is_active = true AND min_monthly_orders > 0 ORDER BY min_monthly_orders ASC LIMIT 1
   );
  UPDATE public.gp_tiers SET gp_percent = v_t3, min_monthly_orders = v_m2
   WHERE id = (
     SELECT id FROM public.gp_tiers WHERE is_active = true AND min_monthly_orders > 0 ORDER BY min_monthly_orders DESC LIMIT 1
   );

  -- B) 7-Tier Continuous Food Delivery Pricing sync (zero jumps across boundaries)
  v_b1 := ROUND(GREATEST(0, LEAST(1000, COALESCE((v_json->>'food_base_fare')::numeric, 15))));
  v_r2 := GREATEST(0, LEAST(500, COALESCE((v_json->>'food_tier2_per_km')::numeric, 10)));
  v_r3 := GREATEST(0, LEAST(500, COALESCE((v_json->>'food_tier3_per_km')::numeric, 5)));
  v_r4 := GREATEST(0, LEAST(500, COALESCE((v_json->>'food_tier4_per_km')::numeric, 2)));
  v_r5 := GREATEST(0, LEAST(500, COALESCE((v_json->>'food_tier5_per_km')::numeric, 5)));
  v_r6 := GREATEST(0, LEAST(500, COALESCE((v_json->>'food_tier6_per_km')::numeric, 7)));
  v_r7 := GREATEST(0, LEAST(500, COALESCE((v_json->>'food_tier7_per_km')::numeric, 10)));

  v_b2 := v_b1;
  v_b3 := v_b2 + CEIL(ROUND(0.5 * v_r2, 6));
  v_b4 := v_b3 + CEIL(ROUND(1.0 * v_r3, 6));
  v_b5 := v_b4 + CEIL(ROUND(2.5 * v_r4, 6));
  v_b6 := v_b5 + TRUNC(ROUND(5.0 * v_r5, 6));
  v_b7 := v_b6 + TRUNC(ROUND(5.0 * v_r6, 6));

  UPDATE public.pricing_tiers
     SET base_fare = v_b1, base_at_km = NULL, per_km_rate = 0
   WHERE version = 1 AND is_active = true AND min_km = 0 AND max_km = 1.0;

  UPDATE public.pricing_tiers
     SET base_fare = v_b2, base_at_km = 1.0, per_km_rate = v_r2
   WHERE version = 1 AND is_active = true AND min_km = 1.0 AND max_km = 1.5;

  UPDATE public.pricing_tiers
     SET base_fare = v_b3, base_at_km = 1.5, per_km_rate = v_r3
   WHERE version = 1 AND is_active = true AND min_km = 1.5 AND max_km = 2.5;

  UPDATE public.pricing_tiers
     SET base_fare = v_b4, base_at_km = 2.5, per_km_rate = v_r4
   WHERE version = 1 AND is_active = true AND min_km = 2.5 AND max_km = 5.0;

  UPDATE public.pricing_tiers
     SET base_fare = v_b5, base_at_km = 5.0, per_km_rate = v_r5
   WHERE version = 1 AND is_active = true AND min_km = 5.0 AND max_km = 10.0;

  UPDATE public.pricing_tiers
     SET base_fare = v_b6, base_at_km = 10.0, per_km_rate = v_r6
   WHERE version = 1 AND is_active = true AND min_km = 10.0 AND max_km = 15.0;

  UPDATE public.pricing_tiers
     SET base_fare = v_b7, base_at_km = 15.0, per_km_rate = v_r7
   WHERE version = 1 AND is_active = true AND min_km = 15.0 AND max_km IS NULL;
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_sync_gp_tiers_from_finance_json(text) FROM PUBLIC, anon, authenticated;

-- 5) Update `fn_place_service_order`:
--    - Parcel Bike (<= 20 kg) uses 7-tier Food Delivery (`fn_delivery_fee`) + configurable weight surcharge
--    - Parcel Car (or > 20 kg safety lock) uses dedicated `parcel_car_base_fare` / `parcel_car_km_rate` + weight surcharge
--    - Ride & Mart remain on `ride_bike_*` / `ride_car_*`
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
RETURNS TABLE(order_id bigint, order_no text, distance_km numeric, delivery_fee integer, platform_fee integer, total_amount numeric, status order_status)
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

  BEGIN
    SELECT COALESCE(NULLIF(value, '')::integer, 1) INTO v_ver FROM public.app_settings WHERE key = 'pricing_version';
  EXCEPTION WHEN OTHERS THEN v_ver := 1;
  END;
  v_ver := COALESCE(v_ver, 1);

  v_is_car := v_veh IN ('car', 'sedan', 'pickup', 'suv', 'รถยนต์') OR (v_svc IN ('parcel', 'mart') AND v_weight_kg > 20);
  v_pf := GREATEST(0, COALESCE((v_cfg->>'ride_platform_fee')::numeric, 2))::integer;
  v_parcel_free_kg := GREATEST(0, LEAST(200, COALESCE((v_cfg->>'parcel_free_weight_kg')::numeric, 20)));
  v_parcel_kg_rate := GREATEST(0, COALESCE((v_cfg->>'parcel_overweight_per_kg')::numeric, 5))::integer;

  IF v_svc = 'parcel' THEN
    IF v_weight_kg > v_parcel_free_kg THEN
      v_weight_surcharge := (CEIL(v_weight_kg - v_parcel_free_kg)::integer) * v_parcel_kg_rate;
    END IF;
    IF NOT v_is_car THEN
      -- Motorcycle Express Parcel follows the 7-tier Food Delivery table + weight surcharge
      v_fee := public.fn_delivery_fee(v_dist_km, v_ver) + v_weight_surcharge;
    ELSE
      -- Car Express Parcel uses dedicated car parcel base + per-km rate + weight surcharge
      v_base_fare := GREATEST(0, COALESCE((v_cfg->>'parcel_car_base_fare')::numeric, (v_cfg->>'ride_car_base_fare')::numeric, 35))::integer;
      v_per_km := GREATEST(0, COALESCE((v_cfg->>'parcel_car_km_rate')::numeric, (v_cfg->>'ride_car_km_rate')::numeric, 10))::integer;
      v_extra_km := CEIL(GREATEST(0, v_dist_km - 1.0))::integer;
      v_fee := v_base_fare + (v_extra_km * v_per_km) + v_weight_surcharge;
    END IF;
  ELSE
    v_base_fare := GREATEST(0, COALESCE(CASE WHEN v_is_car THEN (v_cfg->>'ride_car_base_fare')::numeric ELSE (v_cfg->>'ride_bike_base_fare')::numeric END, CASE WHEN v_is_car THEN 35 ELSE 20 END))::integer;
    v_per_km := GREATEST(0, COALESCE(CASE WHEN v_is_car THEN (v_cfg->>'ride_car_km_rate')::numeric ELSE (v_cfg->>'ride_bike_km_rate')::numeric END, CASE WHEN v_is_car THEN 10 ELSE 5 END))::integer;
    v_extra_km := CEIL(GREATEST(0, v_dist_km - 1.0))::integer;
    IF v_svc = 'mart' AND v_weight_kg > 20 THEN
      v_weight_surcharge := (CEIL(v_weight_kg - 20.0)::integer) * v_parcel_kg_rate;
    END IF;
    v_fee := v_base_fare + (v_extra_km * v_per_km) + v_weight_surcharge;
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

-- 6) Non-destructive backfill: defaults || existing preserves ALL live Founder overrides!
UPDATE public.app_settings
SET value = (
  jsonb_build_object(
    'food_base_fare', 15,
    'food_tier2_per_km', 10,
    'food_tier3_per_km', 5,
    'food_tier4_per_km', 2,
    'food_tier5_per_km', 5,
    'food_tier6_per_km', 7,
    'food_tier7_per_km', 10,
    'bundle_hop_base_fee', 5,
    'bundle_hop_per_km_rate', 5,
    'parcel_free_weight_kg', 20,
    'parcel_overweight_per_kg', 5,
    'parcel_car_base_fare', 35,
    'parcel_car_km_rate', 10
  ) || COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb)
)::text
WHERE key = 'platform_finance_settings_v1';

COMMIT;
