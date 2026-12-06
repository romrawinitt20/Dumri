-- ============================================================================
-- Migration: 20261202073500_playstore_security_hardening
-- Purpose  : Play Store Launch Security Hardening (Zero-Trust DB, RLS, RPCs)
--   1. Lock fn_clear_login_lock, fn_deduct_menu_item_stock, fn_restore_menu_item_stock,
--      and legacy fn_auth_login (v1) from PUBLIC/anon/authenticated
--   2. Integrate atomic stock deduction & restoration inside order lifecycle RPCs
--      (fn_place_food_order_v2, fn_cancel_order_by_customer, fn_merchant_set_order_status)
--   3. Restore customer_profiles.is_blacklisted guard in fn_place_food_order_v2 &
--      fn_place_service_order, and cap p_distance_km in fn_place_service_order
--   4. Expand privileged-column triggers on merchant_profiles, rider_profiles,
--      customer_profiles, and users to BEFORE INSERT OR UPDATE (and DELETE on users)
--      + block DELETE on customer_profiles
--   5. Close Sub-Admin direct-write RLS escalation (users, payments, menu_items,
--      compliance/coin tables, storage.objects) & make merchant_staff_audit_logs append-only
--   6. Add atomic PostgreSQL RPCs (service_role only) for rider credit top-up approval
--      and T+1 earnings-to-credit transfer (closing TOCTOU race conditions)
--   7. Harden fn_verify_merchant_staff_permission, fn_check_phone_status,
--      fn_get_merchant_monthly_gp_rate, and fn_required_rider_cash_credit search_path
--   8. Protect merchant bank_account / report_email PII via fn_list_public_merchants
--      and fn_get_public_merchant + owner/admin-only SELECT on merchant_profiles
--   9. Revoke anon EXECUTE across all non-pre-auth SECURITY DEFINER functions
--  10. Lock storage bucket 'avatars' size (5MB) & image MIME allowlist, and scope
--      POS/printer RLS policies strictly to authenticated
-- ============================================================================

-- 1. Fix mutable search_path on fn_required_rider_cash_credit (lint 0011)
ALTER FUNCTION public.fn_required_rider_cash_credit(text, numeric, numeric, text)
  SET search_path = pg_catalog, public;

