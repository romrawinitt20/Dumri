-- DUMRI v8.03: Pre-Live-Field-Test Financial & Security Hardening
-- Covers:
--   1. fn_admin_upsert_app_setting (Super Admin allowlisted app_settings writer)
--   2. Fee rules & GP 3% fallback sync (fn_sync_gp_tiers_from_finance_json, dynamic bundle lead fee,
--      ride_fee_enabled honor, LAUNDRY_SERVICE_ENABLED flag + fix broken v750 laundry column names)
--   3. Reject synthetic e.../g... phone IDs & enforce reachable Thai phone on all 4 order RPCs
--   4. Eliminate 2x rider bonus double-payout & protect Laundry Leg 1 rider payout on unpaid cancel
--   5. Multi-shop bundle Rule #26 1-strike-per-bundle + idempotent fn_ban_customer_phone + laundry reset trigger
--   6. Exclusive-VAT cash credit wallet deduction & reserve across 5 RPCs/triggers
--   7. fn_admin_cancel_order & fn_expire_stale_pending_payment_orders bundle rebalance + stock restore
--   8. fn_rider_set_status fixed GP override before status='delivered', fn_laundry_rider_accept_leg advisory lock,
--      and explicit REVOKE ALL ... FROM PUBLIC, anon hygiene.