-- 2. Harden fn_clear_login_lock (service_role or owner only)
CREATE OR REPLACE FUNCTION public.fn_clear_login_lock(p_identifier text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'service_role') AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: owner admin required' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.auth_login_attempts WHERE identifier = lower(btrim(COALESCE(p_identifier, '')));
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_clear_login_lock(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_clear_login_lock(text) TO service_role;

-- 3. Revoke direct client access to stock mutation RPCs & legacy v1 login & phone enumeration
REVOKE ALL ON FUNCTION public.fn_deduct_menu_item_stock(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_deduct_menu_item_stock(jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.fn_restore_menu_item_stock(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_restore_menu_item_stock(jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.fn_auth_login(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_auth_login(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.fn_phone_exists(character varying) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_phone_exists(character varying) TO authenticated, service_role;

-- 4. Update fn_place_food_order_v2: enforce customer role + blacklist check + atomic stock deduction
CREATE OR REPLACE FUNCTION public.fn_place_food_order_v2(
  p_merchant_id bigint,
  p_address_id bigint,
  p_items jsonb,
  p_payment_method public.payment_method,
  p_note text DEFAULT NULL::text,
  p_delivery_mode text DEFAULT 'delivery'::text,
  p_drop_lat numeric DEFAULT NULL::numeric,
  p_drop_lng numeric DEFAULT NULL::numeric,
  p_drop_address text DEFAULT NULL::text,
  p_drop_detail text DEFAULT NULL::text,
  p_contact_phone text DEFAULT NULL::text
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_cust BIGINT := public.fn_uid();
  v_user_phone TEXT;
  v_user_role public.user_role;
  v_is_blacklisted BOOLEAN := false;
  v_norm_user_phone TEXT;
  v_norm_addr_phone TEXT;
  v_ban public.banned_phones%ROWTYPE;
  v_has_delivered BOOLEAN := false;
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_is_pickup BOOLEAN := (lower(COALESCE(p_delivery_mode, 'delivery')) = 'pickup');
  v_drop_lat NUMERIC;
  v_drop_lng NUMERIC;
  v_drop_addr TEXT;
  v_drop_detail TEXT;
  v_contact_phone TEXT;
  v_dist NUMERIC := 0;
  v_fee INTEGER := 0;
  v_sub NUMERIC;
  v_pre_vat NUMERIC;
  v_vat_amt NUMERIC := 0;
  v_food_total NUMERIC;
  v_pf INTEGER;
  v_gp NUMERIC;
  v_gp_amt NUMERIC;
  v_ver INTEGER;
  v_total NUMERIC;
  v_status public.order_status;
  v_order_id BIGINT;
  v_oi_id BIGINT;
  it JSONB;
  v_price NUMERIC;
  v_name VARCHAR;
  v_qty INTEGER;
  v_extra NUMERIC;
  v_stock_payload JSONB;
  v_stock_res JSONB;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  SELECT u.phone, u.role INTO v_user_phone, v_user_role
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted
  FROM public.customer_profiles cp
  WHERE cp.user_id = v_cust;

  IF v_is_blacklisted THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การสั่งซื้อ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF v_is_pickup AND p_payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์รับเองที่ร้านต้องชำระผ่านพร้อมเพย์ QR ล่วงหน้าเท่านั้น';
  END IF;

  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN
    RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน';
  END IF;
  IF NOT m.is_open THEN
    RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ ไม่สามารถสั่งซื้อได้';
  END IF;

  IF v_is_pickup THEN
    v_drop_lat := m.lat;
    v_drop_lng := m.lng;
    v_drop_addr := 'รับอาหารเองที่ร้าน: ' || COALESCE(m.shop_name, '');
    v_drop_detail := NULL;
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  ELSIF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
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

  SELECT * INTO v_ban
  FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND (
      (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)
    )
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));

  -- Atomic menu stock check & deduction strictly scoped to p_merchant_id
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'menu_item_id', (elem->>'item_id')::bigint,
    'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1)))
  )), '[]'::jsonb)
  INTO v_stock_payload
  FROM jsonb_array_elements(p_items) AS elem
  WHERE (elem->>'item_id') ~ '^[0-9]+$'
    AND EXISTS (
      SELECT 1 FROM public.menu_items mi
      WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = p_merchant_id
    );

  v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
  IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN
    RAISE EXCEPTION '%', COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ')
      USING ERRCODE = '22023';
  END IF;

  v_ver := COALESCE((SELECT value::INTEGER FROM public.app_settings WHERE key = 'pricing_version'), 1);

  IF NOT v_is_pickup THEN
    v_dist := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist > 25 THEN
      RAISE EXCEPTION 'อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม. — ระยะจริง % กม.) กรุณาปักหมุดภายในระยะ 25 กม. หรือเปลี่ยนเป็นรับเองที่ร้าน', v_dist
        USING ERRCODE = '22023';
    END IF;
    v_fee := public.fn_delivery_fee(v_dist, v_ver);
  END IF;

  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);
  v_pf := public.fn_platform_fee(v_sub);

  IF COALESCE(m.vat_enabled, false) = true AND COALESCE(m.vat_rate, 0) > 0 THEN
    IF COALESCE(m.vat_mode, 'exclusive') = 'inclusive' THEN
      v_pre_vat := ROUND(v_sub / (1 + (m.vat_rate / 100.0)), 2);
      v_vat_amt := ROUND(v_sub - v_pre_vat, 2);
      v_food_total := v_sub;
    ELSE
      v_pre_vat := v_sub;
      v_vat_amt := ROUND(v_sub * (m.vat_rate / 100.0), 2);
      v_food_total := ROUND(v_sub + v_vat_amt, 2);
    END IF;
  ELSE
    v_pre_vat := v_sub;
    v_vat_amt := 0;
    v_food_total := v_sub;
  END IF;

  v_total := ROUND(v_food_total + v_fee + v_pf, 2);

  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND (
          (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)
        )
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้';
    END IF;
    SELECT EXISTS (
      SELECT 1 FROM public.orders prev
      WHERE prev.status = 'delivered'::public.order_status
        AND (
          prev.customer_id = v_cust
          OR (v_norm_user_phone <> '' AND public.fn_normalize_thai_phone(prev.contact_phone) = v_norm_user_phone)
        )
    ) INTO v_has_delivered;
    IF NOT v_has_delivered THEN
      RAISE EXCEPTION 'ลูกค้าใหม่ที่ยังไม่เคยมีประวัติสั่งซื้อสำเร็จ บังคับชำระผ่านพร้อมเพย์ QR เท่านั้น';
    END IF;
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, delivery_mode, status,
    pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee,
    total_amount, gp_percent, gp_amount, merchant_payout, rider_payout,
    payment_method, payment_status, note,
    vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount,
    merchant_tax_id, merchant_tax_name, merchant_tax_branch
  ) VALUES (
    v_cust, p_merchant_id, 'food', CASE WHEN v_is_pickup THEN 'pickup' ELSE 'delivery' END, v_status,
    m.lat, m.lng, m.address_text,
    v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
    v_dist, v_ver, v_fee, v_sub, v_pf,
    v_total, v_gp, v_gp_amt, ROUND(v_food_total - v_gp_amt, 2), v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(trim(p_note), ''),
    COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
    v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code
  )
  RETURNING id INTO v_order_id;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price
    FROM public.menu_items mi
    WHERE mi.id = (it->>'item_id')::BIGINT AND mi.merchant_id = p_merchant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;
    v_qty := GREATEST(1, LEAST(99, COALESCE((it->>'quantity')::INTEGER, 1)));
    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra
    FROM public.options o
    JOIN public.option_groups og ON og.id = o.group_id
    WHERE og.item_id = (it->>'item_id')::BIGINT
      AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));

    INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
    VALUES (v_order_id, (it->>'item_id')::BIGINT, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', ''))
    RETURNING id INTO v_oi_id;

    INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price
    FROM public.options o
    JOIN public.option_groups og ON og.id = o.group_id
    WHERE og.item_id = (it->>'item_id')::BIGINT
      AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
  END LOOP;

  PERFORM public.fn_notify(
    p_merchant_id,
    'order',
    CASE WHEN v_is_pickup THEN 'มีออเดอร์รับเองที่ร้านใหม่' ELSE 'มีออเดอร์ใหม่เข้ามา' END,
    'ยอดสั่งซื้อ ' || round(v_food_total)::TEXT || ' บาท',
    jsonb_build_object('order_id', v_order_id)
  );

  RETURN v_order_id;
END;
$$;

-- 5. Update fn_place_service_order: add customer blacklist check & cap p_distance_km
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
  p_payment_method public.payment_method DEFAULT 'cash'::public.payment_method,
  p_distance_km numeric DEFAULT NULL::numeric,
  p_parcel_weight_kg numeric DEFAULT 0,
  p_shopping_items jsonb DEFAULT '[]'::jsonb,
  p_note text DEFAULT NULL::text
)
RETURNS TABLE(order_id bigint, order_no text, distance_km numeric, delivery_fee integer, platform_fee integer, total_amount numeric, status public.order_status)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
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
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนใช้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT u.phone INTO v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีผู้ใช้ยังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted
  FROM public.customer_profiles cp
  WHERE cp.user_id = v_cust;

  IF v_is_blacklisted THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การใช้บริการ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501';
  END IF;

  IF v_svc NOT IN ('ride', 'parcel', 'mart') THEN
    RAISE EXCEPTION 'ประเภทบริการไม่ถูกต้อง (รองรับ ride / parcel / mart)' USING ERRCODE = '22023';
  END IF;

  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกเงินสดหรือพร้อมเพย์' USING ERRCODE = '22023';
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_contact_phone := public.fn_normalize_thai_phone(COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone));

  SELECT * INTO v_ban
  FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND (
      (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_contact_phone <> '' AND bp.normalized_phone = v_norm_contact_phone)
    )
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone
      USING ERRCODE = '42501';
  END IF;

  v_straight_km := public.fn_distance_km(p_pickup_lat, p_pickup_lng, p_drop_lat, p_drop_lng);
  -- Bound road distance strictly to prevent client fare inflation
  v_max_allowed_km := LEAST(100.0, GREATEST(v_straight_km * 2.5 + 3.0, 5.0));
  v_dist_km := LEAST(v_max_allowed_km, GREATEST(v_straight_km, ROUND(GREATEST(0, COALESCE(p_distance_km, v_straight_km)), 1)));

  v_is_car := v_veh IN ('car', 'sedan', 'pickup', 'suv', 'รถยนต์');
  v_base_fare := CASE WHEN v_is_car THEN 35 ELSE 20 END;
  v_per_km := CASE WHEN v_is_car THEN 10 ELSE 5 END;
  v_extra_km := CEIL(GREATEST(0, v_dist_km - 1.0))::INTEGER;

  IF v_svc IN ('parcel', 'mart') AND v_weight_kg > 20 THEN
    v_weight_surcharge := (CEIL(v_weight_kg - 20.0)::INTEGER) * 5;
  END IF;

  v_fee := v_base_fare + (v_extra_km * v_per_km) + v_weight_surcharge;
  v_total := ROUND((v_fee + v_pf)::NUMERIC, 2);

  IF v_svc <> 'ride' AND p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN
      RAISE EXCEPTION 'ยอดค่าบริการเกิน 500 บาท ไม่อนุญาตให้ชำระเงินสด กรุณาเลือกพร้อมเพย์ QR' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND (
          (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_contact_phone <> '' AND bp.normalized_phone = v_norm_contact_phone)
        )
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, vehicle_type, parcel_weight_kg, shopping_items,
    status, delivery_mode,
    pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee,
    total_amount, gp_percent, gp_amount, merchant_payout, rider_payout,
    payment_method, payment_status, note
  ) VALUES (
    v_cust, NULL, v_svc, CASE WHEN v_is_car THEN 'car' ELSE 'motorcycle' END, v_weight_kg,
    COALESCE(p_shopping_items, '[]'::jsonb),
    v_status, 'delivery',
    p_pickup_lat, p_pickup_lng, btrim(COALESCE(p_pickup_address, 'จุดรับ')),
    p_drop_lat, p_drop_lng, btrim(COALESCE(p_drop_address, 'จุดส่ง')), NULLIF(btrim(COALESCE(p_drop_detail, '')), ''),
    COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone),
    v_dist_km, 1, v_fee, 0, v_pf,
    v_total, 0, 0, 0, v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(btrim(COALESCE(p_note, '')), '')
  )
  RETURNING id, orders.order_no INTO v_order_id, v_order_no;

  RETURN QUERY SELECT v_order_id, v_order_no, v_dist_km, v_fee, v_pf, v_total, v_status;
END;
$$;

-- 6. Auto-restore menu stock inside fn_cancel_order_by_customer & fn_merchant_set_order_status
CREATE OR REPLACE FUNCTION public.fn_cancel_order_by_customer(p_order_id bigint, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_ord public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_restore_payload jsonb;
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

  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;

  IF v_ord.status NOT IN ('placed'::public.order_status, 'pending_payment'::public.order_status) THEN
    RAISE EXCEPTION 'ร้านค้ารับออเดอร์แล้ว หรือออเดอร์ไม่อยู่ในสถานะที่ยกเลิกได้';
  END IF;

  IF v_ord.payment_status = 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์ชำระเงินแล้ว ต้องให้แอดมินตรวจสอบการคืนเงินก่อน';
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

  -- Atomically restore menu item stock
  SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
  INTO v_restore_payload
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND oi.item_id IS NOT NULL;
  IF jsonb_array_length(v_restore_payload) > 0 THEN
    PERFORM public.fn_restore_menu_item_stock(v_restore_payload);
  END IF;

  IF v_ord.merchant_id IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (
      v_ord.merchant_id,
      'ลูกค้ายกเลิกออเดอร์',
      'ออเดอร์ ' || COALESCE(v_ord.order_no, p_order_id::text) || ' ถูกยกเลิก เหตุผล: ' || v_reason,
      p_order_id
    );
  END IF;

  PERFORM public.fn_log('CANCEL_ORDER', 'order', p_order_id,
    COALESCE(v_ord.order_no, p_order_id::text) || ' : ' || v_reason);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_merchant_set_order_status(
  p_order_id bigint,
  p_new public.order_status,
  p_reason text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_o public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_restore_payload jsonb;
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

  SELECT u.status, mp.is_verified
    INTO v_user_status, v_verified
  FROM public.users u
  JOIN public.merchant_profiles mp ON mp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, mp;

  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีร้านค้ายังไม่ผ่านการอนุมัติหรือไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND merchant_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้หรือออเดอร์ไม่ได้เป็นของร้านคุณ' USING ERRCODE = '42501';
  END IF;

  IF p_new = 'merchant_accepted' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'รับออเดอร์ได้เฉพาะออเดอร์ที่รอร้านยืนยัน';
    END IF;
    IF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;

    UPDATE public.orders
    SET status = 'merchant_accepted'::public.order_status,
        accepted_at = now()
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (v_o.customer_id, 'ร้านค้ารับออเดอร์แล้ว', 'ร้านค้ากำลังเตรียมออเดอร์ของคุณ', p_order_id);

  ELSIF p_new = 'merchant_rejected' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'ปฏิเสธได้เฉพาะออเดอร์ที่ยังรอร้านยืนยัน';
    END IF;
    IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
      RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธ 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
    END IF;

    UPDATE public.orders
    SET status = 'merchant_rejected'::public.order_status,
        cancel_reason = v_reason,
        cancelled_by = v_me,
        cancelled_at = now()
    WHERE id = p_order_id;

    UPDATE public.payments
    SET status = 'rejected', paid_at = NULL
    WHERE order_id = p_order_id AND status = 'pending';

    -- Atomically restore menu item stock on merchant reject
    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
    INTO v_restore_payload
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id AND oi.item_id IS NOT NULL;
    IF jsonb_array_length(v_restore_payload) > 0 THEN
      PERFORM public.fn_restore_menu_item_stock(v_restore_payload);
    END IF;

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (
      v_o.customer_id,
      'ร้านค้าไม่สามารถรับออเดอร์ได้',
      'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status
        THEN ' หากชำระเงินแล้ว กรุณาส่งคำขอคืนเงินในแอป' ELSE '' END,
      p_order_id
    );

    PERFORM public.fn_log('MERCHANT_REJECT_ORDER', 'order', p_order_id,
      COALESCE(v_o.order_no, p_order_id::text) || ' : ' || v_reason);

  ELSIF p_new = 'preparing' THEN
    IF v_o.status NOT IN ('placed'::public.order_status, 'merchant_accepted'::public.order_status) THEN
      RAISE EXCEPTION 'เริ่มเตรียมอาหารได้เฉพาะออเดอร์ที่รอร้านรับหรือรับออเดอร์แล้วเท่านั้น';
    END IF;
    IF v_o.status = 'placed'::public.order_status
       AND v_o.payment_method <> 'cash'::public.payment_method
       AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;

    UPDATE public.orders
    SET status = 'preparing'::public.order_status,
        accepted_at = COALESCE(accepted_at, now())
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (v_o.customer_id, 'ร้านค้ากำลังเตรียมอาหาร', 'ร้านค้ารับออเดอร์และเริ่มเตรียมอาหารให้คุณแล้ว', p_order_id);

  ELSIF p_new = 'ready_for_pickup' THEN
    IF v_o.status <> 'preparing'::public.order_status THEN
      RAISE EXCEPTION 'แจ้งอาหารพร้อมรับได้หลังเริ่มเตรียมอาหารแล้วเท่านั้น';
    END IF;

    UPDATE public.orders
    SET status = 'ready_for_pickup'::public.order_status,
        ready_at = now()
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (v_o.customer_id, 'อาหารพร้อมรับแล้ว', 'ร้านค้าเตรียมอาหารเสร็จแล้ว', p_order_id);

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

    INSERT INTO public.notifications(user_id, title, body, order_id)
    VALUES (v_o.customer_id, 'รับอาหารสำเร็จแล้ว', 'ขอบคุณที่ใช้บริการ DUMRI', p_order_id);
  END IF;
END;
$$;

-- 7. Expand KYC & privileged-column triggers to BEFORE INSERT OR UPDATE (and DELETE on users)
CREATE OR REPLACE FUNCTION public.trg_guard_merchant_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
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
        ) THEN
          RAISE EXCEPTION 'forbidden: verified merchant bank details require admin approval'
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
$$;

DROP TRIGGER IF EXISTS trg_guard_merchant_privileged_columns ON public.merchant_profiles;
CREATE TRIGGER trg_guard_merchant_privileged_columns
  BEFORE INSERT OR UPDATE ON public.merchant_profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_guard_merchant_privileged_columns();

CREATE OR REPLACE FUNCTION public.trg_guard_rider_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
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
           OR NEW.national_id IS DISTINCT FROM OLD.national_id
           OR NEW.license_no IS DISTINCT FROM OLD.license_no
           OR NEW.vehicle_plate IS DISTINCT FROM OLD.vehicle_plate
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
$$;

DROP TRIGGER IF EXISTS trg_guard_rider_privileged_columns ON public.rider_profiles;
CREATE TRIGGER trg_guard_rider_privileged_columns
  BEFORE INSERT OR UPDATE ON public.rider_profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_guard_rider_privileged_columns();

CREATE OR REPLACE FUNCTION public.trg_guard_customer_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF TG_OP = 'INSERT' THEN
        NEW.total_orders := 0;
        NEW.total_spent := 0;
        NEW.is_blacklisted := false;
        NEW.blacklist_note := NULL;
      ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.total_orders IS DISTINCT FROM OLD.total_orders
           OR NEW.total_spent IS DISTINCT FROM OLD.total_spent
           OR NEW.is_blacklisted IS DISTINCT FROM OLD.is_blacklisted
           OR NEW.blacklist_note IS DISTINCT FROM OLD.blacklist_note THEN
          RAISE EXCEPTION 'forbidden: customer stats and blacklist status are system-managed'
            USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_customer_privileged_columns ON public.customer_profiles;
CREATE TRIGGER trg_guard_customer_privileged_columns
  BEFORE INSERT OR UPDATE ON public.customer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_guard_customer_privileged_columns();

-- Disallow customers from deleting customer_profiles (prevents blacklist reset)
DROP POLICY IF EXISTS "โปรไฟล์ลูกค้าของตัวเอ" ON public.customer_profiles;
CREATE POLICY "customer_profiles_select_own_or_admin" ON public.customer_profiles
  FOR SELECT TO authenticated
  USING (user_id = public.fn_my_user_id() OR public.fn_my_role() = 'admin'::public.user_role);
CREATE POLICY "customer_profiles_insert_own" ON public.customer_profiles
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.fn_my_user_id() OR public.fn_is_admin());
CREATE POLICY "customer_profiles_update_own_or_owner" ON public.customer_profiles
  FOR UPDATE TO authenticated
  USING (user_id = public.fn_my_user_id() OR public.fn_is_admin())
  WITH CHECK (user_id = public.fn_my_user_id() OR public.fn_is_admin());