-- ============================================================================
-- 1. Super Admin Allowlisted App Setting Upsert RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_admin_upsert_app_setting(
  p_key text,
  p_value text,
  p_description text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := now();
BEGIN
  IF NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: Super Admin access required' USING ERRCODE = '42501';
  END IF;

  IF p_key IS NULL OR p_key NOT IN ('operational_zones', 'platform_finance_settings_v1', 'max_rider_jobs') THEN
    RAISE EXCEPTION 'setting key % is not allowed', COALESCE(p_key, '<null>') USING ERRCODE = '22023';
  END IF;

  IF p_value IS NULL OR btrim(p_value) = '' THEN
    RAISE EXCEPTION 'setting value for % cannot be empty', p_key USING ERRCODE = '22023';
  END IF;

  BEGIN
    PERFORM p_value::jsonb;
  EXCEPTION WHEN invalid_text_representation OR data_exception THEN
    RAISE EXCEPTION 'invalid JSON value for setting %', p_key USING ERRCODE = '22023';
  END;

  INSERT INTO public.app_settings (key, value, description, updated_at)
  VALUES (p_key, p_value, p_description, v_now)
  ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    description = COALESCE(EXCLUDED.description, public.app_settings.description),
    updated_at = v_now;

  PERFORM public.fn_log('UPDATE_APP_SETTING', 'app_settings', NULL, 'key=' || p_key);

  RETURN jsonb_build_object(
    'ok', true,
    'key', p_key,
    'updated_at', v_now
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_upsert_app_setting(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_upsert_app_setting(text, text, text) TO authenticated, service_role;

-- ============================================================================
-- 2A. Sync GP Tiers (3% fallback) & platform_fee_rules from Finance JSON
-- ============================================================================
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
  v_cust_fee_enabled boolean := true;
  v_cust_fee_amt integer := 2;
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

  v_t1 := GREATEST(0, COALESCE((v_json->>'gp_tier_1_percent')::numeric, (v_json->>'gp_percent')::numeric, 3));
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

  v_cust_fee_enabled := COALESCE((v_json->>'customer_fee_enabled')::boolean, true);
  v_cust_fee_amt := CASE
    WHEN v_cust_fee_enabled AND COALESCE(v_json->>'customer_fee_type', 'flat') <> 'free'
      THEN ROUND(GREATEST(0, LEAST(500, COALESCE((v_json->>'customer_fee_amount')::numeric, 2))))::integer
    ELSE 0
  END;

  IF EXISTS (
    SELECT 1 FROM public.platform_fee_rules
    WHERE is_active = true AND min_subtotal = 0 AND max_subtotal IS NULL
  ) THEN
    UPDATE public.platform_fee_rules
       SET fee_amount = v_cust_fee_amt
     WHERE is_active = true AND min_subtotal = 0 AND max_subtotal IS NULL;
  ELSE
    UPDATE public.platform_fee_rules SET is_active = false WHERE is_active = true;
    INSERT INTO public.platform_fee_rules (min_subtotal, max_subtotal, fee_amount, is_active)
    VALUES (0, NULL, v_cust_fee_amt, true);
  END IF;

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

REVOKE ALL ON FUNCTION public.fn_sync_gp_tiers_from_finance_json(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_sync_gp_tiers_from_finance_json(text) TO service_role;

-- ============================================================================
-- 3A. Reject Synthetic e.../g... Phone IDs in fn_normalize_thai_phone
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_normalize_thai_phone(p_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_arabic text;
  v_digits text;
  v_rest text;
BEGIN
  IF p_phone IS NULL OR btrim(p_phone) ~ '[A-Za-z]' THEN
    RETURN '';
  END IF;

  v_arabic := translate(p_phone, '๐๑๒๓๔๕๖๗๘๙', '0123456789');
  v_digits := regexp_replace(v_arabic, '[^0-9]', '', 'g');

  IF v_digits = '' THEN
    RETURN '';
  END IF;

  IF left(v_digits, 4) = '0066' AND length(v_digits) >= 12 THEN
    v_digits := substr(v_digits, 3);
  END IF;

  IF left(v_digits, 3) = '660' AND length(v_digits) IN (11, 12) THEN
    RETURN substr(v_digits, 3);
  END IF;

  IF left(v_digits, 2) = '66' THEN
    v_rest := substr(v_digits, 3);
    IF length(v_rest) = 9 AND v_rest ~ '^[689]' THEN
      RETURN '0' || v_rest;
    END IF;
    IF length(v_rest) = 8 AND v_rest ~ '^[23457]' THEN
      RETURN '0' || v_rest;
    END IF;
    IF length(v_digits) IN (10, 11) THEN
      RETURN '0' || v_rest;
    END IF;
  END IF;

  IF length(v_digits) = 9 AND v_digits ~ '^[689]' THEN
    RETURN '0' || v_digits;
  END IF;

  IF length(v_digits) = 8 AND v_digits ~ '^[23457]' THEN
    RETURN '0' || v_digits;
  END IF;

  RETURN v_digits;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_normalize_thai_phone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_normalize_thai_phone(text) TO authenticated, anon, service_role;

-- ============================================================================
-- 2B & 3B. fn_place_food_order_v2 (Enforce reachable Thai phone)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_place_food_order_v2(
  p_merchant_id bigint,
  p_address_id bigint,
  p_items jsonb,
  p_payment_method payment_method,
  p_note text DEFAULT NULL::text,
  p_delivery_mode text DEFAULT 'delivery'::text,
  p_drop_lat numeric DEFAULT NULL::numeric,
  p_drop_lng numeric DEFAULT NULL::numeric,
  p_drop_address text DEFAULT NULL::text,
  p_drop_detail text DEFAULT NULL::text,
  p_contact_phone text DEFAULT NULL::text,
  p_scheduled_for timestamp with time zone DEFAULT NULL::timestamp with time zone
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust BIGINT := public.fn_uid(); v_user_role public.user_role; v_user_phone TEXT;
  v_is_blacklisted BOOLEAN := false; v_unpaid_sessions INTEGER := 0; v_recent_order_burst INTEGER := 0;
  v_norm_user_phone TEXT; v_norm_addr_phone TEXT; v_addr_phone TEXT := NULL; v_eff_phone TEXT := ''; v_ban public.banned_phones%ROWTYPE;
  m public.merchant_profiles%ROWTYPE; a public.addresses%ROWTYPE;
  v_is_pickup BOOLEAN := (lower(COALESCE(p_delivery_mode, 'delivery')) = 'pickup');
  v_is_scheduled BOOLEAN := (p_scheduled_for IS NOT NULL);
  v_merchant_alert_at TIMESTAMPTZ := NULL; v_rider_dispatch_at TIMESTAMPTZ := NULL;
  v_sched_bkk TIMESTAMP; v_sched_dow SMALLINT; v_sched_min INT;
  v_mh_is_open BOOLEAN; v_mh_open_time TIME; v_mh_close_time TIME;
  v_eval_open BOOLEAN := false; v_eval_alert BOOLEAN := false; v_open_min INT; v_close_min INT;
  v_drop_lat NUMERIC; v_drop_lng NUMERIC; v_drop_addr TEXT; v_drop_detail TEXT; v_contact_phone TEXT;
  v_dist NUMERIC := 0; v_fee INTEGER := 0; v_sub NUMERIC;
  v_promo record; v_promo_id BIGINT := NULL; v_promo_discount NUMERIC := 0; v_promo_title TEXT := NULL; v_promo_gift TEXT := NULL;
  v_net_sub NUMERIC; v_final_note TEXT; v_pre_vat NUMERIC; v_vat_amt NUMERIC := 0; v_food_total NUMERIC;
  v_pf INTEGER; v_merch_pf NUMERIC := 2.00; v_fin_cfg JSONB := '{}'::jsonb;
  v_gp NUMERIC; v_gp_amt NUMERIC; v_merch_payout NUMERIC; v_ver INTEGER; v_total NUMERIC;
  v_status public.order_status; v_order_id BIGINT; v_oi_id BIGINT;
  it JSONB; v_price NUMERIC; v_name VARCHAR; v_qty INTEGER; v_extra NUMERIC;
  v_stock_payload JSONB; v_stock_res JSONB;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501'; END IF;
  SELECT u.role, u.phone INTO v_user_role, v_user_phone FROM public.users u WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND OR v_user_role <> 'customer'::public.user_role THEN RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่สั่งซื้อได้' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การสั่งซื้อ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('order_burst:' || v_cust::text));
  IF p_payment_method <> 'cash'::public.payment_method THEN
    SELECT COUNT(DISTINCT COALESCE(o.bundle_group_id, o.id::text))::int INTO v_unpaid_sessions FROM public.orders o
    WHERE o.customer_id = v_cust AND o.status = 'pending_payment'::public.order_status AND o.placed_at >= now() - interval '30 minutes';
    IF v_unpaid_sessions >= 3 THEN
      RAISE EXCEPTION 'คุณมีคำสั่งซื้อรอชำระเงินค้างอยู่ % รายการ กรุณาชำระเงินหรือยกเลิกรายการเดิมก่อนสั่งซื้อเพิ่ม', v_unpaid_sessions USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT COUNT(DISTINCT COALESCE(o.bundle_group_id, o.id::text))::int INTO v_recent_order_burst FROM public.orders o
  WHERE o.customer_id = v_cust AND o.placed_at >= now() - interval '2 minutes';
  IF v_recent_order_burst >= 5 THEN RAISE EXCEPTION 'ทำรายการสั่งซื้อถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง' USING ERRCODE = '42501'; END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023'; END IF;
  IF p_payment_method = 'card'::public.payment_method THEN RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์'; END IF;
  IF v_is_pickup AND p_payment_method = 'cash'::public.payment_method THEN RAISE EXCEPTION 'ออเดอร์รับเองที่ร้านต้องชำระผ่านพร้อมเพย์ QR ล่วงหน้าเท่านั้น'; END IF;

  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน'; END IF;

  IF v_is_scheduled THEN
    IF p_scheduled_for < now() + INTERVAL '55 minutes' THEN RAISE EXCEPTION 'กรุณาเลือกเวลาสั่งล่วงหน้าอย่างน้อย 60 นาทีจากเวลาปัจจุบัน' USING ERRCODE = '22023'; END IF;
    IF p_scheduled_for > now() + INTERVAL '72 hours' THEN RAISE EXCEPTION 'สามารถสั่งล่วงหน้าได้สูงสุดไม่เกิน 72 ชั่วโมง' USING ERRCODE = '22023'; END IF;
    v_rider_dispatch_at := CASE WHEN v_is_pickup THEN NULL ELSE p_scheduled_for - INTERVAL '40 minutes' END;
    v_merchant_alert_at := p_scheduled_for - INTERVAL '55 minutes';
    v_sched_bkk := timezone('Asia/Bangkok', p_scheduled_for);
    v_sched_dow := EXTRACT(DOW FROM v_sched_bkk)::smallint;
    v_sched_min := EXTRACT(HOUR FROM v_sched_bkk)::int * 60 + EXTRACT(MINUTE FROM v_sched_bkk)::int;
    SELECT mh.is_open, mh.open_time, mh.close_time INTO v_mh_is_open, v_mh_open_time, v_mh_close_time FROM public.merchant_hours mh WHERE mh.merchant_id = p_merchant_id AND mh.weekday = v_sched_dow LIMIT 1;
    IF FOUND THEN
      IF NOT COALESCE(v_mh_is_open, true) THEN
        SELECT is_within_hours INTO v_eval_alert FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, v_merchant_alert_at) LIMIT 1;
        SELECT is_within_hours INTO v_eval_open FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, p_scheduled_for - INTERVAL '1 minute') LIMIT 1;
        IF NOT COALESCE(v_eval_alert, false) OR NOT COALESCE(v_eval_open, false) THEN
          RAISE EXCEPTION 'ร้านค้าปิดทำการในวันและเวลาที่เลือก กรุณาเลือกวันหรือเวลานัดรับอื่น' USING ERRCODE = '22023';
        END IF;
      ELSE
        v_open_min := EXTRACT(HOUR FROM v_mh_open_time)::int * 60 + EXTRACT(MINUTE FROM v_mh_open_time)::int;
        v_close_min := EXTRACT(HOUR FROM v_mh_close_time)::int * 60 + EXTRACT(MINUTE FROM v_mh_close_time)::int;
        IF v_open_min = v_close_min THEN NULL;
        ELSIF v_close_min > v_open_min THEN
          IF v_sched_min < (v_open_min + 55) THEN RAISE EXCEPTION 'เวลานัดรับต้องห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023'; END IF;
          IF v_sched_min > v_close_min THEN RAISE EXCEPTION 'เวลานัดรับเกินเวลาปิดทำการของร้าน กรุณาเลือกเวลานัดรับภายในเวลาเปิดร้าน' USING ERRCODE = '22023'; END IF;
        ELSE
          SELECT is_within_hours INTO v_eval_alert FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, v_merchant_alert_at) LIMIT 1;
          SELECT is_within_hours INTO v_eval_open FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, p_scheduled_for - INTERVAL '1 minute') LIMIT 1;
          IF NOT COALESCE(v_eval_alert, false) OR NOT COALESCE(v_eval_open, false) THEN
            RAISE EXCEPTION 'เวลานัดรับต้องอยู่ในช่วงเวลาเปิดร้านและห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023';
          END IF;
        END IF;
      END IF;
    ELSE
      IF v_sched_min < (8 * 60 + 55) THEN RAISE EXCEPTION 'เวลานัดรับต้องห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023'; END IF;
      IF v_sched_min > (21 * 60) THEN RAISE EXCEPTION 'เวลานัดรับเกินเวลาปิดทำการของร้าน กรุณาเลือกเวลานัดรับภายในเวลาเปิดร้าน' USING ERRCODE = '22023'; END IF;
    END IF;
  END IF;

  IF NOT public.fn_effective_merchant_is_open(m.user_id, m.is_open, m.manual_override_state, m.manual_override_window_key) AND NOT v_is_scheduled THEN
    RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ ไม่สามารถสั่งซื้อได้';
  END IF;

  IF v_is_pickup THEN
    v_drop_lat := m.lat; v_drop_lng := m.lng; v_drop_addr := 'รับอาหารเองที่ร้าน: ' || COALESCE(m.shop_name, ''); v_drop_detail := NULL;
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  ELSIF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
    SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
    IF FOUND THEN
      v_drop_lat := a.lat; v_drop_lng := a.lng; v_drop_addr := a.address_text; v_drop_detail := a.detail;
      v_addr_phone := a.contact_phone;
      v_contact_phone := COALESCE(NULLIF(btrim(a.contact_phone), ''), NULLIF(btrim(p_contact_phone), ''), v_user_phone);
    END IF;
  END IF;
  IF v_drop_lat IS NULL OR v_drop_lng IS NULL THEN
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL OR p_drop_lat = 'NaN'::numeric OR p_drop_lng = 'NaN'::numeric THEN
      RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023';
    END IF;
    v_drop_lat := p_drop_lat; v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;
  IF v_drop_lat = 'NaN'::numeric OR v_drop_lng = 'NaN'::numeric OR v_drop_lat < -90 OR v_drop_lat > 90 OR v_drop_lng < -180 OR v_drop_lng > 180 THEN
    RAISE EXCEPTION 'พิกัดจุดจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  v_eff_phone := COALESCE(
    NULLIF(public.fn_normalize_thai_phone(p_contact_phone), ''),
    NULLIF(public.fn_normalize_thai_phone(v_addr_phone), ''),
    NULLIF(public.fn_normalize_thai_phone(v_user_phone), ''),
    ''
  );
  IF NOT public.fn_is_valid_thai_phone(v_eff_phone) THEN
    RAISE EXCEPTION 'กรุณาระบุเบอร์โทรศัพท์ติดต่อ 9–10 หลักที่ติดต่อได้จริงก่อนสั่งซื้อ' USING ERRCODE = '22023';
  END IF;
  v_contact_phone := v_eff_phone;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := v_eff_phone;
  SELECT * INTO v_ban FROM public.banned_phones bp WHERE bp.is_banned = true AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone) OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)) LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));
  v_ver := COALESCE((SELECT value::INTEGER FROM public.app_settings WHERE key = 'pricing_version'), 1);
  IF NOT v_is_pickup THEN
    v_dist := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist > 25 THEN RAISE EXCEPTION 'อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม. — ระยะจริง % กม.) กรุณาปักหมุดภายในระยะ 25 กม. หรือเปลี่ยนเป็นรับเองที่ร้าน', v_dist USING ERRCODE = '22023'; END IF;
    v_fee := public.fn_delivery_fee(v_dist, v_ver);
  END IF;

  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', (elem->>'item_id')::bigint, 'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1))))), '[]'::jsonb)
    INTO v_stock_payload FROM jsonb_array_elements(p_items) AS elem
  WHERE (elem->>'item_id') ~ '^[0-9]+$' AND EXISTS (SELECT 1 FROM public.menu_items mi WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = p_merchant_id);
  v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
  IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN RAISE EXCEPTION '%', COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ') USING ERRCODE = '22023'; END IF;

  SELECT * INTO v_promo FROM public.fn_calc_merchant_promo_discount(p_merchant_id, p_items, v_sub) LIMIT 1;
  IF FOUND THEN
    v_promo_id := v_promo.promotion_id; v_promo_discount := LEAST(v_sub, GREATEST(0, ROUND(COALESCE(v_promo.discount_amount, 0), 2)));
    v_promo_title := v_promo.promo_title; v_promo_gift := v_promo.free_item_name;
  END IF;
  v_net_sub := ROUND(GREATEST(0, v_sub - v_promo_discount), 2);
  v_pf := public.fn_platform_fee(v_net_sub);

  BEGIN SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb) INTO v_fin_cfg FROM public.app_settings WHERE key = 'platform_finance_settings_v1'; EXCEPTION WHEN OTHERS THEN v_fin_cfg := '{}'::jsonb; END;
  IF COALESCE((v_fin_cfg->>'merchant_fee_enabled')::boolean, true) = false THEN v_merch_pf := 0; ELSE v_merch_pf := GREATEST(0, COALESCE((v_fin_cfg->>'merchant_flat_fee')::numeric, 2.00)); END IF;

  IF COALESCE(m.vat_enabled, false) = true AND COALESCE(m.vat_rate, 0) > 0 THEN
    IF COALESCE(m.vat_mode, 'exclusive') = 'inclusive' THEN
      v_pre_vat := ROUND(v_net_sub / (1 + (m.vat_rate / 100.0)), 2); v_vat_amt := ROUND(v_net_sub - v_pre_vat, 2); v_food_total := v_net_sub;
    ELSE
      v_pre_vat := v_net_sub; v_vat_amt := ROUND(v_net_sub * (m.vat_rate / 100.0), 2); v_food_total := ROUND(v_net_sub + v_vat_amt, 2);
    END IF;
  ELSE v_pre_vat := v_net_sub; v_vat_amt := 0; v_food_total := v_net_sub; END IF;

  v_total := ROUND(v_food_total + v_fee + v_pf, 2);
  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน'; END IF;
    IF EXISTS (SELECT 1 FROM public.banned_phones bp WHERE bp.cash_restricted = true AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone) OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้';
    END IF;
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
  v_merch_payout := GREATEST(0, ROUND(v_food_total - v_gp_amt - v_merch_pf, 2));
  v_status := CASE WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status ELSE 'pending_payment'::public.order_status END;
  v_final_note := NULLIF(trim(COALESCE(p_note, '')), '');
  IF v_promo_gift IS NOT NULL THEN
    v_final_note := CASE WHEN v_final_note IS NULL THEN '[🎁 โปรแถมฟรี: ' || v_promo_gift || ']' ELSE v_final_note || E'\n[🎁 โปรแถมฟรี: ' || v_promo_gift || ']' END;
  END IF;

  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, delivery_mode, status,
    pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee, merchant_platform_fee, total_amount,
    gp_percent, gp_amount, merchant_payout, rider_payout, payment_method, payment_status, note,
    vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount, merchant_tax_id, merchant_tax_name, merchant_tax_branch,
    is_scheduled, scheduled_for, merchant_alert_at, rider_dispatch_at,
    merchant_promotion_id, merchant_discount_amount, merchant_promotion_title, merchant_free_item_name
  ) VALUES (
    v_cust, p_merchant_id, 'food', CASE WHEN v_is_pickup THEN 'pickup' ELSE 'delivery' END, v_status,
    m.lat, m.lng, m.address_text, v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
    v_dist, v_ver, v_fee, v_net_sub, v_pf, v_merch_pf, v_total,
    v_gp, v_gp_amt, v_merch_payout, v_fee, p_payment_method, 'unpaid'::public.payment_status, v_final_note,
    COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
    v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code,
    v_is_scheduled, p_scheduled_for, v_merchant_alert_at, v_rider_dispatch_at,
    v_promo_id, v_promo_discount, v_promo_title, v_promo_gift
  ) RETURNING id INTO v_order_id;

  IF v_promo_id IS NOT NULL THEN
    PERFORM set_config('dumri.allow_promo_counter_update', '1', true);
    UPDATE public.merchant_promotions SET order_used_count = order_used_count + 1 WHERE id = v_promo_id;
  END IF;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price FROM public.menu_items mi WHERE mi.id = (it->>'item_id')::BIGINT AND mi.merchant_id = p_merchant_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า'; END IF;
    v_qty := GREATEST(1, LEAST(99, COALESCE((it->>'quantity')::INTEGER, 1)));
    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra FROM public.options o JOIN public.option_groups og ON og.id = o.group_id
    WHERE og.item_id = (it->>'item_id')::BIGINT AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
    INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
    VALUES (v_order_id, (it->>'item_id')::BIGINT, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', '')) RETURNING id INTO v_oi_id;
    INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price FROM public.options o JOIN public.option_groups og ON og.id = o.group_id
    WHERE og.item_id = (it->>'item_id')::BIGINT AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
  END LOOP;

  IF v_status = 'placed'::public.order_status THEN
    IF v_is_scheduled THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data) VALUES (
        p_merchant_id, 'order'::public.notif_type, '📅 มีออเดอร์สั่งล่วงหน้าใหม่',
        'นัดรับ ' || to_char(p_scheduled_for AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI') || ' น. (ระบบจะแจ้งเตือนให้เริ่มทำเวลา ' || to_char(v_merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.) • ฿' || round(v_food_total)::TEXT,
        v_order_id, jsonb_build_object('event', 'merchant_new_order_scheduled_booked', 'order_id', v_order_id, 'is_scheduled', true, 'scheduled_for', p_scheduled_for, 'merchant_alert_at', v_merchant_alert_at, 'total_amount', v_total, 'subtotal', v_net_sub, 'target_app_variant', 'merchant'));
    ELSE
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data) VALUES (
        p_merchant_id, 'order'::public.notif_type,
        CASE WHEN v_is_pickup THEN 'มีออเดอร์รับเองที่ร้านใหม่' ELSE 'มีออเดอร์ใหม่เข้ามา (เงินสด)' END,
        'ยอดสั่งซื้อ ' || round(v_food_total)::TEXT || ' บาท', v_order_id,
        jsonb_build_object('event', 'merchant_new_order_cash', 'order_id', v_order_id, 'total_amount', v_total, 'subtotal', v_net_sub, 'channel_id', 'dumri-orders-alert-v2', 'target_app_variant', 'merchant'));
    END IF;
  END IF;
  RETURN v_order_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_place_food_order_v2(bigint, bigint, jsonb, public.payment_method, text, text, numeric, numeric, text, text, text, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_place_food_order_v2(bigint, bigint, jsonb, public.payment_method, text, text, numeric, numeric, text, text, text, timestamp with time zone) TO authenticated, service_role;

-- ============================================================================
-- 2C & 3C. fn_place_multi_shop_food_order (Dynamic lead fee + valid Thai phone)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_place_multi_shop_food_order(
  p_shops jsonb,
  p_address_id bigint,
  p_payment_method payment_method,
  p_note text DEFAULT NULL::text,
  p_drop_lat numeric DEFAULT NULL::numeric,
  p_drop_lng numeric DEFAULT NULL::numeric,
  p_drop_address text DEFAULT NULL::text,
  p_drop_detail text DEFAULT NULL::text,
  p_contact_phone text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust bigint := public.fn_uid(); v_user_role public.user_role; v_user_phone text;
  v_is_blacklisted boolean := false; v_unpaid_sessions integer := 0; v_recent_order_burst integer := 0;
  v_norm_user_phone text; v_norm_addr_phone text; v_addr_phone text := NULL; v_eff_phone text := ''; v_ban public.banned_phones%ROWTYPE; a public.addresses%ROWTYPE;
  v_drop_lat numeric; v_drop_lng numeric; v_drop_addr text; v_drop_detail text; v_contact_phone text;
  v_shop_cnt integer; v_bundle_group_id text; v_ver integer; v_fin_cfg jsonb := '{}'::jsonb; v_merch_pf_cfg numeric := 2.00; v_lead_pf integer := 2;
  v_status public.order_status; v_visited bigint[] := '{}'::bigint[]; v_ordered_mids bigint[] := '{}'::bigint[];
  v_cur_lat numeric := NULL; v_cur_lng numeric := NULL; v_best_mid bigint; v_cand record;
  v_first_lat numeric; v_first_lng numeric; v_last_lat numeric; v_last_lng numeric; v_base_dist numeric; v_base_fee integer;
  v_idx integer; v_mid bigint; v_shop_elem jsonb; v_items jsonb; v_shop_note text; m public.merchant_profiles%ROWTYPE;
  v_dist_to_cust numeric; v_hop_dist numeric; v_hop_fee integer; v_pf integer; v_sub numeric;
  v_promo record; v_promo_id bigint; v_promo_discount numeric; v_promo_title text; v_promo_gift text;
  v_net_sub numeric; v_pre_vat numeric; v_vat_amt numeric; v_food_total numeric;
  v_gp numeric; v_gp_amt numeric; v_merch_payout numeric; v_sub_total_amt numeric; v_final_note text;
  v_stock_payload jsonb; v_stock_res jsonb;
  v_grand_total numeric := 0; v_total_delivery_fee integer := 0; v_total_food_amount numeric := 0;
  v_order_id bigint; v_primary_order_id bigint := NULL; v_order_ids bigint[] := '{}'::bigint[]; v_stops_out jsonb := '[]'::jsonb;
  v_oi_id bigint; it jsonb; v_name varchar; v_price numeric; v_qty integer; v_extra numeric;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501'; END IF;
  SELECT u.role, u.phone INTO v_user_role, v_user_phone FROM public.users u WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND OR v_user_role <> 'customer'::public.user_role THEN RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่สั่งซื้อได้' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การสั่งซื้อ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('order_burst:' || v_cust::text));
  IF p_payment_method <> 'cash'::public.payment_method THEN
    SELECT COUNT(DISTINCT COALESCE(o.bundle_group_id, o.id::text))::int INTO v_unpaid_sessions FROM public.orders o
    WHERE o.customer_id = v_cust AND o.status = 'pending_payment'::public.order_status AND o.placed_at >= now() - interval '30 minutes';
    IF v_unpaid_sessions >= 3 THEN
      RAISE EXCEPTION 'คุณมีคำสั่งซื้อรอชำระเงินค้างอยู่ % รายการ กรุณาชำระเงินหรือยกเลิกรายการเดิมก่อนสั่งซื้อเพิ่ม', v_unpaid_sessions USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT COUNT(DISTINCT COALESCE(o.bundle_group_id, o.id::text))::int INTO v_recent_order_burst FROM public.orders o
  WHERE o.customer_id = v_cust AND o.placed_at >= now() - interval '2 minutes';
  IF v_recent_order_burst >= 5 THEN RAISE EXCEPTION 'ทำรายการสั่งซื้อถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง' USING ERRCODE = '42501'; END IF;

  IF p_shops IS NULL OR jsonb_typeof(p_shops) <> 'array' THEN RAISE EXCEPTION 'รูปแบบรายการร้านค้าไม่ถูกต้อง' USING ERRCODE = '22023'; END IF;
  v_shop_cnt := jsonb_array_length(p_shops);
  IF v_shop_cnt < 1 OR v_shop_cnt > 5 THEN RAISE EXCEPTION 'สามารถเลือกซื้ออาหาร/สินค้าได้ตั้งแต่ 1 ถึงสูงสุด 5 ร้านค้าต่อครั้งเท่านั้น' USING ERRCODE = '22023'; END IF;
  IF p_payment_method = 'card'::public.payment_method THEN RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกพร้อมเพย์ QR หรือเงินสด'; END IF;

  IF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
    SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
    IF FOUND THEN
      v_drop_lat := a.lat; v_drop_lng := a.lng; v_drop_addr := a.address_text; v_drop_detail := a.detail;
      v_addr_phone := a.contact_phone;
      v_contact_phone := COALESCE(NULLIF(btrim(a.contact_phone), ''), NULLIF(btrim(p_contact_phone), ''), v_user_phone);
    END IF;
  END IF;
  IF v_drop_lat IS NULL OR v_drop_lng IS NULL THEN
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL OR p_drop_lat = 'NaN'::numeric OR p_drop_lng = 'NaN'::numeric THEN RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023'; END IF;
    v_drop_lat := p_drop_lat; v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;
  IF v_drop_lat = 'NaN'::numeric OR v_drop_lng = 'NaN'::numeric OR v_drop_lat < -90 OR v_drop_lat > 90 OR v_drop_lng < -180 OR v_drop_lng > 180 THEN RAISE EXCEPTION 'พิกัดจุดจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023'; END IF;

  v_eff_phone := COALESCE(
    NULLIF(public.fn_normalize_thai_phone(p_contact_phone), ''),
    NULLIF(public.fn_normalize_thai_phone(v_addr_phone), ''),
    NULLIF(public.fn_normalize_thai_phone(v_user_phone), ''),
    ''
  );
  IF NOT public.fn_is_valid_thai_phone(v_eff_phone) THEN
    RAISE EXCEPTION 'กรุณาระบุเบอร์โทรศัพท์ติดต่อ 9–10 หลักที่ติดต่อได้จริงก่อนสั่งซื้อ' USING ERRCODE = '22023';
  END IF;
  v_contact_phone := v_eff_phone;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := v_eff_phone;
  SELECT * INTO v_ban FROM public.banned_phones bp WHERE bp.is_banned = true AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone) OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)) LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501'; END IF;

  IF (SELECT COUNT(DISTINCT (elem->>'merchant_id')::bigint) FROM jsonb_array_elements(p_shops) elem WHERE (elem->>'merchant_id') ~ '^[0-9]+$') <> v_shop_cnt THEN
    RAISE EXCEPTION 'พบร้านค้าซ้ำกันหรือรหัสร้านค้าไม่ถูกต้องในชุดคำสั่งซื้อ' USING ERRCODE = '22023';
  END IF;

  FOR v_cand IN SELECT (elem->>'merchant_id')::bigint AS mid, elem->'items' AS items, ord::int AS orig_idx FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord) LOOP
    IF v_cand.mid = v_cust THEN RAISE EXCEPTION 'ไม่สามารถสั่งซื้อสินค้าจากร้านค้าของตนเองได้' USING ERRCODE = '42501'; END IF;
    IF v_cand.items IS NULL OR jsonb_typeof(v_cand.items) <> 'array' OR jsonb_array_length(v_cand.items) = 0 THEN RAISE EXCEPTION 'มีร้านค้าที่ยังไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023'; END IF;
    SELECT * INTO m FROM public.merchant_profiles WHERE user_id = v_cand.mid;
    IF NOT FOUND OR NOT m.is_verified THEN RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน (ID %)', v_cand.mid USING ERRCODE = '22023'; END IF;
    IF NOT public.fn_effective_merchant_is_open(m.user_id, m.is_open, m.manual_override_state, m.manual_override_window_key) THEN RAISE EXCEPTION 'ร้าน "%" ปิดทำการชั่วคราวแล้ว กรุณานำออกจากตะกร้าพ่วงหรือเลือกร้านที่เปิดอยู่', COALESCE(m.shop_name, '#' || m.user_id::text) USING ERRCODE = '22023'; END IF;
    IF m.lat IS NULL OR m.lng IS NULL THEN RAISE EXCEPTION 'ร้าน "%" ยังไม่ได้ปักหมุดพิกัดร้านค้า ไม่สามารถคำนวณระยะทางพ่วงได้', COALESCE(m.shop_name, '#' || m.user_id::text) USING ERRCODE = '22023'; END IF;
    v_dist_to_cust := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist_to_cust > 25.0 THEN RAISE EXCEPTION 'ร้าน "%" อยู่นอกพื้นที่จัดส่ง 25 กม. (ห่าง % กม.)', COALESCE(m.shop_name, '#' || m.user_id::text), v_dist_to_cust USING ERRCODE = '22023'; END IF;
  END LOOP;

  SELECT mp.user_id, mp.lat, mp.lng INTO v_best_mid, v_cur_lat, v_cur_lng
  FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
  JOIN public.merchant_profiles mp ON mp.user_id = (elem->>'merchant_id')::bigint
  ORDER BY public.fn_distance_km(mp.lat, mp.lng, v_drop_lat, v_drop_lng) DESC, ord ASC LIMIT 1;
  v_ordered_mids := array_append(v_ordered_mids, v_best_mid); v_visited := array_append(v_visited, v_best_mid);
  v_first_lat := v_cur_lat; v_first_lng := v_cur_lng; v_last_lat := v_cur_lat; v_last_lng := v_cur_lng;

  WHILE cardinality(v_ordered_mids) < v_shop_cnt LOOP
    FOR v_cand IN
      SELECT mp.user_id AS mid, mp.lat, mp.lng FROM jsonb_array_elements(p_shops) WITH ORDINALITY AS x(elem, ord)
      JOIN public.merchant_profiles mp ON mp.user_id = (elem->>'merchant_id')::bigint
      WHERE NOT (mp.user_id = ANY(v_visited))
      ORDER BY public.fn_distance_km(v_cur_lat, v_cur_lng, mp.lat, mp.lng) ASC, public.fn_distance_km(mp.lat, mp.lng, v_drop_lat, v_drop_lng) DESC, ord ASC LIMIT 1
    LOOP
      v_best_mid := v_cand.mid; v_cur_lat := v_cand.lat; v_cur_lng := v_cand.lng; v_last_lat := v_cand.lat; v_last_lng := v_cand.lng;
    END LOOP;
    v_ordered_mids := array_append(v_ordered_mids, v_best_mid); v_visited := array_append(v_visited, v_best_mid);
  END LOOP;

  v_ver := COALESCE((SELECT value::integer FROM public.app_settings WHERE key = 'pricing_version'), 1);
  BEGIN SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb) INTO v_fin_cfg FROM public.app_settings WHERE key = 'platform_finance_settings_v1'; EXCEPTION WHEN OTHERS THEN v_fin_cfg := '{}'::jsonb; END;
  IF COALESCE((v_fin_cfg->>'merchant_fee_enabled')::boolean, true) = false THEN v_merch_pf_cfg := 0; ELSE v_merch_pf_cfg := GREATEST(0, COALESCE((v_fin_cfg->>'merchant_flat_fee')::numeric, 2.00)); END IF;
  v_lead_pf := CASE
    WHEN COALESCE((v_fin_cfg->>'customer_fee_enabled')::boolean, true)
      AND COALESCE(v_fin_cfg->>'customer_fee_type', 'flat') <> 'free'
      THEN ROUND(GREATEST(0, COALESCE((v_fin_cfg->>'customer_fee_amount')::numeric, 2)))::integer
    ELSE 0
  END;

  v_base_dist := GREATEST(public.fn_distance_km(v_first_lat, v_first_lng, v_drop_lat, v_drop_lng), public.fn_distance_km(v_last_lat, v_last_lng, v_drop_lat, v_drop_lng));
  v_base_fee := public.fn_delivery_fee(v_base_dist, v_ver);
  v_bundle_group_id := CASE WHEN v_shop_cnt >= 2 THEN 'DB' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' || lpad(nextval('public.seq_bundle_group_no')::text, 6, '0') ELSE NULL END;
  v_status := CASE WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status ELSE 'pending_payment'::public.order_status END;
  v_cur_lat := NULL; v_cur_lng := NULL;

  FOR v_idx IN 1..v_shop_cnt LOOP
    v_mid := v_ordered_mids[v_idx];
    SELECT elem INTO v_shop_elem FROM jsonb_array_elements(p_shops) elem WHERE (elem->>'merchant_id')::bigint = v_mid LIMIT 1;
    v_items := v_shop_elem->'items'; v_shop_note := NULLIF(btrim(COALESCE(v_shop_elem->>'note', p_note, '')), '');
    SELECT * INTO m FROM public.merchant_profiles WHERE user_id = v_mid;
    IF v_idx = 1 THEN v_hop_dist := 0; v_hop_fee := v_base_fee; v_pf := v_lead_pf;
    ELSE
      v_hop_dist := public.fn_distance_km(v_cur_lat, v_cur_lng, m.lat, m.lng);
      IF v_hop_dist > 5.0 THEN RAISE EXCEPTION 'ร้าน "%" อยู่ห่างจากร้านก่อนหน้าเกินรัศมีสั่งพ่วง 5 กม. (ระยะจริง % กม.) กรุณาเลือกร้านในรัศมีไม่เกิน 5 กม.', COALESCE(m.shop_name, '#' || m.user_id::text), v_hop_dist USING ERRCODE = '22023'; END IF;
      v_hop_fee := public.fn_calc_bundle_hop_fee(v_hop_dist); v_pf := 0;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext(v_mid::text));
    v_sub := public.fn_calc_subtotal(v_mid, v_items);
    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', (elem->>'item_id')::bigint, 'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1))))), '[]'::jsonb)
      INTO v_stock_payload FROM jsonb_array_elements(v_items) AS elem
    WHERE (elem->>'item_id') ~ '^[0-9]+$' AND EXISTS (SELECT 1 FROM public.menu_items mi WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = v_mid);
    v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
    IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN RAISE EXCEPTION 'ร้าน "%": %', COALESCE(m.shop_name, '#' || v_mid::text), COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ') USING ERRCODE = '22023'; END IF;

    v_promo_id := NULL; v_promo_discount := 0; v_promo_title := NULL; v_promo_gift := NULL;
    SELECT * INTO v_promo FROM public.fn_calc_merchant_promo_discount(v_mid, v_items, v_sub) LIMIT 1;
    IF FOUND THEN
      v_promo_id := v_promo.promotion_id; v_promo_discount := LEAST(v_sub, GREATEST(0, ROUND(COALESCE(v_promo.discount_amount, 0), 2)));
      v_promo_title := v_promo.promo_title; v_promo_gift := v_promo.free_item_name;
    END IF;
    v_net_sub := ROUND(GREATEST(0, v_sub - v_promo_discount), 2);
    IF COALESCE(m.vat_enabled, false) = true AND COALESCE(m.vat_rate, 0) > 0 THEN
      IF COALESCE(m.vat_mode, 'exclusive') = 'inclusive' THEN
        v_pre_vat := ROUND(v_net_sub / (1 + (m.vat_rate / 100.0)), 2); v_vat_amt := ROUND(v_net_sub - v_pre_vat, 2); v_food_total := v_net_sub;
      ELSE
        v_pre_vat := v_net_sub; v_vat_amt := ROUND(v_net_sub * (m.vat_rate / 100.0), 2); v_food_total := ROUND(v_net_sub + v_vat_amt, 2);
      END IF;
    ELSE v_pre_vat := v_net_sub; v_vat_amt := 0; v_food_total := v_net_sub; END IF;

    IF v_idx = 1 AND v_shop_cnt = 1 THEN v_pf := public.fn_platform_fee(v_net_sub); END IF;
    v_sub_total_amt := ROUND(v_food_total + v_hop_fee + v_pf, 2);
    v_grand_total := ROUND(v_grand_total + v_sub_total_amt, 2);
    v_total_delivery_fee := v_total_delivery_fee + v_hop_fee;
    v_total_food_amount := ROUND(v_total_food_amount + v_food_total, 2);
    v_gp := public.fn_get_merchant_monthly_gp_rate(v_mid, now());
    v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
    v_merch_payout := GREATEST(0, ROUND(v_food_total - v_gp_amt - v_merch_pf_cfg, 2));
    v_final_note := v_shop_note;
    IF v_promo_gift IS NOT NULL THEN
      v_final_note := CASE WHEN v_final_note IS NULL THEN '[🎁 โปรแถมฟรี: ' || v_promo_gift || ']' ELSE v_final_note || E'\n[🎁 โปรแถมฟรี: ' || v_promo_gift || ']' END;
    END IF;

    INSERT INTO public.orders (
      customer_id, merchant_id, service_type, delivery_mode, status,
      pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
      distance_km, pricing_version, delivery_fee, subtotal, platform_fee, merchant_platform_fee, total_amount,
      gp_percent, gp_amount, merchant_payout, rider_payout, payment_method, payment_status, note,
      vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount, merchant_tax_id, merchant_tax_name, merchant_tax_branch,
      merchant_promotion_id, merchant_discount_amount, merchant_promotion_title, merchant_free_item_name,
      bundle_group_id, bundle_sequence, bundle_shop_count, bundle_hop_distance_km, bundle_hop_fee
    ) VALUES (
      v_cust, v_mid, 'food', 'delivery', v_status,
      m.lat, m.lng, m.address_text, v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
      CASE WHEN v_idx = 1 THEN v_base_dist ELSE v_hop_dist END, v_ver, v_hop_fee, v_net_sub, v_pf, v_merch_pf_cfg, v_sub_total_amt,
      v_gp, v_gp_amt, v_merch_payout, v_hop_fee, p_payment_method, 'unpaid'::public.payment_status, v_final_note,
      COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
      v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code,
      v_promo_id, v_promo_discount, v_promo_title, v_promo_gift,
      v_bundle_group_id, CASE WHEN v_shop_cnt >= 2 THEN v_idx ELSE NULL END, v_shop_cnt,
      CASE WHEN v_idx = 1 THEN 0 ELSE v_hop_dist END, CASE WHEN v_idx = 1 THEN 0 ELSE v_hop_fee END
    ) RETURNING id INTO v_order_id;
    IF v_idx = 1 THEN v_primary_order_id := v_order_id; END IF;
    v_order_ids := array_append(v_order_ids, v_order_id);
    IF v_promo_id IS NOT NULL THEN PERFORM set_config('dumri.allow_promo_counter_update', '1', true); UPDATE public.merchant_promotions SET order_used_count = order_used_count + 1 WHERE id = v_promo_id; END IF;

    FOR it IN SELECT value FROM jsonb_array_elements(v_items) AS x(value) LOOP
      SELECT mi.name, GREATEST(0, mi.price) INTO v_name, v_price FROM public.menu_items mi WHERE mi.id = (it->>'item_id')::bigint AND mi.merchant_id = v_mid;
      IF NOT FOUND THEN RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายในร้าน "%"', COALESCE(m.shop_name, '#' || v_mid::text); END IF;
      v_qty := GREATEST(1, LEAST(99, COALESCE((it->>'quantity')::integer, 1)));
      SELECT COALESCE(SUM(GREATEST(0, o.extra_price)), 0) INTO v_extra FROM public.options o JOIN public.option_groups og ON og.id = o.group_id
      WHERE og.item_id = (it->>'item_id')::bigint AND o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
      INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
      VALUES (v_order_id, (it->>'item_id')::bigint, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', '')) RETURNING id INTO v_oi_id;
      INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
      SELECT v_oi_id, o.name, GREATEST(0, o.extra_price) FROM public.options o JOIN public.option_groups og ON og.id = o.group_id
      WHERE og.item_id = (it->>'item_id')::bigint AND o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
    END LOOP;

    IF v_status = 'placed'::public.order_status THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data) VALUES (
        v_mid, 'order'::public.notif_type,
        CASE WHEN v_shop_cnt >= 2 THEN '🛍️ มีออเดอร์สั่งพ่วงใหม่ (เงินสด)' ELSE 'มีออเดอร์ใหม่เข้ามา (เงินสด)' END,
        'ยอดอาหารร้านคุณ ฿' || round(v_food_total)::text || CASE WHEN v_shop_cnt >= 2 THEN ' (จุดแวะที่ ' || v_idx::text || '/' || v_shop_cnt::text || ')' ELSE '' END,
        v_order_id, jsonb_build_object('event', 'merchant_new_order_cash', 'order_id', v_order_id, 'bundle_group_id', v_bundle_group_id, 'bundle_sequence', v_idx, 'bundle_shop_count', v_shop_cnt, 'total_amount', v_sub_total_amt, 'subtotal', v_net_sub, 'channel_id', 'dumri-orders-alert-v2', 'target_app_variant', 'merchant'));
    END IF;
    v_stops_out := v_stops_out || jsonb_build_array(jsonb_build_object('order_id', v_order_id, 'merchant_id', v_mid, 'shop_name', COALESCE(m.shop_name, 'ร้านค้า'), 'sequence', v_idx, 'hop_distance_km', CASE WHEN v_idx = 1 THEN v_base_dist ELSE v_hop_dist END, 'delivery_fee', v_hop_fee, 'food_total', v_food_total, 'platform_fee', v_pf, 'sub_total_amount', v_sub_total_amt));
    v_cur_lat := m.lat; v_cur_lng := m.lng;
  END LOOP;

  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_grand_total > 500 THEN RAISE EXCEPTION 'ยอดสั่งซื้อรวมทุกร้าน (฿%) เกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์ QR (สแกนจ่ายครั้งเดียวครบทุกร้าน)', v_grand_total USING ERRCODE = '23514'; END IF;
    IF EXISTS (SELECT 1 FROM public.banned_phones bp WHERE bp.cash_restricted = true AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone) OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'bundle_group_id', v_bundle_group_id, 'primary_order_id', v_primary_order_id, 'order_ids', to_jsonb(v_order_ids), 'shop_count', v_shop_cnt, 'base_distance_km', v_base_dist, 'base_delivery_fee', v_base_fee, 'total_delivery_fee', v_total_delivery_fee, 'total_food_amount', v_total_food_amount, 'platform_fee', CASE WHEN v_shop_cnt = 1 THEN v_pf ELSE v_lead_pf END, 'grand_total', v_grand_total, 'stops', v_stops_out);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_place_multi_shop_food_order(jsonb, bigint, public.payment_method, text, numeric, numeric, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_place_multi_shop_food_order(jsonb, bigint, public.payment_method, text, numeric, numeric, text, text, text) TO authenticated, service_role;

-- ============================================================================
-- 2D. fn_rebalance_bundle_on_suborder_cancel (Dynamic lead platform_fee)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(
  p_bundle_group_id text,
  p_cancelled_order_id bigint,
  p_reason text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_canc public.orders%ROWTYPE;
  v_surv record;
  v_fin_cfg jsonb := '{}'::jsonb;
  v_lead_pf integer := 2;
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
  v_gross_total numeric := 0;
  v_surv_gross_sum numeric(12,2) := 0;
  v_new_total numeric := 0;
  v_paid_before numeric(12,2) := 0;
  v_surv_new_sum numeric(12,2) := 0;
  v_already_refunded numeric(12,2) := 0;
  v_refund_amt numeric(12,2) := 0;
  v_payment_id bigint := NULL;
  v_first_surv_id bigint := NULL;
  v_all_bundle_ids bigint[] := '{}'::bigint[];
  v_policy jsonb := '{}'::jsonb;
  v_min_redeem numeric(12,2) := 100.00;
  v_coin_cap numeric(12,2) := 5.00;
  v_ledger_net_coins integer := 0;
  v_ledger_net_disc numeric(12,2) := 0;
  v_bundle_coins_total integer := 0;
  v_bundle_coin_disc_pool numeric(12,2) := 0;
  v_apply_coin_disc numeric(12,2) := 0;
  v_coins_restored_now integer := 0;
  v_coin_note text := '';
BEGIN
  IF p_bundle_group_id IS NULL OR btrim(p_bundle_group_id) = '' THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('bundle_rebalance:' || p_bundle_group_id));

  SELECT * INTO v_canc FROM public.orders WHERE id = p_cancelled_order_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  BEGIN
    SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb) INTO v_fin_cfg
    FROM public.app_settings WHERE key = 'platform_finance_settings_v1';
  EXCEPTION WHEN OTHERS THEN
    v_fin_cfg := '{}'::jsonb;
  END;
  v_lead_pf := CASE
    WHEN COALESCE((v_fin_cfg->>'customer_fee_enabled')::boolean, true)
      AND COALESCE(v_fin_cfg->>'customer_fee_type', 'flat') <> 'free'
      THEN ROUND(GREATEST(0, COALESCE((v_fin_cfg->>'customer_fee_amount')::numeric, 2)))::integer
    ELSE 0
  END;

  PERFORM pg_advisory_xact_lock(hashtext('dumri_coin_user:' || v_canc.customer_id::text));

  SELECT COALESCE(array_agg(o.id), '{}'::bigint[])
    INTO v_all_bundle_ids
  FROM public.orders o
  WHERE o.bundle_group_id = p_bundle_group_id;

  SELECT COALESCE(SUM(p.amount), 0)::numeric(12,2)
    INTO v_paid_before
  FROM public.payments p
  JOIN public.orders o ON o.id = p.order_id
  WHERE o.bundle_group_id = p_bundle_group_id
    AND p.status IN ('paid', 'refunded');

  SELECT COALESCE(SUM(rr.amount), 0)::numeric(12,2)
    INTO v_already_refunded
  FROM public.refund_requests rr
  JOIN public.orders o ON o.id = rr.order_id
  WHERE o.bundle_group_id = p_bundle_group_id
    AND rr.status IN ('requested', 'approved', 'paid', 'refunded', 'completed');

  v_policy := public.fn_coin_budget_policy();
  v_min_redeem := COALESCE((v_policy->>'min_order_amount_for_redeem')::numeric, 100.00);
  v_coin_cap := COALESCE((v_policy->>'max_redemption_baht_per_coin')::numeric, 5.00);

  SELECT
    GREATEST(0, -COALESCE(SUM(l.coins_delta), 0))::int,
    GREATEST(0.00, ROUND(-COALESCE(SUM(l.liability_delta_thb), 0), 2))::numeric(12,2)
  INTO v_ledger_net_coins, v_ledger_net_disc
  FROM public.dumri_coin_policy_and_ledger l
  WHERE l.user_id = v_canc.customer_id
    AND l.order_id = ANY(v_all_bundle_ids)
    AND l.entry_type IN ('redeem', 'adjust');

  IF COALESCE(v_canc.coin_redeemed, 0) > 0 OR COALESCE(v_canc.coin_discount_amount, 0) > 0 THEN
    UPDATE public.orders
    SET coin_redeemed = 0,
        coin_discount_amount = 0
    WHERE id = p_cancelled_order_id;
  END IF;

  SELECT COUNT(*)::int
    INTO v_surv_cnt
  FROM public.orders o
  WHERE o.bundle_group_id = p_bundle_group_id
    AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);

  IF v_surv_cnt = 0 THEN
    v_surv_new_sum := 0;

    IF v_ledger_net_coins > 0 THEN
      INSERT INTO public.dumri_coin_policy_and_ledger (
        entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note
      ) VALUES (
        'adjust',
        v_canc.customer_id,
        p_cancelled_order_id,
        v_ledger_net_coins,
        v_coin_cap,
        v_ledger_net_disc,
        'คืนเหรียญอัตโนมัติ เนื่องจากชุดคำสั่งซื้อพ่วง #' || p_bundle_group_id || ' ถูกยกเลิกครบทุกร้าน'
      );
      v_coins_restored_now := v_ledger_net_coins;
    ELSE
      SELECT COALESCE(SUM(l.coins_delta), 0)::int
        INTO v_coins_restored_now
      FROM public.dumri_coin_policy_and_ledger l
      WHERE l.user_id = v_canc.customer_id
        AND l.order_id = ANY(v_all_bundle_ids)
        AND l.entry_type = 'adjust'
        AND l.coins_delta > 0
        AND l.created_at = now();
    END IF;
  ELSE
    SELECT o.id, o.pickup_lat, o.pickup_lng, o.drop_lat, o.drop_lng, COALESCE(o.pricing_version, 1)
      INTO v_first_surv_id, v_first_lat, v_first_lng, v_drop_lat, v_drop_lng, v_ver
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

    v_seq := 0;
    v_prev_lat := NULL;
    v_prev_lng := NULL;
    v_surv_gross_sum := 0;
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
        v_hop_fee := v_base_fee;
        v_pf := v_lead_pf;
      ELSE
        IF v_prev_lat IS NOT NULL AND v_surv.pickup_lat IS NOT NULL THEN
          v_hop_dist := public.fn_distance_km(v_prev_lat, v_prev_lng, v_surv.pickup_lat, v_surv.pickup_lng);
        ELSE
          v_hop_dist := 0.5;
        END IF;
        v_hop_fee := public.fn_calc_bundle_hop_fee(v_hop_dist);
        v_pf := 0;
      END IF;

      v_surv_gross_sum := ROUND(v_surv_gross_sum + v_food_total + v_hop_fee + v_pf, 2);
      v_prev_lat := v_surv.pickup_lat;
      v_prev_lng := v_surv.pickup_lng;
    END LOOP;

    v_bundle_coins_total := v_ledger_net_coins;
    v_bundle_coin_disc_pool := v_ledger_net_disc;

    IF v_ledger_net_coins > 0 AND v_min_redeem > 0 AND v_surv_gross_sum < v_min_redeem THEN
      INSERT INTO public.dumri_coin_policy_and_ledger (
        entry_type, user_id, order_id, coins_delta, max_redemption_baht_per_coin, liability_delta_thb, note
      ) VALUES (
        'adjust',
        v_canc.customer_id,
        p_cancelled_order_id,
        v_ledger_net_coins,
        v_coin_cap,
        v_ledger_net_disc,
        'คืนเหรียญอัตโนมัติ เนื่องจากยอดร้านที่เหลือในชุดสั่งพ่วง #' || p_bundle_group_id ||
          ' (฿' || to_char(v_surv_gross_sum, 'FM999,999,990.00') || ') ต่ำกว่าเกณฑ์ขั้นต่ำ ' || ROUND(v_min_redeem)::text || ' บาท'
      );
      v_coins_restored_now := v_ledger_net_coins;
      v_bundle_coins_total := 0;
      v_bundle_coin_disc_pool := 0;
    ELSIF v_ledger_net_coins > 0 AND v_first_surv_id IS NOT NULL THEN
      UPDATE public.dumri_coin_policy_and_ledger
      SET order_id = v_first_surv_id
      WHERE order_id = p_cancelled_order_id
        AND entry_type = 'redeem';
    END IF;

    v_seq := 0;
    v_prev_lat := NULL;
    v_prev_lng := NULL;
    v_surv_new_sum := 0;
    FOR v_surv IN
      SELECT o.*
      FROM public.orders o
      WHERE o.bundle_group_id = p_bundle_group_id
        AND o.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
      ORDER BY COALESCE(o.bundle_sequence, 1) ASC, o.id ASC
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
        v_pf := v_lead_pf;
      ELSE
        IF v_prev_lat IS NOT NULL AND v_surv.pickup_lat IS NOT NULL THEN
          v_hop_dist := public.fn_distance_km(v_prev_lat, v_prev_lng, v_surv.pickup_lat, v_surv.pickup_lng);
        ELSE
          v_hop_dist := 0.5;
        END IF;
        v_hop_fee := public.fn_calc_bundle_hop_fee(v_hop_dist);
        v_pf := 0;
      END IF;

      v_gross_total := ROUND(v_food_total + v_hop_fee + v_pf, 2);
      v_apply_coin_disc := LEAST(v_bundle_coin_disc_pool, GREATEST(0, ROUND(v_gross_total - 1, 2)));
      v_bundle_coin_disc_pool := ROUND(v_bundle_coin_disc_pool - v_apply_coin_disc, 2);

      v_new_total := GREATEST(0, ROUND(v_gross_total - v_apply_coin_disc, 2));
      v_surv_new_sum := ROUND(v_surv_new_sum + v_new_total, 2);

      UPDATE public.orders
      SET bundle_sequence = v_seq,
          bundle_shop_count = v_surv_cnt,
          bundle_hop_distance_km = CASE WHEN v_seq = 1 THEN 0 ELSE v_hop_dist END,
          bundle_hop_fee = CASE WHEN v_seq = 1 THEN 0 ELSE v_hop_fee END,
          distance_km = CASE WHEN v_seq = 1 THEN v_base_dist ELSE v_hop_dist END,
          delivery_fee = v_hop_fee,
          rider_payout = v_hop_fee,
          platform_fee = v_pf,
          coin_redeemed = CASE WHEN v_seq = 1 THEN v_bundle_coins_total ELSE 0 END,
          coin_discount_amount = v_apply_coin_disc,
          total_amount = v_new_total
      WHERE id = v_surv.id;

      v_prev_lat := v_surv.pickup_lat;
      v_prev_lng := v_surv.pickup_lng;
    END LOOP;

    IF v_first_surv_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.orders bo
         WHERE bo.bundle_group_id = p_bundle_group_id
           AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
           AND (bo.rider_id IS NOT NULL OR bo.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status))
       ) THEN
      PERFORM public.fn_dispatch_order_smart_wave(v_first_surv_id, NULL, false);
    END IF;
  END IF;

  IF v_coins_restored_now > 0 THEN
    v_coin_note := ' • คืนเหรียญดำริ +' || v_coins_restored_now::text || ' เหรียญเข้ากระเป๋าแล้ว';
  ELSIF v_bundle_coins_total > 0 THEN
    v_coin_note := ' • คงส่วนลดเหรียญดำริ ' || v_bundle_coins_total::text || ' เหรียญกับร้านที่เหลือ';
  END IF;

  IF v_canc.payment_method <> 'cash'::public.payment_method AND v_paid_before > 0 THEN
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
        AND p.status IN ('paid', 'refunded')
      ORDER BY (p.order_id = p_cancelled_order_id) DESC, (p.status = 'paid') DESC, p.id DESC
      LIMIT 1;

      INSERT INTO public.refund_requests (order_id, payment_id, customer_id, amount, reason, status, requested_at)
      VALUES (
        p_cancelled_order_id,
        v_payment_id,
        v_canc.customer_id,
        v_refund_amt,
        COALESCE(NULLIF(btrim(p_reason), ''), 'คืนเงินส่วนร้านค้าที่ถูกยกเลิกในชุดสั่งพ่วง #' || p_bundle_group_id) || v_coin_note,
        'requested',
        now()
      );

      PERFORM public.fn_notify_active_admins(
        'refunds.resolve',
        'payment'::public.notif_type,
        '💸 คิวคืนเงินเฉพาะร้านที่ยกเลิก (งานพ่วง) ฿' || to_char(v_refund_amt, 'FM999,999,990.00'),
        'ชุดงานพ่วง ' || p_bundle_group_id || ' ออเดอร์ ' || COALESCE(v_canc.order_no, '#' || p_cancelled_order_id::text) ||
          CASE WHEN v_surv_cnt > 0 THEN ' ถูกยกเลิก (ร้านที่เหลือยังจัดส่งปกติ)' ELSE ' ถูกยกเลิกครบทุกร้าน' END || v_coin_note,
        p_cancelled_order_id,
        jsonb_build_object(
          'event', 'admin_refund_requested',
          'order_id', p_cancelled_order_id,
          'bundle_group_id', p_bundle_group_id,
          'amount', v_refund_amt,
          'coins_restored', v_coins_restored_now,
          'action_url', '/(admin)/ledger?tab=refunds',
          'target_app_variant', 'admin'
        )
      );

      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_canc.customer_id,
        'payment'::public.notif_type,
        '💸 สร้างคำขอคืนเงินอัตโนมัติ ฿' || to_char(v_refund_amt, 'FM999,999,990.00'),
        'ออเดอร์ ' || COALESCE(v_canc.order_no, '#' || p_cancelled_order_id::text) ||
          ' ยอดคืนเงินส่วนต่างจริง ฿' || to_char(v_refund_amt, 'FM999,999,990.00') ||
          v_coin_note ||
          CASE WHEN v_surv_cnt > 0 THEN ' (ร้านที่เหลือยังจัดส่งต่อตามปกติ)' ELSE ' (ยกเลิกครบทุกร้านแล้ว)' END,
        p_cancelled_order_id,
        jsonb_build_object(
          'event', 'customer_refund_queued',
          'order_id', p_cancelled_order_id,
          'bundle_group_id', p_bundle_group_id,
          'amount', v_refund_amt,
          'coins_restored', v_coins_restored_now,
          'target_app_variant', 'customer'
        )
      );
    END IF;
  ELSIF v_coins_restored_now > 0 THEN
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_canc.customer_id,
      'system'::public.notif_type,
      '🪙 คืนเหรียญดำริ +' || v_coins_restored_now::text || ' เหรียญเข้ากระเป๋าแล้ว',
      CASE
        WHEN v_surv_cnt > 0 THEN
          'ยอดร้านที่เหลือในชุดสั่งพ่วงต่ำกว่าเกณฑ์ขั้นต่ำ ' || ROUND(v_min_redeem)::text || ' บาท ระบบคืนเหรียญเข้ากระเป๋าและอัปเดตยอดพร้อมเพย์ QR เป็น ฿' || to_char(v_surv_new_sum, 'FM999,999,990.00') || ' แล้วครับ'
        ELSE
          'ชุดสั่งพ่วงถูกยกเลิกครบทุกร้าน ระบบคืนเหรียญเข้ากระเป๋าเรียบร้อยแล้วครับ'
      END,
      p_cancelled_order_id,
      jsonb_build_object(
        'event', 'dumri_coin_restored',
        'order_id', p_cancelled_order_id,
        'bundle_group_id', p_bundle_group_id,
        'coins_restored', v_coins_restored_now,
        'target_app_variant', 'customer'
      )
    );
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(text, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rebalance_bundle_on_suborder_cancel(text, bigint, text) TO service_role;

-- ============================================================================
-- 2E & 3D. fn_place_service_order (Honor ride_fee_enabled + valid Thai phone)
-- ============================================================================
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
  v_eff_phone TEXT := '';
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

  v_eff_phone := COALESCE(
    NULLIF(public.fn_normalize_thai_phone(p_contact_phone), ''),
    NULLIF(public.fn_normalize_thai_phone(v_user_phone), ''),
    ''
  );
  IF NOT public.fn_is_valid_thai_phone(v_eff_phone) THEN
    RAISE EXCEPTION 'กรุณาระบุเบอร์โทรศัพท์ติดต่อ 9–10 หลักที่ติดต่อได้จริงก่อนสั่งซื้อ' USING ERRCODE = '22023';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_contact_phone := v_eff_phone;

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
  IF v_svc = 'ride' AND NOT COALESCE((v_cfg->>'ride_fee_enabled')::boolean, true) THEN
    v_pf := 0;
  ELSE
    v_pf := GREATEST(0, COALESCE((v_cfg->>'ride_platform_fee')::numeric, 2))::integer;
  END IF;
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
    v_eff_phone,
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

-- ============================================================================
-- 2F & 3E. fn_laundry_create_order (Feature flag + valid phone + fix v750 col names)
-- ============================================================================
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
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_cust_role public.user_role;
  v_cust_status public.user_status;
  v_user_phone text;
  v_is_blacklisted boolean := false;
  v_norm_user_phone text;
  v_norm_contact_phone text;
  v_eff_phone text := '';
  v_ban public.banned_phones%ROWTYPE;
  v_mp record;
  v_tier record;
  v_settings record;
  v_wash_price numeric(10,2);
  v_wash_min integer;
  v_dry_price numeric(10,2);
  v_dry_min integer;
  v_tier_label text;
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

  SELECT u.role, u.status, u.phone
    INTO v_cust_role, v_cust_status, v_user_phone
  FROM public.users u
  WHERE u.id = v_uid AND u.auth_uid = auth.uid();

  IF NOT FOUND OR v_cust_status <> 'active'::public.user_status OR v_cust_role <> 'customer'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่สั่งซัก-อบผ้าได้' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.system_feature_flags f
    WHERE f.flag_key = 'LAUNDRY_SERVICE_ENABLED' AND f.is_enabled = true
  ) THEN
    RAISE EXCEPTION 'บริการซัก-อบผ้าปิดให้บริการชั่วคราว' USING ERRCODE = '42501';
  END IF;

  IF v_uid = p_merchant_id THEN
    RAISE EXCEPTION 'ไม่สามารถสั่งซัก-อบผ้ากับร้านของตนเองได้' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted
  FROM public.customer_profiles cp
  WHERE cp.user_id = v_uid;
  IF v_is_blacklisted THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การใช้บริการ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501';
  END IF;

  v_eff_phone := COALESCE(
    NULLIF(public.fn_normalize_thai_phone(p_customer_phone), ''),
    NULLIF(public.fn_normalize_thai_phone(v_user_phone), ''),
    ''
  );
  IF NOT public.fn_is_valid_thai_phone(v_eff_phone) THEN
    RAISE EXCEPTION 'กรุณาระบุเบอร์โทรศัพท์ติดต่อ 9–10 หลักที่ติดต่อได้จริงก่อนสั่งซื้อ' USING ERRCODE = '22023';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_contact_phone := v_eff_phone;
  SELECT * INTO v_ban
  FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_contact_phone <> '' AND bp.normalized_phone = v_norm_contact_phone))
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone
      USING ERRCODE = '42501';
  END IF;

  IF p_pickup_lat IS NULL OR p_pickup_lng IS NULL
     OR p_pickup_lat = 'NaN'::numeric OR p_pickup_lng = 'NaN'::numeric
     OR p_pickup_lat < 5.5 OR p_pickup_lat > 20.6
     OR p_pickup_lng < 97.3 OR p_pickup_lng > 105.7 THEN
    RAISE EXCEPTION 'พิกัดจุดรับ-ส่งตะกร้าผ้าไม่ถูกต้อง กรุณาเปิด GPS หรือปักหมุดภายในประเทศไทย' USING ERRCODE = '22023';
  END IF;

  IF p_estimated_weight_kg = 'NaN'::numeric THEN
    RAISE EXCEPTION 'น้ำหนักถังผ้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  IF COALESCE(p_pocket_checked, false) = false THEN
    RAISE EXCEPTION 'กรุณายืนยันการตรวจกระเป๋าเสื้อและแยกผ้าสีตกก่อนส่งคำสั่งซัก' USING ERRCODE = '22023';
  END IF;
  IF btrim(COALESCE(p_basket_photo_url, '')) = '' OR NOT public.fn_is_trusted_media_url(p_basket_photo_url) THEN
    RAISE EXCEPTION 'กรุณาถ่ายรูปตะกร้าผ้าจริงผ่านระบบอัปโหลดของแอปก่อนส่งคำสั่งซัก' USING ERRCODE = '22023';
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
    public.fn_effective_merchant_is_open(mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key) AS eff_is_open,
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
    AND mp.business_type = 'laundry';

  IF NOT FOUND OR NOT COALESCE(v_mp.eff_is_open, false) THEN
    RAISE EXCEPTION 'พาร์ทเนอร์รับซักนี้ยังไม่เปิดรับงานในขณะนี้หรือยังไม่ผ่านการยืนยัน KYC' USING ERRCODE = '23514';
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
    v_tier_label := COALESCE(NULLIF(btrim(v_tier.label), ''), p_estimated_tier_code);
    v_safe_weight := ROUND(COALESCE(NULLIF(p_estimated_weight_kg, 0), v_tier.max_weight_kg, 14), 2);
  ELSE
    CASE p_estimated_tier_code
      WHEN '9kg' THEN v_wash_price := 40; v_wash_min := 25; v_dry_price := 30; v_dry_min := 25; v_tier_label := 'ถังเล็ก ไม่เกิน 9 กก.'; v_safe_weight := ROUND(COALESCE(NULLIF(p_estimated_weight_kg, 0), 9), 2);
      WHEN '18kg' THEN v_wash_price := 60; v_wash_min := 35; v_dry_price := 50; v_dry_min := 35; v_tier_label := 'ถังใหญ่ 15–18 กก.'; v_safe_weight := ROUND(COALESCE(NULLIF(p_estimated_weight_kg, 0), 18), 2);
      WHEN '20kg' THEN v_wash_price := 70; v_wash_min := 35; v_dry_price := 50; v_dry_min := 40; v_tier_label := 'ถังจัมโบ้ 19–20 กก.'; v_safe_weight := ROUND(COALESCE(NULLIF(p_estimated_weight_kg, 0), 20), 2);
      ELSE v_wash_price := 50; v_wash_min := 30; v_dry_price := 40; v_dry_min := 30; v_tier_label := 'ถังกลาง 10–14 กก.'; v_safe_weight := ROUND(COALESCE(NULLIF(p_estimated_weight_kg, 0), 14), 2);
    END CASE;
  END IF;

  IF v_safe_weight <= 0 OR v_safe_weight > 100 THEN
    RAISE EXCEPTION 'น้ำหนักถังผ้าต้องอยู่ระหว่าง 0.5 ถึง 100 กก.' USING ERRCODE = '22023';
  END IF;

  v_detergent_price := GREATEST(0, COALESCE(v_mp.detergent_sachet_price, 0));
  v_softener_price := GREATEST(0, COALESCE(v_mp.softener_sachet_price, 0));

  SELECT * INTO v_settings FROM public.fn_laundry_platform_settings();

  v_distance_km := public.fn_laundry_haversine_km(v_mp.eff_lat, v_mp.eff_lng, p_pickup_lat, p_pickup_lng);
  IF v_distance_km > 25.0 THEN
    RAISE EXCEPTION 'จุดรับผ้าอยู่ห่างจากร้านซักเกินระยะให้บริการ 25 กม. (ระยะจริง % กม.) กรุณาเลือกร้านซักใกล้บ้าน', v_distance_km
      USING ERRCODE = '22023';
  END IF;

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

  v_order_no := 'LD-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 5));

  INSERT INTO public.laundry_orders (
    order_no, customer_id, merchant_id, laundromat_spot_id,
    customer_name, customer_phone, pickup_address, pickup_lat, pickup_lng,
    shop_name, shop_address, shop_lat, shop_lng,
    distance_km, estimated_weight_kg, estimated_tier_code,
    service_mode, detergent_qty, softener_qty, detergent_unit_price, softener_unit_price, sachet_total,
    wash_coin_fee, dry_coin_fee, wash_duration_min, dry_duration_min,
    service_fee, overweight_kg, leg1_delivery_fee, leg2_delivery_fee,
    customer_platform_fee, merchant_platform_fee, total_amount, merchant_payout,
    paid_amount, extra_charge_amount, extra_charge_manual_fee, extra_charge_status,
    payment_status, qr_requested_at, status, leg1_status, leg2_status,
    basket_photo_url, pocket_checked, customer_note
  ) VALUES (
    v_order_no, v_uid, p_merchant_id, v_mp.laundromat_spot_id,
    COALESCE(NULLIF(btrim(p_customer_name), ''), 'ลูกค้า DUMRI'),
    v_eff_phone,
    COALESCE(NULLIF(btrim(p_pickup_address), ''), 'พิกัดรับผ้าตามหมุด GPS'),
    p_pickup_lat, p_pickup_lng,
    COALESCE(v_mp.shop_name, 'ร้านซัก-อบผ้า DUMRI'),
    COALESCE(v_mp.address_text, '-'),
    v_mp.eff_lat, v_mp.eff_lng,
    v_distance_km, v_safe_weight, COALESCE(NULLIF(btrim(p_estimated_tier_code), ''), '14kg'),
    p_service_mode, COALESCE(p_detergent_qty, 0), COALESCE(p_softener_qty, 0), v_detergent_price, v_softener_price, v_sachet_total,
    v_wash_price, v_dry_price, v_wash_min, v_dry_min,
    v_service_fee, v_overweight_kg, v_leg1_fee, v_leg2_fee,
    v_settings.platform_fee, v_settings.platform_fee, v_total, v_merchant_payout,
    0, 0, 0, 'none',
    'awaiting_qr_payment', now(), 'pending_washer', 'waiting', 'waiting',
    btrim(p_basket_photo_url), true, NULLIF(btrim(COALESCE(p_customer_note, '')), '')
  )
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note, photo_url
  ) VALUES (
    v_out.id,
    'pending_washer',
    v_uid,
    'customer',
    'ส่งคำสั่งซัก-อบผ้า (' || v_tier_label || ' ~' || v_safe_weight::text || ' กก.) ยอดชำระสุทธิ ฿' || ROUND(v_total, 2)::text || ' (เปิด QR พร้อมชำระทันที)',
    btrim(p_basket_photo_url)
  );

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    p_merchant_id,
    'order'::public.notif_type,
    '🧺 มีงานซัก-อบผ้าใหม่ #' || v_out.order_no,
    COALESCE(NULLIF(btrim(p_customer_name), ''), 'ลูกค้า') || ' เลือก ' || v_tier_label || ' (ยอดรวม ฿' || ROUND(v_total, 2)::text || ') กดรับงานเพื่อเรียกไรเดอร์ขา 1 ไปรับผ้าได้เลย',
    jsonb_build_object(
      'event', 'laundry_new_order',
      'laundry_order_id', v_out.id,
      'laundryOrderId', v_out.id,
      'order_no', v_out.order_no,
      'channel_id', 'dumri-orders-alert-v3',
      'target_app_variant', 'merchant'
    )
  );

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_laundry_create_order(bigint, text, text, text, numeric, numeric, numeric, text, text, integer, integer, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_create_order(bigint, text, text, text, numeric, numeric, numeric, text, text, integer, integer, text, boolean, text) TO authenticated, service_role;

-- ============================================================================
-- 4. Eliminate 2x Rider Bonus Double-Payout & Protect Laundry Leg 1 Payout
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_compute_rider_earnings_summary(p_rider_id bigint)
RETURNS TABLE(total_balance numeric, withdrawable_amount numeric, locked_today_amount numeric, today_order_count integer, bangkok_cutoff_at timestamp with time zone)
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
  v_today_internal_transfers numeric(14,2) := 0;
  v_today_orders_promptpay numeric(14,2) := 0;
  v_today_orders_count integer := 0;
  v_today_laundry_leg1 numeric(14,2) := 0;
  v_today_laundry_leg1_count integer := 0;
  v_today_laundry_leg2 numeric(14,2) := 0;
  v_today_laundry_leg2_count integer := 0;
  v_today_claim_total numeric(14,2) := 0;
  v_today_claim_count integer := 0;
  v_today_unsettled numeric(14,2) := 0;
  v_today_unsettled_net numeric(14,2) := 0;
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
    v_today_orders_promptpay,
    v_today_orders_count
  FROM public.orders o
  WHERE o.rider_id = p_rider_id
    AND o.status = 'delivered'::public.order_status
    AND COALESCE(o.gp_exclusion_reason, '') <> 'DUMRI Laundry GP 0% pass-through';

  -- rider_bonus_accounts is the single source of truth for rider bonuses (no 2x double payout)
  v_orders_bonus := 0;
  v_today_bonus_before := 0;

  SELECT
    COALESCE(SUM(lo.leg1_delivery_fee), 0),
    COALESCE(SUM(CASE WHEN COALESCE(lo.paid_at, lo.updated_at) >= v_today_start THEN lo.leg1_delivery_fee ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE COALESCE(lo.paid_at, lo.updated_at) >= v_today_start)::integer
  INTO v_laundry_leg1, v_today_laundry_leg1, v_today_laundry_leg1_count
  FROM public.laundry_orders lo
  WHERE lo.leg1_rider_id = p_rider_id
    AND lo.leg1_status = 'delivered'
    AND (lo.payment_status = 'paid' OR COALESCE(lo.leg1_payout_settled, false) = true);

  SELECT
    COALESCE(SUM(lo.leg2_delivery_fee), 0),
    COALESCE(SUM(CASE WHEN COALESCE(lo.completed_at, lo.updated_at) >= v_today_start THEN lo.leg2_delivery_fee ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE COALESCE(lo.completed_at, lo.updated_at) >= v_today_start)::integer
  INTO v_laundry_leg2, v_today_laundry_leg2, v_today_laundry_leg2_count
  FROM public.laundry_orders lo
  WHERE lo.leg2_rider_id = p_rider_id
    AND lo.payment_status = 'paid'
    AND lo.status = 'completed';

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

  SELECT COALESCE(SUM(w.amount), 0)
  INTO v_today_internal_transfers
  FROM public.withdrawal_requests w
  WHERE w.requester_type = 'rider'
    AND w.requester_id = p_rider_id
    AND w.status = 'completed'
    AND w.created_at >= v_today_start
    AND (w.request_code LIKE 'E2C-%' OR w.request_code LIKE 'AOFF-%');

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
  v_today_unsettled_net := GREATEST(0, ROUND(v_today_unsettled - v_today_internal_transfers, 2));
  v_withdrawable := GREATEST(0, ROUND(v_total_balance - v_today_unsettled_net, 2));
  v_locked := GREATEST(0, ROUND(v_total_balance - v_withdrawable, 2));

  RETURN QUERY SELECT
    v_total_balance,
    v_withdrawable,
    v_locked,
    (v_today_orders_count + v_today_laundry_leg1_count + v_today_laundry_leg2_count + v_today_claim_count)::integer,
    v_today_start;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_compute_rider_earnings_summary(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_compute_rider_earnings_summary(bigint) TO service_role;

ALTER TABLE public.platform_claim_payouts
  DROP CONSTRAINT IF EXISTS platform_claim_payouts_claim_type_check;
ALTER TABLE public.platform_claim_payouts
  ADD CONSTRAINT platform_claim_payouts_claim_type_check
  CHECK (claim_type = ANY (ARRAY[
    'no_show_return_shop'::text,
    'wrong_or_damaged_food'::text,
    'rider_fault_comp'::text,
    'merchant_fault_comp'::text,
    'platform_goodwill'::text,
    'mart_fraud_comp'::text,
    'laundry_leg1_unpaid_cancel'::text,
    'other_claim'::text
  ]));

CREATE OR REPLACE FUNCTION public.fn_laundry_cancel_order(p_order_id bigint, p_reason text DEFAULT NULL::text)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_lo public.laundry_orders%ROWTYPE;
  v_actor_type text;
  v_clean_reason text := COALESCE(NULLIF(btrim(p_reason), ''), 'ยกเลิกคำสั่งซัก-อบผ้า');
  v_paid_amt numeric(10,2) := 0;
  v_claim_code text;
  v_out public.laundry_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์ซัก-อบผ้า #% ในระบบ', p_order_id;
  END IF;

  IF v_lo.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'ออเดอร์นี้ปิดงานหรือถูกยกเลิกไปแล้ว' USING ERRCODE = '23514';
  END IF;

  -- Strict Admin RBAC: read-only investors & unprivileged staff cannot cancel laundry orders!
  IF public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('orders.cancel') THEN
    v_actor_type := 'admin';
  ELSIF v_role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'บัญชีผู้ดูแลหรือผู้ลงทุนของคุณไม่มีสิทธิ์ยกเลิกคำสั่งซัก-อบผ้า (ต้องได้รับสิทธิ์ orders.cancel)'
      USING ERRCODE = '42501';
  ELSIF v_uid = v_lo.customer_id THEN
    IF v_lo.status <> 'pending_washer' THEN
      RAISE EXCEPTION 'ไม่สามารถยกเลิกได้เนื่องจากพาร์ทเนอร์รับงานไปแล้ว (ยกเลิกได้ก่อนร้านรับออเดอร์เท่านั้น)' USING ERRCODE = '23514';
    END IF;
    v_actor_type := 'customer';
  ELSIF v_uid = v_lo.merchant_id THEN
    IF v_lo.status = 'pending_washer' THEN
      v_actor_type := 'merchant';
    ELSIF v_lo.status = 'received_inspecting_payment'
          AND v_lo.payment_status = 'awaiting_qr_payment'
          AND COALESCE(v_lo.slip_verify_status, 'none') <> 'pending_admin'
          AND v_lo.qr_requested_at IS NOT NULL
          AND now() >= v_lo.qr_requested_at + interval '30 minutes' THEN
      v_actor_type := 'merchant';
      v_clean_reason := COALESCE(NULLIF(btrim(p_reason), ''), 'ลูกค้าไม่ชำระ PromptPay QR ภายใน 30 นาทีหลังผ้าถึงร้าน (ลูกค้ารับผ้าคืนที่ร้าน)');
    ELSE
      RAISE EXCEPTION 'ยกเลิกหลังรับงานได้เฉพาะกรณีลูกค้าไม่ชำระ QR เกิน 30 นาที (และไม่มีสลิปรอตรวจ) หรือติดต่อศูนย์ช่วยเหลือแอดมิน' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'ไม่มีสิทธิ์ยกเลิกคำสั่งซัก-อบผ้านี้' USING ERRCODE = '42501';
  END IF;

  v_paid_amt := CASE
    WHEN v_lo.payment_status = 'paid' THEN
      GREATEST(0, COALESCE(NULLIF(v_lo.paid_amount, 0), v_lo.total_amount))
    ELSE 0
  END;

  UPDATE public.laundry_orders
  SET status = 'cancelled',
      leg1_status = CASE WHEN leg1_status IN ('waiting', 'open') THEN 'cancelled' ELSE leg1_status END,
      leg2_status = CASE WHEN leg2_status IN ('waiting', 'open') THEN 'cancelled' ELSE leg2_status END,
      cancel_reason = v_clean_reason,
      updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_out;

  INSERT INTO public.laundry_status_logs (
    laundry_order_id, status, actor_user_id, actor_type, note
  ) VALUES (
    p_order_id,
    'cancelled',
    v_uid,
    v_actor_type,
    v_clean_reason || CASE WHEN v_paid_amt > 0 THEN ' (มียอดชำระล่วงหน้า ฿' || ROUND(v_paid_amt, 2)::text || ' สร้างคำขอคืนเงินเข้าคิวแอดมินแล้ว)' ELSE '' END
  );

  -- Protect Leg 1 rider payout if laundry cancelled unpaid after rider already delivered basket to shop
  IF v_lo.leg1_status = 'delivered'
     AND v_lo.leg1_rider_id IS NOT NULL
     AND v_lo.payment_status <> 'paid'
     AND NOT COALESCE(v_lo.leg1_payout_settled, false)
     AND COALESCE(v_lo.leg1_delivery_fee, 0) > 0
     AND NOT EXISTS (
       SELECT 1 FROM public.platform_claim_payouts cp
       WHERE cp.claim_type = 'laundry_leg1_unpaid_cancel'
         AND cp.order_no = v_lo.order_no
     ) THEN
    v_claim_code := 'CLM-LD1-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    INSERT INTO public.platform_claim_payouts (
      claim_code, claim_date, order_id, order_no, claim_type, fault_party,
      payment_collected_by_platform, rider_id, rider_delivery_fee_comp, rider_food_reimbursement,
      merchant_id, merchant_food_payout_comp, customer_refund_amount, reason, status, created_by
    ) VALUES (
      v_claim_code,
      (now() AT TIME ZONE 'Asia/Bangkok')::date,
      NULL,
      v_lo.order_no,
      'laundry_leg1_unpaid_cancel',
      'customer',
      0,
      v_lo.leg1_rider_id,
      ROUND(v_lo.leg1_delivery_fee, 2),
      0,
      v_lo.merchant_id,
      0,
      0,
      'ชดเชยค่ารอบขา 1 ไรเดอร์ส่งตะกร้าผ้าสำเร็จแต่ลูกค้ายกเลิก/ไม่ชำระเงิน (' || v_lo.order_no || '): ' || v_clean_reason,
      'credited',
      v_uid
    );

    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.leg1_rider_id,
      'payment'::public.notif_type,
      '💰 แพลตฟอร์มชดเชยค่ารอบขา 1 งานซัก-อบผ้า #' || v_lo.order_no,
      'ลูกค้ายกเลิกงานก่อนชำระเงิน ระบบบันทึกชดเชยค่ารอบขา 1 จำนวน ฿' || ROUND(v_lo.leg1_delivery_fee, 2)::text || ' เข้ากระเป๋าแล้ว (' || v_claim_code || ')',
      jsonb_build_object('event', 'laundry_leg1_comp_credited', 'laundry_order_id', p_order_id, 'order_no', v_lo.order_no, 'claim_code', v_claim_code, 'target_app_variant', 'rider')
    );
  END IF;

  IF v_paid_amt > 0 THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.laundry_refund_requests lrr
      WHERE lrr.laundry_order_id = p_order_id
        AND lrr.status IN ('requested', 'refunded')
    ) THEN
      INSERT INTO public.laundry_refund_requests (
        laundry_order_id, customer_id, amount, reason, status, requested_at
      ) VALUES (
        p_order_id,
        v_lo.customer_id,
        ROUND(v_paid_amt, 2),
        'คืนเงินออเดอร์ซัก-อบผ้า #' || v_lo.order_no || ' (' || v_clean_reason || ')',
        'requested',
        now()
      );
    END IF;

    PERFORM public.fn_notify_active_admins(
      'refunds.resolve',
      'payment'::public.notif_type,
      '💸 คิวคืนเงินซัก-อบผ้า #' || v_lo.order_no || ' (฿' || ROUND(v_paid_amt, 2)::text || ')',
      'ออเดอร์ #' || v_lo.order_no || ' ชำระ QR แล้ว ฿' || ROUND(v_paid_amt, 2)::text || ' ถูกยกเลิก (' || v_clean_reason || ') กรุณาโอนคืนในแท็บคืนเงินลูกค้า',
      NULL,
      jsonb_build_object(
        'event', 'admin_refund_requested',
        'laundry_order_id', p_order_id,
        'order_no', v_lo.order_no,
        'amount', v_paid_amt,
        'action_url', '/(admin)/ledger?tab=refunds'
      )
    );
  END IF;

  IF v_actor_type <> 'customer' AND v_lo.customer_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.customer_id,
      'order'::public.notif_type,
      '❌ ยกเลิกออเดอร์ซัก-อบผ้า #' || v_lo.order_no,
      v_clean_reason || CASE WHEN v_paid_amt > 0 THEN ' • ระบบสร้างคิวโอนคืนเงิน ฿' || ROUND(v_paid_amt, 2)::text || ' ให้แอดมินดำเนินการแล้ว' ELSE '' END,
      jsonb_build_object('event', 'laundry_cancelled', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'customer')
    );
  END IF;

  IF v_actor_type = 'customer' AND v_lo.merchant_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_lo.merchant_id,
      'order'::public.notif_type,
      '❌ ลูกค้ายกเลิกงานซัก-อบผ้า #' || v_lo.order_no,
      v_clean_reason,
      jsonb_build_object('event', 'laundry_cancelled', 'laundry_order_id', p_order_id, 'laundryOrderId', p_order_id, 'order_no', v_lo.order_no, 'target_app_variant', 'merchant')
    );
  END IF;

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_laundry_cancel_order(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_cancel_order(bigint, text) TO authenticated, service_role;

-- ============================================================================
-- 5. Bundle Rule #26 1-Strike-Per-Bundle + Idempotent fn_ban_customer_phone + Laundry Reset Trigger
-- ============================================================================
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
  v_rider_name text := 'Rider';
  v_o public.orders%ROWTYPE;
  v_cust_phone text;
  v_norm_ban_phone text;
  v_disp_ban_phone text;
  v_shop_lat numeric;
  v_shop_lng numeric;
  v_dist_km numeric;
  v_photo text := btrim(COALESCE(p_return_photo_url, ''));
  v_rel_photo text := '';
  v_earliest_pickup_at timestamptz;
  v_rider_fee numeric(12,2) := 0;
  v_rider_food numeric(12,2) := 0;
  v_merchant_comp numeric(12,2) := 0;
  v_collected numeric(12,2) := 0;
  v_total_payout numeric(12,2) := 0;
  v_net_impact numeric(12,2) := 0;
  v_claim_id bigint;
  v_claim_code text;
  v_reason text;
  v_prev public.banned_phones%ROWTYPE;
  v_has_prev boolean := false;
  v_already_counted_bundle_strike boolean := false;
  v_streak integer := 0;
  v_should_ban boolean := false;
  v_warn_title text;
  v_warn_body text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบด้วยบัญชีไรเดอร์ที่ยืนยันตัวตนแล้ว' USING ERRCODE = '42501';
  END IF;
  SELECT u.status, COALESCE(NULLIF(btrim(u.full_name), ''), 'Rider #' || v_me::text), rp.is_verified
  INTO v_user_status, v_rider_name, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid();
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR COALESCE(v_verified, false) = false THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL THEN RAISE EXCEPTION 'ไม่พบรหัสออเดอร์' USING ERRCODE = '22023'; END IF;
  IF COALESCE(p_call_count, 0) < 3 OR COALESCE(p_waited_seconds, 0) < 600 THEN
    RAISE EXCEPTION 'ต้องโทรหาลูกค้าอย่างน้อย 3 สายและรอ ณ จุดส่งครบ 10 นาที (600 วินาที)' USING ERRCODE = '22023';
  END IF;
  IF v_photo = '' OR position('..' in v_photo) > 0 OR NOT public.fn_is_trusted_media_url(v_photo) THEN
    RAISE EXCEPTION 'หลักฐานรูปคืนอาหารต้องอัปโหลดผ่านระบบถ่ายภาพของแอปเท่านั้น' USING ERRCODE = '22023';
  END IF;

  IF v_photo ~ '/storage/v1/object/(public|sign|authenticated)/delivery-proofs/' THEN
    v_rel_photo := regexp_replace(
      split_part(v_photo, '?', 1),
      '^.*/storage/v1/object/(public|sign|authenticated)/delivery-proofs/',
      ''
    );
  ELSIF v_photo !~* '^https?://' THEN
    v_rel_photo := ltrim(split_part(v_photo, '?', 1), '/');
  END IF;

  IF v_rel_photo = ''
     OR split_part(v_rel_photo, '/', 1) <> v_me::text
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects so
       WHERE so.bucket_id = 'delivery-proofs'
         AND so.name = v_rel_photo
         AND (storage.foldername(so.name))[1] = v_me::text
     ) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์รูปถ่ายหลักฐานคืนอาหารของไรเดอร์ในระบบจัดเก็บ กรุณาถ่ายรูปคืนร้านใหม่อีกครั้ง'
      USING ERRCODE = '22023';
  END IF;

  IF p_rider_lat IS NULL OR p_rider_lng IS NULL OR NOT (p_rider_lat BETWEEN -90 AND 90) OR NOT (p_rider_lng BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'พิกัด GPS ไม่ถูกต้อง กรุณาเปิด GPS จริงก่อนทำรายการ' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ' USING ERRCODE = '42501'; END IF;
  IF v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่สามารถทำรายการคืนสินค้าได้' USING ERRCODE = '22023';
  END IF;

  IF v_o.bundle_group_id IS NOT NULL THEN
    SELECT MIN(COALESCE(bo.picked_up_at, bo.placed_at))
      INTO v_earliest_pickup_at
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.rider_id = v_me;
  ELSE
    v_earliest_pickup_at := COALESCE(v_o.picked_up_at, v_o.placed_at);
  END IF;

  IF now() < COALESCE(v_earliest_pickup_at, v_o.picked_up_at, v_o.placed_at) + interval '10 minutes' THEN
    RAISE EXCEPTION 'ต้องรอครบ 10 นาทีจริงนับจากเวลารับอาหารก่อนจึงจะส่งคืนร้านและเบิกเคลมได้' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_claim_payouts WHERE order_id = v_o.id AND claim_type = 'no_show_return_shop') THEN
    RAISE EXCEPTION 'ออเดอร์นี้บันทึกการเคลมไปแล้ว' USING ERRCODE = '23505';
  END IF;

  IF v_o.merchant_id IS NOT NULL THEN
    SELECT COALESCE(v_o.pickup_lat, mp.lat), COALESCE(v_o.pickup_lng, mp.lng)
    INTO v_shop_lat, v_shop_lng
    FROM public.merchant_profiles mp WHERE mp.user_id = v_o.merchant_id;
  END IF;
  IF v_shop_lat IS NULL OR v_shop_lng IS NULL THEN
    v_shop_lat := v_o.pickup_lat;
    v_shop_lng := v_o.pickup_lng;
  END IF;

  IF v_o.drop_lat IS NOT NULL AND v_o.drop_lng IS NOT NULL
     AND (v_shop_lat IS NULL OR v_shop_lng IS NULL OR public.fn_distance_km(v_shop_lat, v_shop_lng, v_o.drop_lat, v_o.drop_lng) > 0.35) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.rider_locations rl
      WHERE rl.rider_id = v_me
        AND (
          rl.order_id = v_o.id
          OR rl.order_id IS NULL
          OR (
            v_o.bundle_group_id IS NOT NULL
            AND rl.order_id IN (
              SELECT bo.id FROM public.orders bo WHERE bo.bundle_group_id = v_o.bundle_group_id
            )
          )
        )
        AND rl.recorded_at >= COALESCE(v_earliest_pickup_at, v_o.picked_up_at, v_o.accepted_at, v_o.placed_at) - interval '2 minutes'
        AND public.fn_distance_km(v_o.drop_lat, v_o.drop_lng, rl.lat::numeric, rl.lng::numeric) <= 0.40
    ) THEN
      RAISE EXCEPTION 'ไม่พบประวัติพิกัด GPS ว่าไรเดอร์เดินทางไปถึงจุดส่งลูกค้าจริง (รัศมี 400 เมตร) ตามกฎข้อ 26 ไม่สามารถเบิกเคลมคืนร้านได้'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_shop_lat IS NOT NULL AND v_shop_lng IS NOT NULL THEN
    v_dist_km := public.fn_distance_km(v_shop_lat, v_shop_lng, p_rider_lat::numeric, p_rider_lng::numeric);
    IF v_dist_km > 0.25 THEN
      RAISE EXCEPTION 'พิกัด GPS ของคุณยังไม่ถึงร้านค้าหรือจุดรับต้นทาง (ห่าง % กม. • ต้องอยู่ภายใน 250 เมตร)', round(v_dist_km, 2) USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Check Rule #26 1-strike-per-bundle before inserting current stop's claim
  v_already_counted_bundle_strike := (
    v_o.bundle_group_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.platform_claim_payouts cp
      JOIN public.orders bo ON bo.id = cp.order_id
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.id <> v_o.id
        AND cp.claim_type = 'no_show_return_shop'
    )
  );

  v_rider_fee := GREATEST(0, COALESCE(v_o.rider_payout, v_o.delivery_fee, 0))::numeric(12,2);

  IF v_o.merchant_id IS NULL AND COALESCE(v_o.service_type, '') IN ('parcel', 'express') THEN
    v_rider_food := 0;
    v_merchant_comp := 0;
    v_collected := CASE
      WHEN v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status = 'paid'::public.payment_status
        THEN GREATEST(0, COALESCE(v_o.total_amount, 0))::numeric(12,2)
      ELSE 0
    END;
  ELSIF v_o.payment_method = 'cash'::public.payment_method AND COALESCE(v_o.service_type, 'food') = 'food' THEN
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := 0;
  ELSIF v_o.payment_method = 'cash'::public.payment_method THEN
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
  v_reason := format('ลูกค้าไม่รับสายครบ %s สาย และรอครบ %s นาที (GPS ถึงจุดส่ง + GPS ถึงร้าน/จุดรับ + รูปถ่ายยืนยันแล้ว • เลขเคลม %s)', p_call_count, GREATEST(10, floor(p_waited_seconds / 60.0)::int), v_claim_code);

  INSERT INTO public.platform_claim_payouts (
    claim_code, claim_date, order_id, order_no, claim_type, fault_party,
    payment_collected_by_platform, rider_id, rider_delivery_fee_comp, rider_food_reimbursement,
    merchant_id, merchant_food_payout_comp, customer_refund_amount, evidence_photo_url, reason, status, created_by
  ) VALUES (
    v_claim_code, (now() AT TIME ZONE 'Asia/Bangkok')::date, v_o.id, v_o.order_no, 'no_show_return_shop', 'customer',
    v_collected, v_me, v_rider_fee, v_rider_food,
    v_o.merchant_id, v_merchant_comp, 0, v_photo, v_reason, 'credited', v_me
  ) RETURNING id INTO v_claim_id;

  UPDATE public.orders
  SET status = 'cancelled'::public.order_status,
      return_shop_photo_url = v_photo,
      cancelled_by = v_me,
      cancelled_at = now(),
      gp_excluded = true,
      gp_exclusion_reason = 'Customer no-show return to shop',
      cancel_reason = v_reason
  WHERE id = v_o.id;

  SELECT COALESCE(NULLIF(btrim(v_o.contact_phone), ''), u.phone)
  INTO v_cust_phone
  FROM public.users u
  WHERE u.id = v_o.customer_id;

  v_norm_ban_phone := public.fn_normalize_thai_phone(COALESCE(v_cust_phone, v_o.contact_phone, ''));
  IF v_norm_ban_phone <> '' AND length(v_norm_ban_phone) >= 9 THEN
    v_disp_ban_phone := COALESCE(NULLIF(btrim(v_cust_phone), ''), v_norm_ban_phone);

    SELECT * INTO v_prev
    FROM public.banned_phones
    WHERE normalized_phone = v_norm_ban_phone
    FOR UPDATE;
    v_has_prev := FOUND;

    IF v_already_counted_bundle_strike THEN
      v_streak := CASE WHEN v_has_prev THEN COALESCE(v_prev.consecutive_no_shows, 0) ELSE 0 END;
      v_should_ban := CASE WHEN v_has_prev THEN COALESCE(v_prev.is_banned, false) ELSE false END;
    ELSE
      IF v_has_prev AND COALESCE(v_prev.is_banned, false) = true THEN
        v_streak := GREATEST(3, COALESCE(v_prev.consecutive_no_shows, 3) + 1);
        v_should_ban := true;
      ELSE
        v_streak := CASE WHEN v_has_prev THEN COALESCE(v_prev.consecutive_no_shows, 0) + 1 ELSE 1 END;
        v_should_ban := (v_streak >= 3);
      END IF;

      IF v_should_ban THEN
        INSERT INTO public.banned_phones (
          normalized_phone, display_phone, is_banned, cash_restricted, ban_count,
          consecutive_no_shows, last_no_show_at,
          last_order_no, last_reason, banned_at, banned_by_name, updated_at
        ) VALUES (
          v_norm_ban_phone, v_disp_ban_phone, true, true, 1,
          v_streak, now(),
          COALESCE(v_o.order_no, '#' || v_o.id::text), v_reason, now(), v_rider_name, now()
        )
        ON CONFLICT (normalized_phone) DO UPDATE
        SET display_phone = EXCLUDED.display_phone,
            is_banned = true,
            cash_restricted = true,
            consecutive_no_shows = v_streak,
            last_no_show_at = now(),
            ban_count = COALESCE(public.banned_phones.ban_count, 0) + (CASE WHEN COALESCE(public.banned_phones.is_banned, false) THEN 0 ELSE 1 END),
            last_order_no = EXCLUDED.last_order_no,
            last_reason = EXCLUDED.last_reason,
            banned_at = CASE WHEN COALESCE(public.banned_phones.is_banned, false) THEN COALESCE(public.banned_phones.banned_at, now()) ELSE now() END,
            banned_by_name = EXCLUDED.banned_by_name,
            updated_at = now();

        UPDATE public.customer_profiles
        SET is_blacklisted = true
        WHERE user_id IN (
          SELECT id FROM public.users
          WHERE public.fn_normalize_thai_phone(phone) = v_norm_ban_phone
             OR (v_o.customer_id IS NOT NULL AND id = v_o.customer_id)
        );

        INSERT INTO public.banned_phone_audit_logs (
          action, normalized_phone, display_phone, order_no, reason,
          acted_by_admin_id, acted_by_name
        ) VALUES (
          'ban', v_norm_ban_phone, v_disp_ban_phone, COALESCE(v_o.order_no, '#' || v_o.id::text),
          format('แบนเบอร์อัตโนมัติ (ไม่รับสินค้าติดต่อกันครบ %s/3 ครั้ง) — %s', v_streak, v_reason),
          NULL, v_rider_name
        );
      ELSE
        INSERT INTO public.banned_phones (
          normalized_phone, display_phone, is_banned, cash_restricted, ban_count,
          consecutive_no_shows, last_no_show_at,
          last_order_no, last_reason, updated_at
        ) VALUES (
          v_norm_ban_phone, v_disp_ban_phone, false, false, 0,
          v_streak, now(),
          COALESCE(v_o.order_no, '#' || v_o.id::text), v_reason, now()
        )
        ON CONFLICT (normalized_phone) DO UPDATE
        SET display_phone = EXCLUDED.display_phone,
            is_banned = false,
            consecutive_no_shows = v_streak,
            last_no_show_at = now(),
            last_order_no = EXCLUDED.last_order_no,
            last_reason = EXCLUDED.last_reason,
            updated_at = now();

        INSERT INTO public.banned_phone_audit_logs (
          action, normalized_phone, display_phone, order_no, reason,
          acted_by_admin_id, acted_by_name
        ) VALUES (
          'no_show_warning', v_norm_ban_phone, v_disp_ban_phone, COALESCE(v_o.order_no, '#' || v_o.id::text),
          format('แจ้งเตือนไม่รับสินค้าติดต่อกัน ครั้งที่ %s/3 — %s', v_streak, v_reason),
          NULL, v_rider_name
        );
      END IF;

      IF v_o.customer_id IS NOT NULL THEN
        IF v_streak = 1 THEN
          v_warn_title := '⚠️ แจ้งเตือนไม่รับสินค้า (ครั้งที่ 1/3 ติดต่อกัน)';
          v_warn_body := format('ออเดอร์ #%s: ไรเดอร์โทรติดต่อไม่ได้ครบ %s สายและรอครบ 10 นาที หากไม่รับสินค้าติดต่อกันครบ 3 ครั้ง เบอร์โทรศัพท์จะถูกระงับการใช้งานตามกฎข้อ 26 (หากรับสินค้าสำเร็จในรอบถัดไป ระบบจะรีเซ็ตการนับเป็น 0)', COALESCE(v_o.order_no, v_o.id::text), p_call_count);
        ELSIF v_streak = 2 THEN
          v_warn_title := '⚠️ แจ้งเตือนครั้งสำคัญ: ไม่รับสินค้าติดต่อกัน ครั้งที่ 2/3';
          v_warn_body := format('ออเดอร์ #%s: คุณไม่รับสินค้าติดต่อกันเป็นครั้งที่ 2/3 แล้ว หากไม่รับสินค้าในครั้งถัดไปติดต่อกันเป็นครั้งที่ 3 เบอร์โทรศัพท์นี้จะถูกระงับการใช้งานทันที', COALESCE(v_o.order_no, v_o.id::text));
        ELSE
          v_warn_title := '🚫 ระงับการใช้งานเบอร์โทรศัพท์ (ไม่รับสินค้าครบ 3 ครั้งติดต่อกัน)';
          v_warn_body := format('ออเดอร์ #%s: เบอร์โทรศัพท์ของคุณถูกระงับการใช้งานเนื่องจากไม่รับสินค้าติดต่อกันครบ 3 ครั้งตามกฎข้อ 26 กรุณาติดต่อฝ่ายสนับสนุน DUMRI หากต้องการยื่นเรื่องปลดระงับ', COALESCE(v_o.order_no, v_o.id::text));
        END IF;

        PERFORM public.fn_notify(
          v_o.customer_id,
          'order'::public.notif_type,
          v_warn_title,
          v_warn_body,
          jsonb_build_object(
            'order_id', v_o.id,
            'event', CASE WHEN v_should_ban THEN 'phone_banned_3_consecutive' ELSE 'no_show_warning' END,
            'consecutive_no_shows', v_streak,
            'no_show_ban_threshold', 3,
            'target_app_variant', 'customer'
          )
        );
      END IF;
    END IF;
  END IF;

  IF v_net_impact < 0 THEN
    INSERT INTO public.platform_financial_ledger (order_id, account_code, entry_type, amount, description, created_by)
    VALUES (v_o.id, 'platform_wallet', 'claim_payout', ROUND(ABS(v_net_impact), 2),
      format('จ่ายเคลมลูกค้าไม่รับของ (%s) ออเดอร์ #%s — ค่ารอบไรเดอร์ ฿%s / คืนทุนไรเดอร์ ฿%s / ค่าอาหารร้าน ฿%s', v_claim_code, COALESCE(v_o.order_no, v_o.id::text), v_rider_fee, v_rider_food, v_merchant_comp), v_me);
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 THEN
    PERFORM public.fn_notify(v_me, 'payment'::public.notif_type, '💰 ได้รับเงินเคลม/ค่ารอบเข้ากระเป๋าแล้ว',
      format('ออเดอร์ #%s (%s): ค่ารอบ ฿%s + คืนทุนค่าอาหาร ฿%s รวม ฿%s เข้ากระเป๋าเงินแล้ว (ถอนได้พรุ่งนี้หลัง 00:00 น.)', COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_rider_fee, v_rider_food, ROUND(v_rider_fee + v_rider_food, 2)),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code, 'target_app_variant', 'rider'));
  END IF;

  IF v_merchant_comp > 0 AND v_o.merchant_id IS NOT NULL THEN
    PERFORM public.fn_notify(v_o.merchant_id, 'payment'::public.notif_type, '💰 ชดเชยค่าอาหารเข้ากระเป๋าร้านแล้ว',
      format('ออเดอร์ #%s (%s): ลูกค้าไม่รับของ ระบบโอนค่าอาหารชดเชย ฿%s เข้ากระเป๋าร้านค้าเรียบร้อยแล้ว', COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_merchant_comp),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code, 'target_app_variant', 'merchant'));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'claim_id', v_claim_id,
    'claim_code', v_claim_code,
    'order_id', v_o.id,
    'phone_banned', v_should_ban,
    'consecutive_no_shows', v_streak,
    'no_show_ban_threshold', 3,
    'bundle_strike_deduped', v_already_counted_bundle_strike,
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
GRANT EXECUTE ON FUNCTION public.fn_rider_complete_no_show_return(bigint, text, double precision, double precision, integer, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_ban_customer_phone(
  p_phone text,
  p_order_no text DEFAULT NULL::text,
  p_reason text DEFAULT NULL::text,
  p_order_id bigint DEFAULT NULL::bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_is_admin_mgr boolean := public.fn_can_manage_phone_bans();
  v_actor_name text := 'ระบบอัตโนมัติ';
  v_norm text := public.fn_normalize_thai_phone(p_phone);
  v_order_contact_norm text := '';
  v_order_cust_norm text := '';
  v_order_no_actual text := NULL;
  v_reason text := btrim(COALESCE(p_reason, 'ไม่รับสินค้าติดต่อกันครบ 3 ครั้ง'));
  v_rec public.banned_phones%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนทำรายการ' USING ERRCODE = '42501';
  END IF;

  IF NOT v_is_admin_mgr THEN
    IF p_order_id IS NULL THEN
      RAISE EXCEPTION 'กรุณาระบุรหัสออเดอร์ที่ได้รับมอบหมายเพื่อดำเนินการแบน' USING ERRCODE = '42501';
    END IF;

    SELECT
      public.fn_normalize_thai_phone(o.contact_phone),
      public.fn_normalize_thai_phone(cu.phone),
      o.order_no
      INTO v_order_contact_norm, v_order_cust_norm, v_order_no_actual
    FROM public.orders o
    JOIN public.users ru ON ru.id = v_me
    LEFT JOIN public.users cu ON cu.id = o.customer_id
    WHERE o.id = p_order_id
      AND o.rider_id = v_me
      AND ru.role = 'rider'::public.user_role
      AND ru.status = 'active'::public.user_status
      AND o.status IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'cancelled'::public.order_status);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ไม่มีสิทธิ์ระงับเบอร์โทรนี้ (เฉพาะแอดมินหรือไรเดอร์ผู้รับผิดชอบออเดอร์เท่านั้น)'
        USING ERRCODE = '42501';
    END IF;

    IF v_norm = '' OR (v_norm <> v_order_contact_norm AND v_norm <> v_order_cust_norm) THEN
      RAISE EXCEPTION 'เบอร์โทรที่ระบุไม่ตรงกับเบอร์ลูกค้าของออเดอร์นี้ (ป้องกันการแบนผิดบุคคล)'
        USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_rec
    FROM public.banned_phones
    WHERE normalized_phone = v_norm;

    IF FOUND AND COALESCE(v_rec.is_banned, false) = true THEN
      RETURN jsonb_build_object(
        'ok', true,
        'already_banned', true,
        'normalized_phone', v_rec.normalized_phone,
        'display_phone', v_rec.display_phone,
        'is_banned', true,
        'ban_count', COALESCE(v_rec.ban_count, 0),
        'consecutive_no_shows', COALESCE(v_rec.consecutive_no_shows, 0)
      );
    END IF;

    IF NOT FOUND OR (COALESCE(v_rec.is_banned, false) = false AND COALESCE(v_rec.consecutive_no_shows, 0) < 3) THEN
      RETURN jsonb_build_object(
        'ok', true,
        'normalized_phone', v_norm,
        'display_phone', COALESCE(v_rec.display_phone, btrim(p_phone)),
        'is_banned', false,
        'ban_count', COALESCE(v_rec.ban_count, 0),
        'consecutive_no_shows', COALESCE(v_rec.consecutive_no_shows, 0),
        'deferred_until_3_consecutive', true
      );
    END IF;
  END IF;

  IF length(v_norm) < 9 OR length(v_norm) > 10 THEN
    RAISE EXCEPTION 'กรุณาระบุเบอร์โทรศัพท์ให้ถูกต้อง (9–10 หลัก)' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการแบนอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), v_actor_name)
    INTO v_actor_name
  FROM public.users
  WHERE id = v_me;

  INSERT INTO public.banned_phones (
    normalized_phone, display_phone, is_banned, cash_restricted, ban_count,
    consecutive_no_shows, last_no_show_at,
    last_order_no, last_reason, banned_at, banned_by_admin_id, banned_by_name,
    unbanned_at, unbanned_by_admin_id, unbanned_by_name, unban_reason, updated_at
  ) VALUES (
    v_norm, btrim(p_phone), true, false, 1,
    3, now(),
    COALESCE(v_order_no_actual, NULLIF(btrim(COALESCE(p_order_no, '')), '')), v_reason, now(),
    CASE WHEN v_is_admin_mgr THEN v_me ELSE NULL END, v_actor_name,
    NULL, NULL, NULL, NULL, now()
  )
  ON CONFLICT (normalized_phone) DO UPDATE SET
    display_phone = EXCLUDED.display_phone,
    is_banned = true,
    ban_count = public.banned_phones.ban_count + 1,
    consecutive_no_shows = GREATEST(3, COALESCE(public.banned_phones.consecutive_no_shows, 0)),
    last_no_show_at = now(),
    last_order_no = COALESCE(EXCLUDED.last_order_no, public.banned_phones.last_order_no),
    last_reason = EXCLUDED.last_reason,
    banned_at = now(),
    banned_by_admin_id = EXCLUDED.banned_by_admin_id,
    banned_by_name = EXCLUDED.banned_by_name,
    unbanned_at = NULL,
    unbanned_by_admin_id = NULL,
    unbanned_by_name = NULL,
    unban_reason = NULL,
    updated_at = now()
  RETURNING * INTO v_rec;

  UPDATE public.customer_profiles
  SET is_blacklisted = true
  WHERE user_id IN (
    SELECT id FROM public.users WHERE public.fn_normalize_thai_phone(phone) = v_norm
  );

  INSERT INTO public.banned_phone_audit_logs (
    action, normalized_phone, display_phone, order_no, reason,
    acted_by_admin_id, acted_by_name
  ) VALUES (
    'ban', v_norm, v_rec.display_phone, v_rec.last_order_no, v_reason,
    CASE WHEN v_is_admin_mgr THEN v_me ELSE NULL END, v_actor_name
  );

  RETURN jsonb_build_object(
    'ok', true,
    'normalized_phone', v_rec.normalized_phone,
    'display_phone', v_rec.display_phone,
    'is_banned', v_rec.is_banned,
    'ban_count', v_rec.ban_count,
    'consecutive_no_shows', v_rec.consecutive_no_shows
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_ban_customer_phone(text, text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ban_customer_phone(text, text, text, bigint) TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_reset_consecutive_no_shows_on_laundry_delivery ON public.laundry_orders;
CREATE TRIGGER trg_reset_consecutive_no_shows_on_laundry_delivery
  AFTER UPDATE OF status ON public.laundry_orders
  FOR EACH ROW
  WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed')
  EXECUTE FUNCTION public.fn_trg_reset_consecutive_no_shows_on_delivery();

-- ============================================================================
-- 6. Exclusive-VAT Cash Credit Wallet Deduction & Reserve (5 functions)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_settle_cash_order_credit_trg()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_deduct numeric(12,2);
  v_cur_bal numeric(12,2);
  v_offset_amt numeric(12,2);
  v_new_balance numeric(12,2);
  v_ref text;
  v_aoff_code text;
  v_name text;
  v_phone text;
BEGIN
  IF NEW.status = 'delivered'::public.order_status
     AND OLD.status IS DISTINCT FROM 'delivered'::public.order_status
     AND NEW.rider_id IS NOT NULL THEN

    PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || NEW.rider_id::text));

    IF NEW.payment_method = 'cash'::public.payment_method THEN
      v_deduct := public.fn_required_rider_cash_credit(
        NEW.service_type,
        (CASE
          WHEN COALESCE(NEW.vat_enabled, false) AND COALESCE(NEW.vat_mode, 'exclusive') = 'exclusive'
            THEN COALESCE(NEW.subtotal, 0) + COALESCE(NEW.vat_amount, 0)
          ELSE COALESCE(NEW.subtotal, 0)
        END),
        NEW.platform_fee,
        NEW.payment_method::text
      );

      IF v_deduct > 0 THEN
        v_ref := 'cash_settle_order_' || NEW.id::text;

        IF NOT EXISTS (
          SELECT 1 FROM public.rider_wallet_transactions
          WHERE rider_id = NEW.rider_id AND external_reference = v_ref
        ) THEN
          INSERT INTO public.rider_wallet_accounts (rider_id, balance, negative_since)
          VALUES (NEW.rider_id, 0, NULL)
          ON CONFLICT (rider_id) DO NOTHING;

          UPDATE public.rider_wallet_accounts
          SET balance = ROUND(balance - v_deduct, 2),
              negative_since = CASE
                WHEN ROUND(balance - v_deduct, 2) < 0 THEN COALESCE(negative_since, now())
                ELSE NULL
              END,
              updated_at = now()
          WHERE rider_id = NEW.rider_id
          RETURNING balance INTO v_new_balance;

          INSERT INTO public.rider_wallet_transactions (
            rider_id, order_id, transaction_type, amount, balance_after,
            description, created_by, external_reference
          ) VALUES (
            NEW.rider_id,
            NEW.id,
            'cash_order_gp_debit',
            -v_deduct,
            v_new_balance,
            'หักเครดิตปิดงานเงินสด ออเดอร์ #' || COALESCE(NEW.order_no, NEW.id::text) || ' (สำรองจ่ายร้าน+ค่าระบบลูกค้า)',
            NEW.rider_id,
            v_ref
          );

          IF v_new_balance < 0 THEN
            INSERT INTO public.notifications (user_id, type, title, body, order_id)
            VALUES (
              NEW.rider_id,
              'payment'::public.notif_type,
              '⚠️ ยอดเงินสดค้างส่งคืนระบบ ฿' || to_char(ABS(v_new_balance), 'FM999,999,990.00'),
              'กรุณาโอนคืนผ่าน QR พร้อมเพย์ โยกจากกระเป๋ารายได้ หรือรับงานพร้อมเพย์เพื่อหักกลบอัตโนมัติภายใน 24 ชม. (หากเกินกำหนดระบบจะปิดรับงานชั่วคราว)',
              NEW.id
            );
          END IF;
        END IF;
      END IF;

    ELSIF NEW.payment_status = 'paid'::public.payment_status
          AND COALESCE(NEW.rider_payout, 0) > 0 THEN
      INSERT INTO public.rider_wallet_accounts (rider_id, balance, negative_since)
      VALUES (NEW.rider_id, 0, NULL)
      ON CONFLICT (rider_id) DO NOTHING;

      SELECT balance INTO v_cur_bal
      FROM public.rider_wallet_accounts
      WHERE rider_id = NEW.rider_id
      FOR UPDATE;

      IF COALESCE(v_cur_bal, 0) < 0 THEN
        v_ref := 'auto_offset_order_' || NEW.id::text;

        IF NOT EXISTS (
          SELECT 1 FROM public.rider_wallet_transactions
          WHERE rider_id = NEW.rider_id AND external_reference = v_ref
        ) THEN
          v_offset_amt := ROUND(LEAST(ABS(v_cur_bal), COALESCE(NEW.rider_payout, 0)), 2);

          IF v_offset_amt > 0 THEN
            SELECT COALESCE(NULLIF(btrim(u.full_name), ''), 'ไรเดอร์ #' || NEW.rider_id::text),
                   COALESCE(btrim(u.phone), '')
              INTO v_name, v_phone
            FROM public.users u
            WHERE u.id = NEW.rider_id;

            v_aoff_code := 'AOFF-' || NEW.id::text || '-' || to_char(now(), 'YYMMDDHH24MISS');

            INSERT INTO public.withdrawal_requests (
              request_code, requester_type, requester_id, requester_name, requester_phone,
              amount, bank_name, account_number, account_holder_name,
              status, transfer_ref, admin_note, resolved_at
            ) VALUES (
              v_aoff_code, 'rider', NEW.rider_id, COALESCE(v_name, 'ไรเดอร์ #' || NEW.rider_id::text), COALESCE(v_phone, ''),
              v_offset_amt, 'หักกลบยอดค้างส่งเครดิตอัตโนมัติ (Auto-Offset)', 'CREDIT-' || NEW.rider_id::text,
              COALESCE(v_name, 'ไรเดอร์ #' || NEW.rider_id::text),
              'completed', v_aoff_code, 'หักกลบจากค่ารอบงานพร้อมเพย์ #' || COALESCE(NEW.order_no, NEW.id::text), now()
            );

            UPDATE public.rider_wallet_accounts
            SET balance = ROUND(balance + v_offset_amt, 2),
                negative_since = CASE
                  WHEN ROUND(balance + v_offset_amt, 2) >= 0 THEN NULL
                  ELSE negative_since
                END,
                updated_at = now()
            WHERE rider_id = NEW.rider_id
            RETURNING balance INTO v_new_balance;

            INSERT INTO public.rider_wallet_transactions (
              rider_id, order_id, transaction_type, amount, balance_after,
              description, created_by, external_reference
            ) VALUES (
              NEW.rider_id,
              NEW.id,
              'earnings_auto_offset',
              v_offset_amt,
              v_new_balance,
              'หักกลบยอดค้างส่งอัตโนมัติจากค่ารอบงานพร้อมเพย์ #' || COALESCE(NEW.order_no, NEW.id::text),
              NEW.rider_id,
              v_ref
            );

            INSERT INTO public.notifications (user_id, type, title, body, order_id)
            VALUES (
              NEW.rider_id,
              'payment'::public.notif_type,
              CASE
                WHEN v_new_balance >= 0 THEN '✅ หักกลบยอดค้างส่งครบแล้ว!'
                ELSE '🔄 หักกลบยอดค้างส่งอัตโนมัติ +฿' || to_char(v_offset_amt, 'FM999,999,990.00')
              END,
              CASE
                WHEN v_new_balance >= 0 THEN
                  'ระบบหักกลบค่ารอบงาน #' || COALESCE(NEW.order_no, NEW.id::text) || ' จำนวน ฿' || to_char(v_offset_amt, 'FM999,999,990.00') || ' เรียบร้อยแล้ว เครดิตคงเหลือ ฿' || to_char(v_new_balance, 'FM999,999,990.00')
                ELSE
                  'ระบบหักกลบค่ารอบงาน #' || COALESCE(NEW.order_no, NEW.id::text) || ' จำนวน ฿' || to_char(v_offset_amt, 'FM999,999,990.00') || ' คงเหลือค้างส่ง ฿' || to_char(ABS(v_new_balance), 'FM999,999,990.00')
              END,
              NEW.id
            );
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_settle_cash_order_credit_trg() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_settle_cash_order_credit_trg() TO service_role;