-- Protect public.users against non-owner INSERT/UPDATE/DELETE of admin/owner rows
CREATE OR REPLACE FUNCTION public.trg_guard_users_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'DELETE' THEN
      IF OLD.id = 1 OR OLD.role = 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
        RAISE EXCEPTION 'forbidden: user deletion requires owner or service role and owner id=1 cannot be deleted'
          USING ERRCODE = '42501';
      END IF;
      RETURN OLD;
    END IF;

    IF NOT public.fn_is_admin() THEN
      IF TG_OP = 'INSERT' THEN
        IF NEW.role = 'admin'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: cannot self-assign admin role' USING ERRCODE = '42501';
        END IF;
      ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.id = 1 OR OLD.role = 'admin'::public.user_role THEN
          IF NEW.auth_uid IS DISTINCT FROM OLD.auth_uid
             OR NEW.role IS DISTINCT FROM OLD.role
             OR NEW.status IS DISTINCT FROM OLD.status
             OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
            RAISE EXCEPTION 'forbidden: admin account protected' USING ERRCODE = '42501';
          END IF;
        END IF;
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.auth_uid IS DISTINCT FROM OLD.auth_uid
           OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
          RAISE EXCEPTION 'forbidden: privileged user columns cannot be modified directly'
            USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_users_privileged_columns ON public.users;
CREATE TRIGGER trg_guard_users_privileged_columns
  BEFORE INSERT OR UPDATE OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.trg_guard_users_privileged_columns();

-- 8. Close Sub-Admin Direct-Write RLS Escalation (fn_my_role() = 'admin' -> fn_is_admin() for writes)
DROP POLICY IF EXISTS "แอดมินแก้ users" ON public.users;
CREATE POLICY "owner_manage_users" ON public.users
  FOR ALL TO authenticated
  USING (public.fn_is_admin())
  WITH CHECK (public.fn_is_admin());

DROP POLICY IF EXISTS "แอดมินจัดการ payment" ON public.payments;
CREATE POLICY "owner_manage_payments" ON public.payments
  FOR ALL TO authenticated
  USING (public.fn_is_admin())
  WITH CHECK (public.fn_is_admin());
CREATE POLICY "staff_admin_read_payments" ON public.payments
  FOR SELECT TO authenticated
  USING (public.fn_my_role() = 'admin'::public.user_role);

DROP POLICY IF EXISTS "แอดมินจัดการเมนูร้านค" ON public.menu_items;
CREATE POLICY "owner_manage_menu_items" ON public.menu_items
  FOR ALL TO authenticated
  USING (public.fn_is_admin())
  WITH CHECK (public.fn_is_admin());

DROP POLICY IF EXISTS "coin_ledger_admin_all" ON public.dumri_coin_policy_and_ledger;
CREATE POLICY "coin_ledger_owner_all" ON public.dumri_coin_policy_and_ledger
  FOR ALL TO authenticated
  USING (public.fn_is_admin())
  WITH CHECK (public.fn_is_admin());

DROP POLICY IF EXISTS "api_budget_admin_all" ON public.api_usage_budget_logs;
CREATE POLICY "api_budget_owner_all" ON public.api_usage_budget_logs
  FOR ALL TO authenticated
  USING (public.fn_is_admin())
  WITH CHECK (public.fn_is_admin());

DROP POLICY IF EXISTS "tariff_audit_admin_insert" ON public.platform_tariff_audit_logs;
CREATE POLICY "tariff_audit_owner_insert" ON public.platform_tariff_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.fn_is_admin());

-- Make merchant_staff_audit_logs append-only (no UPDATE/DELETE)
DROP POLICY IF EXISTS "merchant_owner_read_insert_audit" ON public.merchant_staff_audit_logs;
CREATE POLICY "merchant_staff_audit_select" ON public.merchant_staff_audit_logs
  FOR SELECT TO authenticated
  USING (owner_merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
CREATE POLICY "merchant_staff_audit_insert" ON public.merchant_staff_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (owner_merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

-- Tighten storage.objects admin writes to Owner (fn_is_admin()) while keeping read for verifiers
DROP POLICY IF EXISTS "Admins update any avatars" ON storage.objects;
CREATE POLICY "Admins update any avatars" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'avatars' AND public.fn_is_admin())
  WITH CHECK (bucket_id = 'avatars' AND public.fn_is_admin());

DROP POLICY IF EXISTS "Admins upload any avatars" ON storage.objects;
CREATE POLICY "Admins upload any avatars" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND public.fn_is_admin());

DROP POLICY IF EXISTS "Admins upload any kyc documents" ON storage.objects;
CREATE POLICY "Admins upload any kyc documents" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'kyc-documents' AND public.fn_is_admin());

DROP POLICY IF EXISTS "Admins upload payout slips" ON storage.objects;
CREATE POLICY "Admins upload payout slips" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'payment-slips' AND public.fn_is_admin());

-- Lock 'avatars' bucket to images <= 5MB (prevents arbitrary HTML/SVG/EXE upload!)
UPDATE storage.buckets
SET file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'avatars';

-- Scope 4 POS/Printer tables strictly TO authenticated (replacing TO public)
DROP POLICY IF EXISTS "merchant_pos_integrations_owner_insert" ON public.merchant_pos_integrations;
DROP POLICY IF EXISTS "merchant_pos_integrations_owner_select" ON public.merchant_pos_integrations;
DROP POLICY IF EXISTS "merchant_pos_integrations_owner_update" ON public.merchant_pos_integrations;
CREATE POLICY "merchant_pos_integrations_owner_select" ON public.merchant_pos_integrations
  FOR SELECT TO authenticated USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