CREATE OR REPLACE FUNCTION public.fn_rider_credit_policy(p_rider_id bigint)
RETURNS TABLE(balance numeric, negative_limit numeric, active_cash_reserved numeric, effective_available_credit numeric, debt_amount numeric, negative_since timestamp with time zone, debt_overdue_at timestamp with time zone, is_debt_overdue boolean, is_cash_blocked boolean, lock_hours integer, completed_jobs integer, is_custom_limit boolean, default_negative_limit numeric, trusted_negative_limit numeric, trusted_min_jobs integer)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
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
        (CASE
          WHEN COALESCE(o.vat_enabled, false) AND COALESCE(o.vat_mode, 'exclusive') = 'exclusive'
            THEN COALESCE(o.subtotal, 0) + COALESCE(o.vat_amount, 0)
          ELSE COALESCE(o.subtotal, 0)
        END),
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

REVOKE ALL ON FUNCTION public.fn_rider_credit_policy(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_credit_policy(bigint) TO service_role;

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

  -- Strict Self-Dealing Block (prevents rider bonus / coin farming)
  IF v_o.customer_id = v_me OR v_o.merchant_id = v_me THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้กดรับออเดอร์ของบัญชีตนเอง' USING ERRCODE = '42501';
  END IF;

  v_svc := COALESCE(v_o.service_type, 'food');

  IF v_o.rider_id IS NOT NULL OR NOT (
       (v_svc = 'food' AND COALESCE(v_o.delivery_mode, 'delivery') = 'delivery'
         AND v_o.status IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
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

  IF v_o.bundle_group_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('bundle_accept:' || v_o.bundle_group_id));

    IF EXISTS (
      SELECT 1 FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND (bo.customer_id = v_me OR bo.merchant_id = v_me)
    ) THEN
      RAISE EXCEPTION 'ไม่อนุญาตให้กดรับงานพ่วงที่มีบัญชีตนเองเกี่ยวข้อง' USING ERRCODE = '42501';
    END IF;

    -- Prevent premature rider_assigned overwrite while any surviving shop is still placed/pending_payment!
    IF EXISTS (
      SELECT 1 FROM public.orders bo
      WHERE bo.bundle_group_id = v_o.bundle_group_id
        AND bo.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status)
    ) THEN
      RAISE EXCEPTION 'ชุดงานสั่งพ่วงนี้กำลังรอร้านค้าที่เหลือกดยืนยันรับออเดอร์ กรุณารอสักครู่'
        USING ERRCODE = '23514';
    END IF;

    SELECT
      COUNT(*)::int,
      COALESCE(SUM(public.fn_required_rider_cash_credit(
        bo.service_type,
        (CASE
          WHEN COALESCE(bo.vat_enabled, false) AND COALESCE(bo.vat_mode, 'exclusive') = 'exclusive'
            THEN COALESCE(bo.subtotal, 0) + COALESCE(bo.vat_amount, 0)
          ELSE COALESCE(bo.subtotal, 0)
        END),
        bo.platform_fee,
        bo.payment_method::text
      )), 0)::numeric(12,2)
      INTO v_bundle_cnt, v_required_credit
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.rider_id IS NULL
      AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status, 'delivered'::public.order_status);
  ELSE
    v_bundle_cnt := 1;
    v_required_credit := public.fn_required_rider_cash_credit(
      v_o.service_type,
      (CASE
        WHEN COALESCE(v_o.vat_enabled, false) AND COALESCE(v_o.vat_mode, 'exclusive') = 'exclusive'
          THEN COALESCE(v_o.subtotal, 0) + COALESCE(v_o.vat_amount, 0)
        ELSE COALESCE(v_o.subtotal, 0)
      END),
      v_o.platform_fee,
      v_o.payment_method::text
    );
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

  UPDATE public.orders
  SET rider_id = v_me,
      status = 'rider_assigned'::public.order_status,
      rider_wave2_notified = true
  WHERE id = p_order_id
    AND status IN ('placed'::public.order_status, 'merchant_accepted'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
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

CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs_v2()
RETURNS TABLE(id bigint, order_no character varying, shop_name character varying, shop_address text, shop_lat numeric, shop_lng numeric, drop_zone text, distance_km numeric, rider_payout numeric, total_amount numeric, payment_method character varying, item_count integer, ready_at timestamp with time zone, subtotal numeric, platform_fee numeric, service_type character varying, vehicle_type character varying, required_credit numeric, can_accept_now boolean, shortfall_amount numeric, rider_to_shop_km numeric, dispatch_wave integer, wave2_opens_at timestamp with time zone)
LANGUAGE sql
STABLE SECURITY DEFINER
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
        public.fn_required_rider_cash_credit(
          bo.service_type,
          (CASE
            WHEN COALESCE(bo.vat_enabled, false) AND COALESCE(bo.vat_mode, 'exclusive') = 'exclusive'
              THEN COALESCE(bo.subtotal, 0) + COALESCE(bo.vat_amount, 0)
            ELSE COALESCE(bo.subtotal, 0)
          END),
          bo.platform_fee,
          bo.payment_method::text
        )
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
      (
        (b_agg.sum_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= b_agg.sum_req_credit)
        AND (
          public.fn_rider_total_active_workload(rider_user.id)
          + CASE WHEN b_agg.shop_cnt >= 3 THEN 3 ELSE GREATEST(1, b_agg.shop_cnt) END
        ) <= 3
      ) AS can_accept,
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
      OR (
        NOT EXISTS (
          SELECT 1 FROM public.orders bo_wait
          WHERE bo_wait.bundle_group_id = o.bundle_group_id
            AND (
              bo_wait.status IN ('pending_payment'::public.order_status, 'placed'::public.order_status)
              OR bo_wait.customer_id = rider_user.id
              OR bo_wait.merchant_id = rider_user.id
            )
        )
        AND o.id = (
          SELECT bo2.id
          FROM public.orders bo2
          WHERE bo2.bundle_group_id = o.bundle_group_id
            AND bo2.rider_id IS NULL
            AND bo2.status IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
          ORDER BY COALESCE(bo2.bundle_sequence, 1) ASC, bo2.id ASC
          LIMIT 1
        )
      )
    )
    AND public.fn_order_required_vehicle(o.service_type, o.vehicle_type) = public.fn_rider_active_vehicle(rider_user.id)
    AND (
      (COALESCE(o.service_type, 'food') = 'food'
        AND COALESCE(o.delivery_mode, 'delivery') = 'delivery'
        AND o.status IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status, 'ready_for_pickup'::public.order_status))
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