CREATE POLICY "merchant_pos_integrations_owner_insert" ON public.merchant_pos_integrations
  FOR INSERT TO authenticated WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
CREATE POLICY "merchant_pos_integrations_owner_update" ON public.merchant_pos_integrations
  FOR UPDATE TO authenticated USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin())
  WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

DROP POLICY IF EXISTS "merchant_pos_webhook_logs_owner_insert" ON public.merchant_pos_webhook_logs;
DROP POLICY IF EXISTS "merchant_pos_webhook_logs_owner_select" ON public.merchant_pos_webhook_logs;
CREATE POLICY "merchant_pos_webhook_logs_owner_select" ON public.merchant_pos_webhook_logs
  FOR SELECT TO authenticated USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
CREATE POLICY "merchant_pos_webhook_logs_owner_insert" ON public.merchant_pos_webhook_logs
  FOR INSERT TO authenticated WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

DROP POLICY IF EXISTS "merchant_print_jobs_owner_insert" ON public.merchant_print_jobs;
DROP POLICY IF EXISTS "merchant_print_jobs_owner_select" ON public.merchant_print_jobs;
DROP POLICY IF EXISTS "merchant_print_jobs_owner_update" ON public.merchant_print_jobs;
CREATE POLICY "merchant_print_jobs_owner_select" ON public.merchant_print_jobs
  FOR SELECT TO authenticated USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
CREATE POLICY "merchant_print_jobs_owner_insert" ON public.merchant_print_jobs
  FOR INSERT TO authenticated WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
CREATE POLICY "merchant_print_jobs_owner_update" ON public.merchant_print_jobs
  FOR UPDATE TO authenticated USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin())
  WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

DROP POLICY IF EXISTS "merchant_printer_configs_owner_insert" ON public.merchant_printer_configs;
DROP POLICY IF EXISTS "merchant_printer_configs_owner_select" ON public.merchant_printer_configs;
DROP POLICY IF EXISTS "merchant_printer_configs_owner_update" ON public.merchant_printer_configs;
CREATE POLICY "merchant_printer_configs_owner_select" ON public.merchant_printer_configs
  FOR SELECT TO authenticated USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
CREATE POLICY "merchant_printer_configs_owner_insert" ON public.merchant_printer_configs
  FOR INSERT TO authenticated WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
CREATE POLICY "merchant_printer_configs_owner_update" ON public.merchant_printer_configs
  FOR UPDATE TO authenticated USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin())
  WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