CREATE OR REPLACE FUNCTION public.fn_dispatch_order_smart_wave(
  p_order_id bigint,
  p_exclude_rider_id bigint DEFAULT NULL::bigint,
  p_is_ready_alert boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_shop_name text := NULL;
  v_shop_lat numeric := NULL;
  v_shop_lng numeric := NULL;
  v_shop_zone_id bigint := NULL;
  v_shop_addr text := '';
  v_origin_lat numeric;
  v_origin_lng numeric;
  v_origin_addr text;
  v_order_no text;
  v_service text;
  v_req_vehicle text;
  v_req_credit numeric(12,2) := 0;
  v_bundle_slots integer := 1;
  v_display_payout numeric(12,2) := 0;
  v_job_title text;
  v_job_body text;
  v_wave1_ids bigint[] := '{}'::bigint[];
  v_notified_cnt integer := 0;
  v_rec record;
BEGIN
  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND OR v_o.rider_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_unassigned');
  END IF;

  IF v_o.merchant_id IS NOT NULL THEN
    SELECT mp.shop_name, mp.lat, mp.lng, mp.zone_id, COALESCE(mp.address_text, '')
      INTO v_shop_name, v_shop_lat, v_shop_lng, v_shop_zone_id, v_shop_addr
    FROM public.merchant_profiles mp
    WHERE mp.user_id = v_o.merchant_id
    LIMIT 1;
  END IF;

  v_origin_lat := COALESCE(v_o.pickup_lat, v_shop_lat);
  v_origin_lng := COALESCE(v_o.pickup_lng, v_shop_lng);
  v_origin_addr := COALESCE(NULLIF(btrim(v_shop_addr), ''), v_o.pickup_address, '');
  v_order_no := COALESCE(v_o.order_no, '#' || v_o.id::text);
  v_service := lower(COALESCE(v_o.service_type, 'food'));
  v_req_vehicle := public.fn_order_required_vehicle(v_service, v_o.vehicle_type);

  IF v_o.bundle_group_id IS NOT NULL THEN
    SELECT
      GREATEST(1, COUNT(*)::int),
      COALESCE(SUM(public.fn_required_rider_cash_credit(
        lower(COALESCE(bo.service_type, 'food')),
        (CASE
          WHEN COALESCE(bo.vat_enabled, false) AND COALESCE(bo.vat_mode, 'exclusive') = 'exclusive'
            THEN COALESCE(bo.subtotal, 0) + COALESCE(bo.vat_amount, 0)
          ELSE COALESCE(bo.subtotal, 0)
        END),
        bo.platform_fee,
        bo.payment_method::text
      )), 0)::numeric(12,2),
      COALESCE(SUM(COALESCE(bo.rider_payout, 0)), COALESCE(v_o.rider_payout, 15))::numeric(12,2)
    INTO v_bundle_slots, v_req_credit, v_display_payout
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status);
  ELSE
    v_bundle_slots := 1;
    v_req_credit := public.fn_required_rider_cash_credit(
      v_service,
      (CASE
        WHEN COALESCE(v_o.vat_enabled, false) AND COALESCE(v_o.vat_mode, 'exclusive') = 'exclusive'
          THEN COALESCE(v_o.subtotal, 0) + COALESCE(v_o.vat_amount, 0)
        ELSE COALESCE(v_o.subtotal, 0)
      END),
      v_o.platform_fee,
      v_o.payment_method::text
    );
    v_display_payout := COALESCE(v_o.rider_payout, 15);
  END IF;

  IF p_is_ready_alert THEN
    v_job_title := CASE WHEN v_bundle_slots >= 2 THEN '🍽️ งานสั่งพ่วง (' || v_bundle_slots::text || ' ร้าน) พร้อมรับ!' ELSE '🍽️ อาหารทำเสร็จแล้ว พร้อมรับทันที!' END;
    v_job_body := 'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
      ' พร้อมรับแล้ว ค่ารอบ ฿' || v_display_payout::text;
  ELSIF v_service = 'ride' THEN
    v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚗 มีงานเรียกรถยนต์ใหม่!' ELSE '🛵 มีงานเรียกรถมอเตอร์ไซค์ใหม่!' END;
    v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_o.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
  ELSIF v_service IN ('mart', 'parcel', 'express') THEN
    v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚚 มีงานส่งของ/พัสดุ (รถยนต์) ใหม่!' ELSE '📦 มีงานฝากซื้อ/ส่งพัสดุใหม่!' END;
    v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(v_o.rider_payout, 20)::text || ' กดเปิดรับงานได้ทันที';
  ELSIF v_bundle_slots >= 2 THEN
    v_job_title := '🛍️ มีงานสั่งพ่วง ' || v_bundle_slots::text || ' ร้าน (โบนัส +฿1)!';
    v_job_body := 'เริ่มที่ ' || COALESCE(NULLIF(btrim(v_shop_name), ''), v_order_no) ||
      ' ค่ารอบรวม ฿' || v_display_payout::text;
  ELSE
    v_job_title := '🍔 ออเดอดำริมาแล้วนะครับ!';
    v_job_body := 'งานส่งอาหาร ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
      ' ค่ารอบ ฿' || v_display_payout::text;
  END IF;

  IF p_is_ready_alert
     AND p_exclude_rider_id IS NULL
     AND v_o.rider_wave2_at IS NOT NULL
     AND now() >= v_o.rider_wave2_at THEN
    UPDATE public.orders
    SET rider_wave2_notified = true
    WHERE (v_o.bundle_group_id IS NOT NULL AND bundle_group_id = v_o.bundle_group_id AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status))
       OR id = v_o.id;

    FOR v_rec IN
      SELECT
        u.id AS rider_uid,
        CASE
          WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
            THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
          ELSE NULL
        END AS dist_km,
        public.fn_rider_total_active_workload(u.id) AS active_load
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND u.id IS DISTINCT FROM v_o.customer_id
        AND u.id IS DISTINCT FROM v_o.merchant_id
        AND (
          v_o.bundle_group_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM public.orders bo
            WHERE bo.bundle_group_id = v_o.bundle_group_id
              AND bo.merchant_id = u.id
          )
        )
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND (
          CASE
            WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
            ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
          END
        )
        AND COALESCE(pol.is_debt_overdue, false) = false
        AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
        AND public.fn_is_rider_in_local_district_wave2(
          v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
          rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
        )
      ORDER BY dist_km ASC NULLS LAST, active_load ASC, u.id ASC
      LIMIT 30
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rec.rider_uid,
        'order'::public.notif_type,
        v_job_title,
        v_job_body,
        v_o.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'dispatch_wave', 2,
          'order_id', v_o.id,
          'order_no', v_o.order_no,
          'bundle_group_id', v_o.bundle_group_id,
          'bundle_shop_count', v_bundle_slots,
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_display_payout,
          'distance_km', v_o.distance_km,
          'rider_to_shop_km', v_rec.dist_km,
          'payment_method', v_o.payment_method::text,
          'subtotal', v_o.subtotal,
          'platform_fee', COALESCE(v_o.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
      v_notified_cnt := v_notified_cnt + 1;
    END LOOP;

    RETURN jsonb_build_object('ok', true, 'wave', 2, 'notified', v_notified_cnt);
  END IF;

  IF v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL THEN
    FOR v_rec IN
      SELECT
        u.id AS rider_uid,
        public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng) AS dist_km,
        public.fn_rider_total_active_workload(u.id) AS active_load
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND (p_exclude_rider_id IS NULL OR u.id <> p_exclude_rider_id)
        AND u.id IS DISTINCT FROM v_o.customer_id
        AND u.id IS DISTINCT FROM v_o.merchant_id
        AND (
          v_o.bundle_group_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM public.orders bo
            WHERE bo.bundle_group_id = v_o.bundle_group_id
              AND bo.merchant_id = u.id
          )
        )
        AND rp.last_lat IS NOT NULL
        AND rp.last_lng IS NOT NULL
        AND rp.last_location_at IS NOT NULL
        AND rp.last_location_at >= now() - interval '15 minutes'
        AND rp.last_lat BETWEEN (v_origin_lat - 0.035) AND (v_origin_lat + 0.035)
        AND rp.last_lng BETWEEN (v_origin_lng - 0.035) AND (v_origin_lng + 0.035)
        AND public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng) <= 3.0
        AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
        AND (
          CASE
            WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
            ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
          END
        )
        AND COALESCE(pol.is_debt_overdue, false) = false
        AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
      ORDER BY dist_km ASC, active_load ASC, u.id ASC
      LIMIT 5
    LOOP
      v_wave1_ids := array_append(v_wave1_ids, v_rec.rider_uid);
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rec.rider_uid,
        'order'::public.notif_type,
        '⚡ ' || v_job_title,
        'สิทธิ์ใกล้ร้าน (' || COALESCE(v_rec.dist_km::text, '0') || ' กม.) • ' || v_job_body,
        v_o.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'dispatch_wave', 1,
          'wave_window_sec', 20,
          'order_id', v_o.id,
          'order_no', v_o.order_no,
          'bundle_group_id', v_o.bundle_group_id,
          'bundle_shop_count', v_bundle_slots,
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', v_display_payout,
          'distance_km', v_o.distance_km,
          'rider_to_shop_km', v_rec.dist_km,
          'payment_method', v_o.payment_method::text,
          'subtotal', v_o.subtotal,
          'platform_fee', COALESCE(v_o.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
      v_notified_cnt := v_notified_cnt + 1;
    END LOOP;
  END IF;

  IF COALESCE(cardinality(v_wave1_ids), 0) > 0 THEN
    UPDATE public.orders
    SET rider_wave1_started_at = now(),
        rider_wave2_at = now() + interval '20 seconds',
        rider_wave2_notified = false,
        rider_wave1_rider_ids = v_wave1_ids
    WHERE (v_o.bundle_group_id IS NOT NULL AND bundle_group_id = v_o.bundle_group_id AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status))
       OR id = v_o.id;

    RETURN jsonb_build_object(
      'ok', true,
      'wave', 1,
      'wave1_riders', v_wave1_ids,
      'notified', v_notified_cnt
    );
  END IF;

  UPDATE public.orders
  SET rider_wave1_started_at = now(),
      rider_wave2_at = now(),
      rider_wave2_notified = true,
      rider_wave1_rider_ids = '{}'::bigint[]
  WHERE (v_o.bundle_group_id IS NOT NULL AND bundle_group_id = v_o.bundle_group_id AND status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status))
     OR id = v_o.id;

  FOR v_rec IN
    SELECT
      u.id AS rider_uid,
      CASE
        WHEN v_origin_lat IS NOT NULL AND v_origin_lng IS NOT NULL AND rp.last_lat IS NOT NULL AND rp.last_lng IS NOT NULL
          THEN public.fn_distance_km(v_origin_lat, v_origin_lng, rp.last_lat, rp.last_lng)
        ELSE NULL
      END AS dist_km,
      public.fn_rider_total_active_workload(u.id) AS active_load
    FROM public.users u
    JOIN public.rider_profiles rp ON rp.user_id = u.id
    CROSS JOIN LATERAL public.fn_rider_credit_policy(u.id) pol
    WHERE u.role = 'rider'::public.user_role
      AND u.status = 'active'::public.user_status
      AND rp.is_verified = true
      AND rp.is_online = true
      AND (p_exclude_rider_id IS NULL OR u.id <> p_exclude_rider_id)
      AND u.id IS DISTINCT FROM v_o.customer_id
      AND u.id IS DISTINCT FROM v_o.merchant_id
      AND (
        v_o.bundle_group_id IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.orders bo
          WHERE bo.bundle_group_id = v_o.bundle_group_id
            AND bo.merchant_id = u.id
        )
      )
      AND public.fn_rider_active_vehicle(u.id) = v_req_vehicle
      AND (
        CASE
          WHEN v_bundle_slots >= 3 THEN public.fn_rider_total_active_workload(u.id) = 0
          ELSE public.fn_rider_total_active_workload(u.id) + v_bundle_slots <= 3
        END
      )
      AND COALESCE(pol.is_debt_overdue, false) = false
      AND (v_req_credit <= 0 OR COALESCE(pol.effective_available_credit, 0) >= v_req_credit)
      AND public.fn_is_rider_in_local_district_wave2(
        v_origin_lat, v_origin_lng, v_shop_zone_id, v_origin_addr,
        rp.last_lat, rp.last_lng, rp.last_location_at, rp.zone_id, rp.zone
      )
    ORDER BY dist_km ASC NULLS LAST, active_load ASC, u.id ASC
    LIMIT 30
  LOOP
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_rec.rider_uid,
      'order'::public.notif_type,
      v_job_title,
      v_job_body,
      v_o.id,
      jsonb_build_object(
        'event', 'rider_new_job',
        'dispatch_wave', 2,
        'order_id', v_o.id,
        'order_no', v_o.order_no,
        'bundle_group_id', v_o.bundle_group_id,
        'bundle_shop_count', v_bundle_slots,
        'service_type', v_service,
        'vehicle_type', v_req_vehicle,
        'shop_name', COALESCE(v_shop_name, ''),
        'rider_payout', v_display_payout,
        'distance_km', v_o.distance_km,
        'rider_to_shop_km', v_rec.dist_km,
        'payment_method', v_o.payment_method::text,
        'subtotal', v_o.subtotal,
        'platform_fee', COALESCE(v_o.platform_fee, 2),
        'channel_id', 'dumri-orders-alert-v2',
        'target_app_variant', 'rider'
      )
    );
    v_notified_cnt := v_notified_cnt + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'wave', 2, 'notified', v_notified_cnt);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_dispatch_order_smart_wave(bigint, bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_dispatch_order_smart_wave(bigint, bigint, boolean) TO service_role;

-- ============================================================================
-- 7. fn_admin_cancel_order & fn_expire_stale_pending_payment_orders
--    (Restore menu stock + Rebalance multi-shop bundle)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_admin_cancel_order(p_order_id bigint, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('orders.cancel');
  v_o public.orders%ROWTYPE;
  v_items jsonb := '[]'::jsonb;
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิก 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.status IN ('delivered'::public.order_status, 'cancelled'::public.order_status) THEN
    RAISE EXCEPTION 'ออเดอร์ส่งสำเร็จหรือถูกยกเลิกแล้ว ไม่สามารถยกเลิกซ้ำได้';
  END IF;
  IF v_o.payment_status = 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์ชำระเงินแล้ว ห้ามยกเลิกโดยตรง ต้องมีขั้นตอนคืนเงินที่ตรวจสอบได้ก่อน';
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

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)),
    '[]'::jsonb
  )
  INTO v_items
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND oi.item_id IS NOT NULL AND oi.quantity > 0;

  IF jsonb_array_length(v_items) > 0 THEN
    PERFORM public.fn_restore_menu_item_stock(v_items);
  END IF;

  IF v_o.bundle_group_id IS NOT NULL THEN
    PERFORM public.fn_rebalance_bundle_on_suborder_cancel(
      v_o.bundle_group_id,
      p_order_id,
      'ยกเลิกโดยผู้ดูแลระบบ: ' || v_reason
    );
  END IF;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  SELECT uid, 'ออเดอร์ถูกยกเลิกโดยผู้ดูแลระบบ', 'เหตุผล: ' || v_reason, p_order_id
  FROM unnest(ARRAY[v_o.customer_id, v_o.merchant_id, v_o.rider_id]) AS uid
  WHERE uid IS NOT NULL;

  PERFORM public.fn_log('CANCEL_ORDER', 'order', p_order_id, COALESCE(v_o.order_no, p_order_id::text) || ' : ' || v_reason);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_cancel_order(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_cancel_order(bigint, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_expire_stale_pending_payment_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_ord record;
  v_items jsonb;
  v_expired_count integer := 0;
BEGIN
  FOR v_ord IN
    SELECT o.id, o.bundle_group_id
    FROM public.orders o
    WHERE o.status = 'pending_payment'::public.order_status
      AND o.payment_status = 'unpaid'::public.payment_status
      AND o.placed_at < now() - interval '20 minutes'
      AND NOT EXISTS (
        SELECT 1 FROM public.payments p
        WHERE p.order_id = o.id AND p.status IN ('pending', 'paid')
      )
    ORDER BY o.placed_at ASC
    LIMIT 50
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET status = 'cancelled'::public.order_status,
        cancelled_at = now(),
        cancel_reason = 'หมดเวลาชำระเงินอัตโนมัติ (เกิน 20 นาที)'
    WHERE id = v_ord.id
      AND status = 'pending_payment'::public.order_status;

    IF FOUND THEN
      SELECT COALESCE(
        jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)),
        '[]'::jsonb
      )
      INTO v_items
      FROM public.order_items oi
      WHERE oi.order_id = v_ord.id AND oi.item_id IS NOT NULL AND oi.quantity > 0;

      IF jsonb_array_length(v_items) > 0 THEN
        PERFORM public.fn_restore_menu_item_stock(v_items);
      END IF;

      IF v_ord.bundle_group_id IS NOT NULL THEN
        PERFORM public.fn_rebalance_bundle_on_suborder_cancel(
          v_ord.bundle_group_id,
          v_ord.id,
          'หมดเวลาชำระเงินอัตโนมัติ (เกิน 20 นาที)'
        );
      END IF;

      v_expired_count := v_expired_count + 1;
    END IF;
  END LOOP;

  RETURN v_expired_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_expire_stale_pending_payment_orders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_expire_stale_pending_payment_orders() TO service_role;

-- ============================================================================
-- 8. fn_rider_set_status (Fixed GP override before status='delivered'),
--    fn_laundry_rider_accept_leg (per-rider advisory lock),
--    & Explicit REVOKE ALL ... FROM PUBLIC, anon hygiene on 7 functions
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_rider_set_status(
  p_order_id bigint,
  p_new order_status,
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
  v_gp numeric;
  v_gp_base numeric;
  v_merchant_gross numeric;
  v_gp_amt numeric;
  v_should_recalc_gp boolean;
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

      v_should_recalc_gp := (v_sib.merchant_id IS NOT NULL AND NOT COALESCE(v_sib.gp_excluded, false) AND COALESCE(v_sib.subtotal, 0) > 0);
      IF v_should_recalc_gp THEN
        -- Compute GP rate BEFORE marking delivered so fixed gp_tier_id override & exact monthly seq apply
        v_gp := COALESCE(public.fn_get_merchant_monthly_gp_rate(v_sib.merchant_id, now()), 3.00);
        v_gp_base := COALESCE(v_sib.pre_vat_subtotal, v_sib.subtotal, 0);
        v_merchant_gross := CASE
          WHEN COALESCE(v_sib.vat_enabled, false) AND COALESCE(v_sib.vat_mode, 'exclusive') = 'exclusive'
            THEN COALESCE(v_sib.subtotal, 0) + COALESCE(v_sib.vat_amount, 0)
          ELSE COALESCE(v_sib.subtotal, 0)
        END;
        v_gp_amt := ROUND(v_gp_base * v_gp / 100.0, 2);
      END IF;

      UPDATE public.orders
      SET status = 'delivered'::public.order_status,
          delivered_at = now(),
          delivery_photo_url = COALESCE(v_photo_url, delivery_photo_url),
          payment_status = CASE WHEN payment_method = 'cash'::public.payment_method THEN 'paid'::public.payment_status ELSE payment_status END,
          gp_percent = CASE WHEN v_should_recalc_gp THEN v_gp ELSE gp_percent END,
          gp_amount = CASE WHEN v_should_recalc_gp THEN v_gp_amt ELSE gp_amount END,
          merchant_payout = CASE WHEN v_should_recalc_gp THEN GREATEST(0, ROUND(v_merchant_gross - v_gp_amt - COALESCE(merchant_platform_fee, 0), 2)) ELSE merchant_payout END
      WHERE id = v_sib.id;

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

  v_should_recalc_gp := false;
  IF p_new = 'delivered' THEN
    PERFORM pg_advisory_xact_lock(hashtext('merchant_gp:' || COALESCE(v_o.merchant_id, 0)::text));
    v_should_recalc_gp := (v_o.merchant_id IS NOT NULL AND NOT COALESCE(v_o.gp_excluded, false) AND COALESCE(v_o.subtotal, 0) > 0);
    IF v_should_recalc_gp THEN
      -- Compute GP rate BEFORE marking delivered so fixed gp_tier_id override & exact monthly seq apply
      v_gp := COALESCE(public.fn_get_merchant_monthly_gp_rate(v_o.merchant_id, now()), 3.00);
      v_gp_base := COALESCE(v_o.pre_vat_subtotal, v_o.subtotal, 0);
      v_merchant_gross := CASE
        WHEN COALESCE(v_o.vat_enabled, false) AND COALESCE(v_o.vat_mode, 'exclusive') = 'exclusive'
          THEN COALESCE(v_o.subtotal, 0) + COALESCE(v_o.vat_amount, 0)
        ELSE COALESCE(v_o.subtotal, 0)
      END;
      v_gp_amt := ROUND(v_gp_base * v_gp / 100.0, 2);
    END IF;
  END IF;

  UPDATE public.orders
  SET status = p_new,
      picked_up_at = CASE WHEN p_new IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN COALESCE(picked_up_at, now()) ELSE picked_up_at END,
      delivered_at = CASE WHEN p_new = 'delivered'::public.order_status THEN now() ELSE delivered_at END,
      pickup_photo_url = CASE WHEN p_new IN ('picked_up'::public.order_status, 'delivering'::public.order_status) AND v_photo_url IS NOT NULL THEN v_photo_url ELSE pickup_photo_url END,
      delivery_photo_url = CASE WHEN p_new = 'delivered'::public.order_status AND v_photo_url IS NOT NULL THEN v_photo_url ELSE delivery_photo_url END,
      payment_status = CASE WHEN p_new = 'delivered'::public.order_status AND payment_method = 'cash'::public.payment_method THEN 'paid'::public.payment_status ELSE payment_status END,
      gp_percent = CASE WHEN v_should_recalc_gp THEN v_gp ELSE gp_percent END,
      gp_amount = CASE WHEN v_should_recalc_gp THEN v_gp_amt ELSE gp_amount END,
      merchant_payout = CASE WHEN v_should_recalc_gp THEN GREATEST(0, ROUND(v_merchant_gross - v_gp_amt - COALESCE(merchant_platform_fee, 0), 2)) ELSE merchant_payout END
  WHERE id = p_order_id;

  IF p_new = 'delivered' THEN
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

CREATE OR REPLACE FUNCTION public.fn_laundry_rider_accept_leg(p_order_id bigint, p_leg text)
RETURNS laundry_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_total_busy integer := 0;
  v_active_vehicle text;
  v_lo public.laundry_orders%ROWTYPE;
  v_weight_kg numeric := 0;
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
  IF p_leg NOT IN ('leg1', 'leg2') THEN RAISE EXCEPTION 'ระบุขาจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023'; END IF;

  -- Serialize concurrent food/laundry accepts per rider so workload cap (3/3) cannot race
  PERFORM pg_advisory_xact_lock(hashtext('rider_accept:' || v_uid::text));

  v_total_busy := public.fn_rider_total_active_workload(v_uid);
  IF v_total_busy >= 3 THEN
    RAISE EXCEPTION 'คิวงานของคุณเต็ม 3/3 งานแล้ว กรุณาปิดงานปัจจุบันก่อนรับงานใหม่' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_lo FROM public.laundry_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์ซักผ้า #% ในระบบ', p_order_id; END IF;

  IF v_lo.customer_id = v_uid OR v_lo.merchant_id = v_uid THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้กดรับงานซัก-อบผ้าของบัญชีตนเอง' USING ERRCODE = '42501';
  END IF;

  v_active_vehicle := COALESCE(public.fn_rider_active_vehicle(v_uid), 'motorcycle');
  v_weight_kg := COALESCE(v_lo.actual_weight_kg, v_lo.estimated_weight_kg, 0);
  -- Allow car mode specifically for overweight laundry (> 20 kg), while standard <= 20 kg uses motorcycle
  IF v_active_vehicle <> 'motorcycle' AND NOT (v_active_vehicle = 'car' AND v_weight_kg > 20) THEN
    RAISE EXCEPTION 'งานรับ-ส่งผ้าน้ำหนักปกติ (≤ 20 กก.) ใช้รถมอเตอร์ไซค์ กรุณาสลับเป็นโหมดมอเตอร์ไซค์ก่อนรับงาน' USING ERRCODE = '42501';
  END IF;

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

REVOKE ALL ON FUNCTION public.fn_laundry_rider_accept_leg(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_laundry_rider_accept_leg(bigint, text) TO authenticated, service_role;

-- Explicit REVOKE hygiene on 7 existing functions
REVOKE ALL ON FUNCTION public.fn_update_my_profile(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_update_my_profile(text, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_register_profile(character varying, character varying, public.user_role, character varying) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_register_profile(character varying, character varying, public.user_role, character varying) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_submit_review(bigint, smallint, text, smallint, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_submit_review(bigint, smallint, text, smallint, text, text[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_get_owner_bank_config() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_owner_bank_config() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_is_trusted_media_url(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_is_trusted_media_url(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_delivery_fee(numeric, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_delivery_fee(numeric, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.trg_guard_merchant_privileged_columns() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trg_guard_merchant_privileged_columns() TO service_role;