-- 9. Protect merchant bank_name/bank_account/report_email PII with safe public directory RPCs
CREATE OR REPLACE FUNCTION public.fn_list_public_merchants(p_limit integer DEFAULT 50, p_only_open boolean DEFAULT false)
RETURNS TABLE (
  user_id bigint,
  shop_name character varying,
  shop_slug character varying,
  category character varying,
  description text,
  phone character varying,
  address_text text,
  lat numeric,
  lng numeric,
  zone_id bigint,
  cover_url text,
  storefront_image_url text,
  is_open boolean,
  is_verified boolean,
  prep_time_min integer,
  rating_avg numeric,
  rating_count integer,
  vat_enabled boolean,
  vat_rate numeric,
  vat_mode text,
  tax_id text,
  tax_registered_name text,
  tax_branch_code text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
  SELECT
    mp.user_id, mp.shop_name, mp.shop_slug, mp.category, mp.description,
    mp.phone, mp.address_text, mp.lat, mp.lng, mp.zone_id,
    mp.cover_url, mp.storefront_image_url, mp.is_open, mp.is_verified,
    mp.prep_time_min, mp.rating_avg, mp.rating_count,
    mp.vat_enabled, mp.vat_rate, mp.vat_mode,
    mp.tax_id, mp.tax_registered_name, mp.tax_branch_code
  FROM public.merchant_profiles mp
  WHERE mp.is_verified = true
    AND (NOT COALESCE(p_only_open, false) OR mp.is_open = true)
  ORDER BY mp.is_open DESC, mp.rating_avg DESC NULLS LAST, mp.user_id ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
$$;

CREATE OR REPLACE FUNCTION public.fn_get_public_merchant(p_merchant_id bigint)
RETURNS TABLE (
  user_id bigint,
  shop_name character varying,
  shop_slug character varying,
  category character varying,
  description text,
  phone character varying,
  address_text text,
  lat numeric,
  lng numeric,
  zone_id bigint,
  cover_url text,
  storefront_image_url text,
  is_open boolean,
  is_verified boolean,
  prep_time_min integer,
  rating_avg numeric,
  rating_count integer,
  vat_enabled boolean,
  vat_rate numeric,
  vat_mode text,
  tax_id text,
  tax_registered_name text,
  tax_branch_code text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
  SELECT
    mp.user_id, mp.shop_name, mp.shop_slug, mp.category, mp.description,
    mp.phone, mp.address_text, mp.lat, mp.lng, mp.zone_id,
    mp.cover_url, mp.storefront_image_url, mp.is_open, mp.is_verified,
    mp.prep_time_min, mp.rating_avg, mp.rating_count,
    mp.vat_enabled, mp.vat_rate, mp.vat_mode,
    mp.tax_id, mp.tax_registered_name, mp.tax_branch_code
  FROM public.merchant_profiles mp
  WHERE mp.user_id = p_merchant_id
    AND (mp.is_verified = true OR mp.user_id = public.fn_my_user_id() OR public.fn_my_role() = 'admin'::public.user_role)
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.fn_list_public_merchants(integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_list_public_merchants(integer, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_get_public_merchant(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_public_merchant(bigint) TO authenticated, service_role;

-- Tighten merchant_profiles SELECT so customers CANNOT dump bank_name/bank_account/report_email!
DROP POLICY IF EXISTS "ดูร้านที่อนุมัติแล้ว" ON public.merchant_profiles;
CREATE POLICY "merchant_profiles_owner_or_admin_select" ON public.merchant_profiles
  FOR SELECT TO authenticated
  USING (user_id = public.fn_my_user_id() OR public.fn_my_role() = 'admin'::public.user_role);

-- 10. Harden fn_verify_merchant_staff_permission & fn_check_phone_status & fn_get_merchant_monthly_gp_rate
CREATE OR REPLACE FUNCTION public.fn_verify_merchant_staff_permission(
  p_owner_merchant_id bigint,
  p_staff_id bigint,
  p_permission_key text,
  p_branch_id bigint DEFAULT NULL::bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_staff record;
  v_allowed boolean := false;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.fn_is_admin() AND v_me <> p_owner_merchant_id THEN
    RAISE EXCEPTION 'Forbidden: merchant ownership mismatch' USING ERRCODE = '42501';
  END IF;

  IF p_permission_key IN ('access_wallet_withdraw', 'edit_bank_account', 'delete_store', 'manage_owner') THEN
    IF p_staff_id IS NULL THEN
      RETURN jsonb_build_object('allowed', true, 'reason', 'owner');
    END IF;
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'owner_only_locked',
      'message', 'สิทธิ์นี้สงวนไว้สำหรับเจ้าของร้านเท่านั้น พนักงานไม่สามารถดำเนินการได้'
    );
  END IF;

  IF p_staff_id IS NULL THEN
    RETURN jsonb_build_object('allowed', true, 'reason', 'owner');
  END IF;

  SELECT * INTO v_staff
  FROM public.merchant_staff
  WHERE id = p_staff_id
    AND owner_merchant_id = p_owner_merchant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'staff_not_found');
  END IF;

  IF v_staff.status <> 'active' THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'staff_inactive',
      'message', 'บัญชีพนักงานถูกระงับการใช้งานชั่วคราว'
    );
  END IF;

  IF p_branch_id IS NOT NULL AND v_staff.branch_scope = 'selected' THEN
    IF NOT (p_branch_id = ANY(COALESCE(v_staff.allowed_branch_ids, '{}'::bigint[]))) THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'reason', 'branch_not_allowed',
        'message', 'พนักงานไม่ได้รับสิทธิ์เข้าถึงสาขานี้'
      );
    END IF;
  END IF;

  v_allowed := COALESCE((v_staff.permissions->>p_permission_key)::boolean, false);
  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'role_preset', v_staff.role_preset,
    'reason', CASE WHEN v_allowed THEN 'granted' ELSE 'permission_denied' END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_check_phone_status(p_phone text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_is_admin boolean := (public.fn_my_role() = 'admin'::public.user_role);
  v_my_phone text := '';
  v_norm text := public.fn_normalize_thai_phone(p_phone);
  v_rec public.banned_phones%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนตรวจสอบสถานะ' USING ERRCODE = '42501';
  END IF;

  IF NOT v_is_admin THEN
    SELECT public.fn_normalize_thai_phone(u.phone) INTO v_my_phone
    FROM public.users u WHERE u.id = v_me;
    IF v_norm = '' OR v_norm <> v_my_phone THEN
      RAISE EXCEPTION 'ไม่มีสิทธิ์ตรวจสอบสถานะเบอร์โทรศัพท์ของผู้อื่น' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF length(v_norm) < 9 THEN
    RETURN jsonb_build_object('normalized_phone', v_norm, 'is_banned', false, 'cash_restricted', false, 'ban_count', 0);
  END IF;

  SELECT * INTO v_rec FROM public.banned_phones WHERE normalized_phone = v_norm;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('normalized_phone', v_norm, 'is_banned', false, 'cash_restricted', false, 'ban_count', 0);
  END IF;

  IF v_is_admin THEN
    RETURN jsonb_build_object(
      'normalized_phone', v_rec.normalized_phone,
      'is_banned', v_rec.is_banned,
      'cash_restricted', v_rec.cash_restricted,
      'ban_count', v_rec.ban_count,
      'last_order_no', v_rec.last_order_no,
      'last_reason', v_rec.last_reason
    );
  END IF;

  RETURN jsonb_build_object(
    'normalized_phone', v_rec.normalized_phone,
    'is_banned', v_rec.is_banned,
    'cash_restricted', v_rec.cash_restricted,
    'ban_count', v_rec.ban_count
  );
END;
$$;

-- 11. Atomic Rider Credit Top-Up Approval & T+1 Earnings-to-Credit Transfer (service_role ONLY!)
CREATE OR REPLACE FUNCTION public.fn_service_approve_rider_topup(
  p_topup_id bigint,
  p_decision text,
  p_reviewer_id bigint,
  p_reject_reason text DEFAULT NULL::text,
  p_bank_trans_ref text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_req public.rider_credit_topup_requests%ROWTYPE;
  v_credit_amt numeric(12,2);
  v_next_bal numeric(12,2);
  v_tx_id bigint;
  v_now timestamptz := now();
BEGIN
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'decision must be approved or rejected' USING ERRCODE = '22023';
  END IF;

  -- Row lock prevents concurrent double-credit
  SELECT * INTO v_req
  FROM public.rider_credit_topup_requests
  WHERE id = p_topup_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 404, 'error', 'ไม่พบคำขอเติมเครดิตนี้');
  END IF;

  IF v_req.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'คำขอนี้ถูกดำเนินการไปแล้ว (สถานะ: ' || v_req.status || ')');
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.rider_credit_topup_requests
    SET status = 'rejected',
        reject_reason = COALESCE(NULLIF(btrim(p_reject_reason), ''), 'สลิปไม่ถูกต้องหรือไม่พบยอดเงินโอนเข้าบัญชี'),
        reviewed_by = p_reviewer_id,
        reviewed_at = v_now
    WHERE id = p_topup_id AND status = 'pending';

    INSERT INTO public.notifications(user_id, title, body)
    VALUES (
      v_req.rider_id,
      '❌ คำขอเติมเครดิตไม่ผ่านการอนุมัติ',
      'คำขอ ' || v_req.request_code || ' (฿' || to_char(v_req.amount, 'FM999,999,990.00') || ') ถูกปฏิเสธ: ' ||
        COALESCE(NULLIF(btrim(p_reject_reason), ''), 'กรุณาตรวจสอบสลิปและส่งใหม่อีกครั้ง')
    );

    RETURN jsonb_build_object('ok', true, 'id', p_topup_id, 'status', 'rejected');
  END IF;

  v_credit_amt := ROUND(GREATEST(0, COALESCE(v_req.amount, 0)), 2);

  -- Claim status FIRST atomically inside transaction
  UPDATE public.rider_credit_topup_requests
  SET status = 'approved',
      bank_trans_ref = COALESCE(NULLIF(btrim(p_bank_trans_ref), ''), v_req.bank_trans_ref),
      reviewed_by = p_reviewer_id,
      reviewed_at = v_now
  WHERE id = p_topup_id AND status = 'pending';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'คำขอนี้ถูกอนุมัติไปแล้ว');
  END IF;

  INSERT INTO public.rider_wallet_accounts (rider_id, balance, updated_at)
  VALUES (v_req.rider_id, v_credit_amt, v_now)
  ON CONFLICT (rider_id) DO UPDATE
    SET balance = ROUND(public.rider_wallet_accounts.balance + v_credit_amt, 2),
        updated_at = v_now
  RETURNING balance INTO v_next_bal;

  INSERT INTO public.rider_wallet_transactions (
    rider_id, order_id, transaction_type, amount, balance_after,
    description, created_by, external_reference
  ) VALUES (
    v_req.rider_id,
    NULL,
    'wallet_topup',
    v_credit_amt,
    v_next_bal,
    'เติมเครดิตรับงานผ่านพร้อมเพย์ (' || v_req.request_code || ')' ||
      CASE WHEN NULLIF(btrim(p_bank_trans_ref), '') IS NOT NULL THEN ' อ้างอิง ' || btrim(p_bank_trans_ref) ELSE '' END,
    p_reviewer_id,
    v_req.request_code
  )
  RETURNING id INTO v_tx_id;

  UPDATE public.rider_credit_topup_requests
  SET wallet_tx_id = v_tx_id
  WHERE id = p_topup_id;

  INSERT INTO public.notifications(user_id, title, body)
  VALUES (
    v_req.rider_id,
    '✅ เติมเครดิตสำเร็จ +฿' || to_char(v_credit_amt, 'FM999,999,990.00'),
    'คำขอ ' || v_req.request_code || ' ได้รับอนุมัติแล้ว ยอดเครดิตรับงานคงเหลือ ฿' || to_char(v_next_bal, 'FM999,999,990.00')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'id', p_topup_id,
    'status', 'approved',
    'newCreditBalance', v_next_bal,
    'walletTxId', v_tx_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_service_approve_rider_topup(bigint, text, bigint, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_service_approve_rider_topup(bigint, text, bigint, text, text) TO service_role;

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
AS $$
DECLARE
  v_amt numeric(12,2) := ROUND(COALESCE(p_amount, 0), 2);
  v_today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
  v_settled_promptpay numeric(12,2) := 0;
  v_qualifying_bonus numeric(12,2) := 0;
  v_already_withdrawn numeric(12,2) := 0;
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

  -- Per-rider advisory lock eliminates concurrent double-spend completely
  PERFORM pg_advisory_xact_lock(hashtext('rider_earnings_to_credit_' || p_rider_id::text));

  -- Strictly enforce T+1 settlement cutoff (Founder Rule #24: orders delivered before today Bangkok 00:00)
  SELECT
    COALESCE(SUM(CASE WHEN o.payment_method <> 'cash'::public.payment_method AND o.payment_status = 'paid'::public.payment_status THEN o.rider_payout ELSE 0 END), 0),
    FLOOR(COUNT(*) FILTER (WHERE COALESCE(o.subtotal, 0) >= 100) / 2.0)
  INTO v_settled_promptpay, v_qualifying_bonus
  FROM public.orders o
  WHERE o.rider_id = p_rider_id
    AND o.status = 'delivered'::public.order_status
    AND COALESCE(o.delivered_at, o.placed_at) < v_today_start;

  SELECT COALESCE(SUM(w.amount), 0)
  INTO v_already_withdrawn
  FROM public.withdrawal_requests w
  WHERE w.requester_type = 'rider'
    AND w.requester_id = p_rider_id
    AND w.status <> 'rejected';

  v_available := GREATEST(0, ROUND(v_settled_promptpay + v_qualifying_bonus - v_already_withdrawn, 2));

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
$$;

REVOKE ALL ON FUNCTION public.fn_service_transfer_rider_earnings_to_credit(bigint, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_service_transfer_rider_earnings_to_credit(bigint, numeric, text, text) TO service_role;

-- 12. Revoke anon EXECUTE on ALL non-pre-auth SECURITY DEFINER functions in public (closes lint 0028)
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT
      p.oid,
      n.nspname,
      p.proname,
      pg_get_function_identity_arguments(p.oid) AS identity_args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef = true
      AND p.proname NOT IN ('fn_auth_login_v2', 'fn_auth_register')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %I.%I(%s) FROM PUBLIC, anon', r.nspname, r.proname, r.identity_args);
  END LOOP;
END;
$$;

-- Also ensure trigger function fn_settle_cash_order_credit_trg is not callable by authenticated
REVOKE ALL ON FUNCTION public.fn_settle_cash_order_credit_trg() FROM PUBLIC, anon, authenticated;
