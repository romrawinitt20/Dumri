-- =============================================================================
-- Migration: 20261222210000_v740_finance_reconciliation_auth_scheduled_pickup_dual_vehicle.sql
-- Purpose (Round 1 — v7.40):
--   1. Sync app_settings.platform_finance_settings_v1 & public.gp_tiers to Founder Rule #3
--      (Moto 20B/+5B, Car 35B/+10B, GP 5/7/10%, flat 2B platform fees) + auto-sync trigger.
--   2. Fix trg_guard_order_checkout to honor fn_effective_merchant_is_open() for auto-open stores,
--      and fix fn_place_food_order_v2 to deduct merchant_platform_fee (2B) on both Delivery & Self-Pickup.
--   3. Reconcile fn_get_investor_realtime_dashboard, fn_admin_accounting_report, and
--      fn_compute_daily_ceo_morning_kpi (paid non-refunded orders, exclude LD- mirror rows,
--      paid system_operating_expenses = 8,190.47 -> -8,190.47 net profit across all dashboards).
--   4. Rule #26 Pre-Acceptance Customer Cancel: allow cancelling 'placed' paid orders before
--      merchant accepts and atomically create refund_requests ('requested') + notify admins.
--   5. Scheduled Pre-Orders: suppress premature cooking siren on early PromptPay payment,
--      block premature merchant acceptance before merchant_alert_at, and emit rider_new_job
--      notifications to online motorcycle riders when T-40m dispatch window opens.
--   6. Rule #26 No-Show Return: atomically ban customer phone inside fn_rider_complete_no_show_return.
--   7. Dual-Vehicle Riders: add fn_rider_switch_active_vehicle preserving vehicle_type='dual'
--      (blocking switch while orders or laundry legs are active) and extend
--      fn_admin_resolve_partner_change_request for dual-vehicle fields.
-- Note: Strictly additive CREATE OR REPLACE / UPDATE / INSERT statements only.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1) Sync platform_finance_settings_v1 & gp_tiers to Founder Rule #3 + Auto-Sync Trigger
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_sync_gp_tiers_from_finance_json(p_raw_value text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_json jsonb;
  v_t1 numeric;
  v_t2 numeric;
  v_t3 numeric;
  v_m1 integer;
  v_m2 integer;
BEGIN
  IF p_raw_value IS NULL OR btrim(p_raw_value) = '' THEN
    RETURN;
  END IF;
  v_json := p_raw_value::jsonb;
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
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_sync_gp_tiers_from_finance_json(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_trg_sync_gp_tiers_from_app_settings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.key = 'platform_finance_settings_v1' THEN
    PERFORM public.fn_sync_gp_tiers_from_finance_json(NEW.value);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_sync_gp_tiers_from_app_settings ON public.app_settings;
CREATE TRIGGER trg_sync_gp_tiers_from_app_settings
AFTER INSERT OR UPDATE OF value ON public.app_settings
FOR EACH ROW
EXECUTE FUNCTION public.fn_trg_sync_gp_tiers_from_app_settings();

REVOKE ALL ON FUNCTION public.fn_trg_sync_gp_tiers_from_app_settings() FROM PUBLIC, anon, authenticated;

UPDATE public.app_settings
SET value = (
  COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb) || jsonb_build_object(
    'gp_percent', 5,
    'gp_tier_1_percent', 5,
    'gp_tier_2_percent', 7,
    'gp_tier_3_percent', 10,
    'gp_tier_1_max_orders', 500,
    'gp_tier_2_max_orders', 1000,
    'customer_fee_enabled', true,
    'customer_fee_type', 'flat',
    'customer_fee_amount', 2,
    'merchant_fee_enabled', true,
    'merchant_fee_type', 'flat',
    'merchant_flat_fee', 2,
    'ride_bike_base_fare', 20,
    'ride_bike_km_rate', 5,
    'ride_car_base_fare', 35,
    'ride_car_km_rate', 10,
    'ride_platform_fee', 2,
    'rider_default_negative_limit', 0,
    'rider_trusted_negative_limit', 0
  )
)::text
WHERE key = 'platform_finance_settings_v1';

-- -----------------------------------------------------------------------------
-- 2) Fix trg_guard_order_checkout (use fn_effective_merchant_is_open) &
--    fn_place_food_order_v2 (explicit merchant_platform_fee & merchant_payout on Delivery + Pickup)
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
  v_eff_open BOOLEAN;
  v_service TEXT := COALESCE(NEW.service_type, 'food');
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_service = 'food' THEN
      SELECT
        u.status,
        mp.is_verified,
        public.fn_effective_merchant_is_open(
          mp.user_id,
          mp.is_open,
          mp.manual_override_state,
          mp.manual_override_window_key
        )
        INTO v_merchant_status, v_verified, v_eff_open
      FROM public.users u
      JOIN public.merchant_profiles mp ON mp.user_id = u.id
      WHERE u.id = NEW.merchant_id;

      IF NOT FOUND OR v_merchant_status IS DISTINCT FROM 'active'::public.user_status
         OR v_verified IS DISTINCT FROM true
         OR (v_eff_open IS DISTINCT FROM true AND COALESCE(NEW.is_scheduled, false) = false) THEN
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

  RETURN COALESCE(v_gp, 5.00);
END;
$function$;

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
  p_contact_phone text DEFAULT NULL::text,
  p_scheduled_for timestamp with time zone DEFAULT NULL::timestamp with time zone
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust BIGINT := public.fn_uid();
  v_user_phone TEXT;
  v_is_blacklisted BOOLEAN := false;
  v_norm_user_phone TEXT;
  v_norm_addr_phone TEXT;
  v_ban public.banned_phones%ROWTYPE;
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_is_pickup BOOLEAN := (lower(COALESCE(p_delivery_mode, 'delivery')) = 'pickup');
  v_is_scheduled BOOLEAN := (p_scheduled_for IS NOT NULL);
  v_merchant_alert_at TIMESTAMPTZ := NULL;
  v_rider_dispatch_at TIMESTAMPTZ := NULL;
  v_sched_bkk TIMESTAMP;
  v_sched_min INT;
  v_open_min INT;
  v_close_min INT;
  v_drop_lat NUMERIC;
  v_drop_lng NUMERIC;
  v_drop_addr TEXT;
  v_drop_detail TEXT;
  v_contact_phone TEXT;
  v_dist NUMERIC := 0;
  v_fee INTEGER := 0;
  v_sub NUMERIC;
  v_promo record;
  v_promo_id BIGINT := NULL;
  v_promo_discount NUMERIC := 0;
  v_promo_title TEXT := NULL;
  v_promo_gift TEXT := NULL;
  v_net_sub NUMERIC;
  v_final_note TEXT;
  v_pre_vat NUMERIC;
  v_vat_amt NUMERIC := 0;
  v_food_total NUMERIC;
  v_pf INTEGER;
  v_merch_pf NUMERIC := 2.00;
  v_fin_cfg JSONB := '{}'::jsonb;
  v_gp NUMERIC;
  v_gp_amt NUMERIC;
  v_merch_payout NUMERIC;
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

  IF v_is_scheduled THEN
    IF p_scheduled_for < now() + INTERVAL '55 minutes' THEN
      RAISE EXCEPTION 'กรุณาเลือกเวลาสั่งล่วงหน้าอย่างน้อย 60 นาทีจากเวลาปัจจุบัน' USING ERRCODE = '22023';
    END IF;
    IF p_scheduled_for > now() + INTERVAL '72 hours' THEN
      RAISE EXCEPTION 'สามารถสั่งล่วงหน้าได้สูงสุดไม่เกิน 72 ชั่วโมง' USING ERRCODE = '22023';
    END IF;
    v_rider_dispatch_at := CASE WHEN v_is_pickup THEN NULL ELSE p_scheduled_for - INTERVAL '40 minutes' END;
    v_merchant_alert_at := p_scheduled_for - INTERVAL '55 minutes';

    -- Prevent store-opening auto-cancel trap: merchant_alert_at (scheduled_for - 55m) must fall inside open hours
    IF m.open_time IS NOT NULL AND m.close_time IS NOT NULL AND m.open_time ~ '^[0-9]{1,2}:[0-9]{2}' AND m.close_time ~ '^[0-9]{1,2}:[0-9]{2}' THEN
      v_sched_bkk := p_scheduled_for AT TIME ZONE 'Asia/Bangkok';
      v_sched_min := EXTRACT(HOUR FROM v_sched_bkk)::int * 60 + EXTRACT(MINUTE FROM v_sched_bkk)::int;
      v_open_min := split_part(m.open_time, ':', 1)::int * 60 + split_part(m.open_time, ':', 2)::int;
      v_close_min := split_part(m.close_time, ':', 1)::int * 60 + split_part(m.close_time, ':', 2)::int;
      IF v_close_min > v_open_min AND v_sched_min < (v_open_min + 55) THEN
        RAISE EXCEPTION 'เวลานัดรับต้องห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  IF NOT public.fn_effective_merchant_is_open(m.user_id, m.is_open, m.manual_override_state, m.manual_override_window_key)
     AND NOT v_is_scheduled THEN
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
  SELECT * INTO v_ban FROM public.banned_phones bp
   WHERE bp.is_banned = true
     AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
       OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'menu_item_id', (elem->>'item_id')::bigint,
    'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1)))
  )), '[]'::jsonb) INTO v_stock_payload
  FROM jsonb_array_elements(p_items) AS elem
  WHERE (elem->>'item_id') ~ '^[0-9]+$'
    AND EXISTS (SELECT 1 FROM public.menu_items mi WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = p_merchant_id);

  v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
  IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN
    RAISE EXCEPTION '%', COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ') USING ERRCODE = '22023';
  END IF;

  v_ver := COALESCE((SELECT value::INTEGER FROM public.app_settings WHERE key = 'pricing_version'), 1);
  IF NOT v_is_pickup THEN
    v_dist := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist > 25 THEN
      RAISE EXCEPTION 'อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม. — ระยะจริง % กม.) กรุณาปักหมุดภายในระยะ 25 กม. หรือเปลี่ยนเป็นรับเองที่ร้าน', v_dist USING ERRCODE = '22023';
    END IF;
    v_fee := public.fn_delivery_fee(v_dist, v_ver);
  END IF;

  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);
  SELECT * INTO v_promo FROM public.fn_calc_merchant_promo_discount(p_merchant_id, p_items, v_sub) LIMIT 1;
  IF FOUND THEN
    v_promo_id := v_promo.promotion_id;
    v_promo_discount := LEAST(v_sub, GREATEST(0, ROUND(COALESCE(v_promo.discount_amount, 0), 2)));
    v_promo_title := v_promo.promo_title;
    v_promo_gift := v_promo.free_item_name;
  END IF;
  v_net_sub := ROUND(GREATEST(0, v_sub - v_promo_discount), 2);
  v_pf := public.fn_platform_fee(v_net_sub);

  BEGIN
    SELECT COALESCE(NULLIF(value, '')::jsonb, '{}'::jsonb)
      INTO v_fin_cfg
    FROM public.app_settings
    WHERE key = 'platform_finance_settings_v1';
  EXCEPTION WHEN OTHERS THEN
    v_fin_cfg := '{}'::jsonb;
  END;

  IF COALESCE((v_fin_cfg->>'merchant_fee_enabled')::boolean, true) = false THEN
    v_merch_pf := 0;
  ELSE
    v_merch_pf := GREATEST(0, COALESCE((v_fin_cfg->>'merchant_flat_fee')::numeric, 2.00));
  END IF;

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

  v_total := ROUND(v_food_total + v_fee + v_pf, 2);
  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้';
    END IF;
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
  v_merch_payout := GREATEST(0, ROUND(v_food_total - v_gp_amt - v_merch_pf, 2));
  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  v_final_note := NULLIF(trim(COALESCE(p_note, '')), '');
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

  IF v_status = 'placed'::public.order_status THEN
    IF v_is_scheduled THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        p_merchant_id,
        'order'::public.notif_type,
        '📅 มีออเดอร์สั่งล่วงหน้าใหม่',
        'นัดรับ ' || to_char(p_scheduled_for AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI') || ' น. (ระบบจะแจ้งเตือนให้เริ่มทำเวลา ' || to_char(v_merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.) • ฿' || round(v_food_total)::TEXT,
        v_order_id,
        jsonb_build_object(
          'event', 'merchant_new_order_scheduled_booked',
          'order_id', v_order_id,
          'is_scheduled', true,
          'scheduled_for', p_scheduled_for,
          'merchant_alert_at', v_merchant_alert_at,
          'total_amount', v_total,
          'subtotal', v_net_sub,
          'target_app_variant', 'merchant'
        )
      );
    ELSE
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        p_merchant_id,
        'order'::public.notif_type,
        CASE WHEN v_is_pickup THEN 'มีออเดอร์รับเองที่ร้านใหม่' ELSE 'มีออเดอร์ใหม่เข้ามา (เงินสด)' END,
        'ยอดสั่งซื้อ ' || round(v_food_total)::TEXT || ' บาท',
        v_order_id,
        jsonb_build_object(
          'event', 'merchant_new_order_cash',
          'order_id', v_order_id,
          'total_amount', v_total,
          'subtotal', v_net_sub,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'merchant'
        )
      );
    END IF;
  END IF;

  RETURN v_order_id;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 3) Reconcile Investor Dashboard, Admin Accounting Report & CEO Morning 3 KPIs
-- -----------------------------------------------------------------------------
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
  IF v_me IS NULL THEN RAISE EXCEPTION 'Unauthorized: login required'; END IF;

  SELECT u.role::TEXT, u.status::TEXT, u.full_name, ap.sub_role, ap.admin_level, ap.is_active
  INTO v_user_role, v_user_status, v_user_name, v_sub_role, v_admin_level, v_admin_active
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.id = v_me LIMIT 1;

  IF v_user_role IS DISTINCT FROM 'admin' OR v_user_status IS DISTINCT FROM 'active' OR COALESCE(v_admin_active, FALSE) = FALSE THEN
    RAISE EXCEPTION 'Forbidden: active admin or investor account required';
  END IF;

  SELECT * INTO v_policy FROM public.dividend_policy_settings WHERE id = 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dividend policy settings not initialized'; END IF;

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
      FROM public.investor_shareholders ih WHERE ih.user_id = v_target_user_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบข้อมูลผู้ลงทุนที่เลือก'; END IF;
    END IF;
  ELSIF v_sub_role = 'investor' THEN
    v_target_user_id := v_me;
    SELECT ih.display_name, ih.share_percent, ih.invested_capital_baht
    INTO v_share_display_name, v_share_percent, v_invested_capital
    FROM public.investor_shareholders ih WHERE ih.user_id = v_me AND ih.is_active = TRUE;
    IF NOT FOUND THEN RAISE EXCEPTION 'บัญชีผู้ลงทุนนี้ถูกระงับหรือยังไม่ได้กำหนดสัดส่วนหุ้น'; END IF;
  ELSE
    RAISE EXCEPTION 'Forbidden: investor or owner access required';
  END IF;

  IF v_period NOT IN ('daily', 'monthly', 'yearly') THEN v_period := 'monthly'; END IF;
  v_year := COALESCE(p_year, EXTRACT(YEAR FROM v_now_bkk)::INT);
  v_month := LEAST(12, GREATEST(1, COALESCE(p_month, EXTRACT(MONTH FROM v_now_bkk)::INT)));

  IF v_period = 'daily' THEN
    v_start_date := v_now_bkk; v_end_date := v_now_bkk;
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
      CASE WHEN o.merchant_id IS NOT NULL THEN COALESCE(o.merchant_platform_fee, 0) ELSE 0 END::NUMERIC(14, 2) AS merch_fee
    FROM public.orders o
    WHERE o.status = 'delivered'::public.order_status
      AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
      AND o.payment_status <> 'refunded'::public.payment_status
      AND COALESCE(o.gp_excluded, false) = false
      AND COALESCE(o.gp_exclusion_reason, '') <> 'DUMRI Laundry GP 0% pass-through'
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
  SELECT COALESCE(SUM(order_cnt), 0), ROUND(COALESCE(SUM(gp_amt), 0), 2),
         ROUND(COALESCE(SUM(cust_fee), 0), 2), ROUND(COALESCE(SUM(merch_fee), 0), 2)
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
          jsonb_build_object('category', c.category, 'total_amount', c.total_amount, 'items_count', c.items_count)
          ORDER BY c.total_amount DESC
        )
        FROM (
          SELECT se.category, ROUND(SUM(se.amount), 2) AS total_amount, COUNT(*)::INT AS items_count
          FROM public.system_operating_expenses se
          WHERE se.status = 'paid' AND se.expense_date BETWEEN v_start_date AND v_end_date
          GROUP BY se.category
          UNION ALL
          SELECT 'ค่าเคลมและเยียวยา (Claims Loss)'::TEXT, v_claims_loss, v_claims_count
          WHERE v_claims_loss > 0
        ) c
      ),
      '[]'::jsonb
    )
  INTO v_op_exp, v_cat_json
  FROM public.system_operating_expenses e
  WHERE e.status = 'paid' AND e.expense_date BETWEEN v_start_date AND v_end_date;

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
    SELECT d.biz_date, SUM(d.order_cnt)::BIGINT AS orders_count, ROUND(SUM(d.gross_amt), 2) AS gross_rev
    FROM (
      SELECT (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date AS biz_date,
             1::BIGINT AS order_cnt,
             (COALESCE(o.gp_amount, 0) + COALESCE(o.platform_fee, 0) +
              CASE WHEN o.merchant_id IS NOT NULL THEN COALESCE(o.merchant_platform_fee, 0) ELSE 0 END)::NUMERIC AS gross_amt
      FROM public.orders o
      WHERE o.status = 'delivered'::public.order_status
        AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
        AND o.payment_status <> 'refunded'::public.payment_status
        AND COALESCE(o.gp_excluded, false) = false
        AND COALESCE(o.gp_exclusion_reason, '') <> 'DUMRI Laundry GP 0% pass-through'
        AND (COALESCE(o.delivered_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
      UNION ALL
      SELECT (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date AS biz_date,
             1::BIGINT AS order_cnt,
             (COALESCE(lo.customer_platform_fee, 0) + COALESCE(lo.merchant_platform_fee, 0))::NUMERIC AS gross_amt
      FROM public.laundry_orders lo
      WHERE lo.status = 'completed'
        AND (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN v_start_date AND v_end_date
    ) d GROUP BY d.biz_date
  ),
  day_exp AS (
    SELECT x.biz_date, ROUND(COALESCE(SUM(x.amt), 0), 2) AS op_exp
    FROM (
      SELECT se.expense_date AS biz_date, se.amount::NUMERIC AS amt
      FROM public.system_operating_expenses se
      WHERE se.status = 'paid' AND se.expense_date BETWEEN v_start_date AND v_end_date
      UNION ALL
      SELECT cp.claim_date AS biz_date, ABS(LEAST(0, cp.platform_net_impact))::NUMERIC AS amt
      FROM public.platform_claim_payouts cp
      WHERE cp.status = 'credited' AND cp.claim_date BETWEEN v_start_date AND v_end_date AND cp.platform_net_impact < 0
    ) x GROUP BY x.biz_date
  ),
  combined_days AS (
    SELECT COALESCE(r.biz_date, e.biz_date) AS biz_date,
           COALESCE(r.orders_count, 0) AS orders_count,
           COALESCE(r.gross_rev, 0) AS gross_rev,
           COALESCE(e.op_exp, 0) AS op_exp
    FROM day_rev r FULL OUTER JOIN day_exp e ON r.biz_date = e.biz_date
  ),
  calc_days AS (
    SELECT c.biz_date, c.orders_count, c.gross_rev, c.op_exp,
      CASE
        WHEN v_policy.vat_mode = 'inclusive' THEN ROUND(c.gross_rev / (1.0 + (v_policy.vat_rate_percent / 100.0)), 2)
        ELSE ROUND(c.gross_rev - ROUND(c.gross_rev * (v_policy.vat_rate_percent / 100.0), 2), 2)
      END AS rev_ex_vat
    FROM combined_days c
  ),
  waterfall_days AS (
    SELECT cd.biz_date, cd.orders_count, cd.gross_rev, cd.rev_ex_vat, cd.op_exp,
           ROUND(cd.rev_ex_vat - cd.op_exp, 2) AS net_before_res,
           CASE
             WHEN (cd.rev_ex_vat - cd.op_exp) > 0 AND v_policy.enable_legal_reserve
               THEN ROUND(ROUND(cd.rev_ex_vat - cd.op_exp, 2) * (v_policy.legal_reserve_percent / 100.0), 2)
             ELSE 0::NUMERIC
           END AS legal_res
    FROM calc_days cd
  ),
  final_days AS (
    SELECT w.biz_date, w.orders_count, w.gross_rev, w.rev_ex_vat, w.op_exp, w.net_before_res,
      CASE
        WHEN w.net_before_res > 0 THEN
          ROUND(ROUND(GREATEST(0, w.net_before_res - w.legal_res) * (v_policy.dividend_pool_percent / 100.0), 2) * (v_share_percent / 100.0), 2)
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
      ) ORDER BY f.biz_date DESC
    ),
    '[]'::jsonb
  ) INTO v_daily_json FROM final_days f;

  RETURN jsonb_build_object(
    'policy', jsonb_build_object(
      'vat_mode', v_policy.vat_mode, 'vat_rate_percent', v_policy.vat_rate_percent,
      'working_capital_percent', v_policy.working_capital_percent, 'dividend_pool_percent', v_policy.dividend_pool_percent,
      'enable_legal_reserve', v_policy.enable_legal_reserve, 'legal_reserve_percent', v_policy.legal_reserve_percent,
      'enable_withholding_tax', v_policy.enable_withholding_tax, 'withholding_tax_percent', v_policy.withholding_tax_percent,
      'founder_share_percent', v_policy.founder_share_percent, 'policy_note', v_policy.policy_note
    ),
    'shareholder', jsonb_build_object(
      'user_id', v_target_user_id, 'display_name', v_share_display_name, 'share_percent', v_share_percent,
      'invested_capital_baht', v_invested_capital, 'is_founder_preview', v_is_founder_preview
    ),
    'period', jsonb_build_object(
      'mode', v_period, 'year', v_year, 'month', v_month,
      'start_date', to_char(v_start_date, 'YYYY-MM-DD'), 'end_date', to_char(v_end_date, 'YYYY-MM-DD')
    ),
    'summary', jsonb_build_object(
      'orders_count', v_orders_count, 'gp_revenue', v_gp_rev, 'customer_platform_fee', v_cust_fee,
      'merchant_platform_fee', v_merch_fee, 'gross_revenue', v_gross_rev, 'vat_amount', v_vat_amt,
      'revenue_ex_vat', v_rev_ex_vat, 'operating_expenses', v_op_exp, 'claims_loss', v_claims_loss,
      'net_profit_before_reserve', v_net_before_res, 'legal_reserve_amount', v_legal_reserve,
      'distributable_profit', v_distributable, 'working_capital_amount', v_working_cap,
      'dividend_pool_amount', v_div_pool, 'investor_gross_dividend', v_inv_gross,
      'investor_wht_amount', v_inv_wht, 'investor_net_dividend', v_inv_net
    ),
    'expense_by_category', v_cat_json,
    'daily_series', v_daily_json,
    'generated_at', now()
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_report(
  p_period_start date,
  p_period_end date
)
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
      (
        count(*)::bigint +
        (
          SELECT count(*)::bigint
          FROM public.laundry_orders lo
          WHERE lo.status = 'completed'
            AND (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN p_period_start AND p_period_end
        )
      ) AS order_count,
      COALESCE(sum(o.subtotal), 0)::numeric AS food_sales,
      (
        COALESCE(sum(COALESCE(o.platform_fee, 0) + CASE WHEN o.merchant_id IS NOT NULL THEN COALESCE(o.merchant_platform_fee, 0) ELSE 0 END), 0) +
        (
          SELECT COALESCE(sum(COALESCE(lo.customer_platform_fee, 0) + COALESCE(lo.merchant_platform_fee, 0)), 0)
          FROM public.laundry_orders lo
          WHERE lo.status = 'completed'
            AND (COALESCE(lo.completed_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN p_period_start AND p_period_end
        )
      )::numeric AS platform_fees,
      COALESCE(sum(o.gp_amount), 0)::numeric AS gp_gross
    FROM public.orders o
    WHERE o.delivered_at >= (p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND o.delivered_at < ((p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND o.status = 'delivered'::public.order_status
      AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
      AND o.payment_status <> 'refunded'::public.payment_status
      AND COALESCE(o.gp_excluded, false) = false
      AND COALESCE(o.gp_exclusion_reason, '') <> 'DUMRI Laundry GP 0% pass-through'
  ),
  ledger_rev AS (
    SELECT
      COALESCE(sum(CASE WHEN l.entry_type = 'gp_reversal' THEN abs(l.amount) ELSE 0 END), 0)::numeric AS reversals,
      COALESCE(sum(CASE WHEN l.account_code = 'tax_reserve' AND l.entry_type = 'gp_allocation' THEN l.amount ELSE 0 END), 0)::numeric AS tax_allocated,
      COALESCE(sum(CASE WHEN l.account_code = 'platform_wallet' AND l.entry_type = 'gp_allocation' THEN l.amount ELSE 0 END), 0)::numeric AS wallet_allocated
    FROM public.platform_financial_ledger l
    WHERE l.created_at >= (p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND l.created_at < ((p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')
  ),
  expense_totals AS (
    SELECT
      COALESCE(sum(se.amount) FILTER (WHERE se.status = 'paid'), 0)::numeric AS approved_total,
      COALESCE(sum(se.amount) FILTER (WHERE se.status = 'pending'), 0)::numeric AS pending_total
    FROM public.system_operating_expenses se
    WHERE se.expense_date BETWEEN p_period_start AND p_period_end
  ),
  claim_losses AS (
    SELECT COALESCE(sum(ABS(LEAST(0, cp.platform_net_impact))), 0)::numeric AS absorbed_loss
    FROM public.platform_claim_payouts cp
    WHERE cp.status = 'credited'
      AND cp.claim_date BETWEEN p_period_start AND p_period_end
  ),
  setting AS (
    SELECT pfs.tax_reserve_percent FROM public.platform_finance_settings pfs WHERE id = 1
  )
  SELECT
    p_period_start, p_period_end, r.order_count, r.food_sales, r.platform_fees, r.gp_gross,
    l.reversals, (r.gp_gross - l.reversals)::numeric,
    (e.approved_total + cl.absorbed_loss)::numeric, e.pending_total,
    (r.platform_fees + r.gp_gross - l.reversals - e.approved_total - cl.absorbed_loss)::numeric,
    s.tax_reserve_percent, l.tax_allocated, l.wallet_allocated
  FROM order_rev r
  CROSS JOIN ledger_rev l
  CROSS JOIN expense_totals e
  CROSS JOIN claim_losses cl
  CROSS JOIN setting s;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_compute_daily_ceo_morning_kpi(
  p_report_date date DEFAULT (((now() AT TIME ZONE 'Asia/Bangkok'::text))::date - 1)
)
RETURNS TABLE(
  report_date date,
  active_users_count integer,
  completed_jobs_count integer,
  cancelled_jobs_count integer,
  total_gmv_thb numeric,
  platform_revenue_thb numeric,
  merchant_payout_total_thb numeric,
  rider_payout_total_thb numeric,
  vat_collected_total_thb numeric
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_start timestamptz := (p_report_date::timestamp AT TIME ZONE 'Asia/Bangkok');
  v_end timestamptz := ((p_report_date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok');
BEGIN
  RETURN QUERY
  WITH day_orders AS (
    SELECT *
    FROM public.orders o
    WHERE COALESCE(o.delivered_at, o.cancelled_at, o.placed_at) >= v_start
      AND COALESCE(o.delivered_at, o.cancelled_at, o.placed_at) < v_end
      AND COALESCE(o.gp_exclusion_reason, '') <> 'DUMRI Laundry GP 0% pass-through'
  ),
  day_laundry AS (
    SELECT *
    FROM public.laundry_orders lo
    WHERE COALESCE(lo.completed_at, lo.updated_at, lo.created_at) >= v_start
      AND COALESCE(lo.completed_at, lo.updated_at, lo.created_at) < v_end
  ),
  active_participants AS (
    SELECT ua.user_id AS uid
    FROM public.app_usage_daily_active ua
    WHERE ua.activity_date = p_report_date AND ua.user_id IS NOT NULL
    UNION
    SELECT customer_id AS uid FROM day_orders WHERE customer_id IS NOT NULL
    UNION
    SELECT merchant_id AS uid FROM day_orders WHERE merchant_id IS NOT NULL
    UNION
    SELECT rider_id AS uid FROM day_orders WHERE rider_id IS NOT NULL
    UNION
    SELECT customer_id AS uid FROM day_laundry WHERE customer_id IS NOT NULL
    UNION
    SELECT merchant_id AS uid FROM day_laundry WHERE merchant_id IS NOT NULL
    UNION
    SELECT leg1_rider_id AS uid FROM day_laundry WHERE leg1_rider_id IS NOT NULL
    UNION
    SELECT leg2_rider_id AS uid FROM day_laundry WHERE leg2_rider_id IS NOT NULL
  )
  SELECT
    p_report_date,
    (SELECT COUNT(*)::integer FROM active_participants) AS active_users_count,
    (
      COUNT(*) FILTER (WHERE status = 'delivered' AND payment_status <> 'refunded')::integer +
      (SELECT COUNT(*)::integer FROM day_laundry WHERE status = 'completed')
    ) AS completed_jobs_count,
    (
      COUNT(*) FILTER (WHERE status IN ('cancelled', 'merchant_rejected'))::integer +
      (SELECT COUNT(*)::integer FROM day_laundry WHERE status = 'cancelled')
    ) AS cancelled_jobs_count,
    ROUND(
      COALESCE(SUM(total_amount) FILTER (WHERE status = 'delivered' AND payment_status <> 'refunded'), 0) +
      (SELECT COALESCE(SUM(total_amount), 0) FROM day_laundry WHERE status = 'completed'),
      2
    ) AS total_gmv_thb,
    ROUND(
      COALESCE(
        SUM(
          COALESCE(gp_amount, 0) + COALESCE(platform_fee, 0) +
          CASE WHEN merchant_id IS NOT NULL THEN COALESCE(merchant_platform_fee, 0) ELSE 0 END
        ) FILTER (WHERE status = 'delivered' AND payment_status <> 'refunded' AND COALESCE(gp_excluded, false) = false),
        0
      ) +
      (
        SELECT COALESCE(SUM(COALESCE(customer_platform_fee, 0) + COALESCE(merchant_platform_fee, 0)), 0)
        FROM day_laundry WHERE status = 'completed'
      ),
      2
    ) AS platform_revenue_thb,
    ROUND(
      COALESCE(SUM(COALESCE(merchant_payout, 0)) FILTER (WHERE status = 'delivered' AND payment_status <> 'refunded'), 0) +
      (SELECT COALESCE(SUM(COALESCE(merchant_payout, 0)), 0) FROM day_laundry WHERE status = 'completed'),
      2
    ) AS merchant_payout_total_thb,
    ROUND(
      COALESCE(SUM(COALESCE(rider_payout, delivery_fee, 0)) FILTER (WHERE status = 'delivered' AND payment_status <> 'refunded'), 0) +
      (SELECT COALESCE(SUM(COALESCE(leg1_delivery_fee, 0) + COALESCE(leg2_delivery_fee, 0)), 0) FROM day_laundry WHERE status = 'completed'),
      2
    ) AS rider_payout_total_thb,
    ROUND(COALESCE(SUM(COALESCE(vat_amount, 0)) FILTER (WHERE status = 'delivered' AND payment_status <> 'refunded'), 0), 2) AS vat_collected_total_thb
  FROM day_orders;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 4) Rule #26 Pre-Acceptance Customer Cancel (even if PromptPay paid while 'placed')
-- -----------------------------------------------------------------------------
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
  v_admin_rec RECORD;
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

  -- If customer already paid PromptPay before merchant accepted, auto-create refund_requests ('requested')
  IF v_ord.payment_status = 'paid'::public.payment_status AND COALESCE(v_ord.total_amount, 0) > 0 THEN
    SELECT p.id INTO v_payment_id
    FROM public.payments p
    WHERE p.order_id = p_order_id
    ORDER BY p.id DESC
    LIMIT 1;

    IF NOT EXISTS (
      SELECT 1 FROM public.refund_requests rr
      WHERE rr.order_id = p_order_id AND rr.status IN ('requested', 'approved', 'paid', 'completed')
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

  PERFORM public.fn_log('CANCEL_ORDER', 'order', p_order_id,
    COALESCE(v_ord.order_no, p_order_id::text) || ' : ' || v_reason);
END;
$function$;

-- -----------------------------------------------------------------------------
-- 5) Scheduled Pre-Orders: Block premature merchant cooking, suppress early siren,
--    and dispatch rider_new_job alerts when T-40m window opens!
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

  SELECT u.status, mp.is_verified, mp.shop_name
  INTO v_user_status, v_verified, v_shop_name
  FROM public.users u
  JOIN public.merchant_profiles mp ON mp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, mp;

  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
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
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้ารับออเดอร์แล้ว', 'ร้านค้ากำลังเตรียมออเดอร์ของคุณ', p_order_id,
      jsonb_build_object('event', 'merchant_accepted', 'order_id', p_order_id, 'order_no', v_o.order_no, 'status', 'merchant_accepted', 'target_app_variant', 'customer'));

  ELSIF p_new = 'merchant_rejected' THEN
    IF v_o.status <> 'placed'::public.order_status THEN RAISE EXCEPTION 'ปฏิเสธได้เฉพาะออเดอร์ที่ยังรอร้านยืนยัน'; END IF;
    IF length(v_reason) < 3 OR length(v_reason) > 500 THEN RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธ 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023'; END IF;
    UPDATE public.orders SET status = 'merchant_rejected'::public.order_status, cancel_reason = v_reason, cancelled_by = v_me, cancelled_at = now() WHERE id = p_order_id;
    UPDATE public.payments SET status = 'rejected', paid_at = NULL WHERE order_id = p_order_id AND status = 'pending';
    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
      INTO v_restore_payload FROM public.order_items oi WHERE oi.order_id = p_order_id AND oi.item_id IS NOT NULL;
    IF jsonb_array_length(v_restore_payload) > 0 THEN PERFORM public.fn_restore_menu_item_stock(v_restore_payload); END IF;
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้าไม่สามารถรับออเดอร์ได้',
      'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status THEN ' หากชำระเงินแล้ว กรุณากดขอคืนเงินในหน้าออเดอร์ได้ทันที' ELSE '' END,
      p_order_id, jsonb_build_object('event', 'merchant_rejected', 'order_id', p_order_id, 'order_no', v_o.order_no, 'status', 'merchant_rejected', 'target_app_variant', 'customer'));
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
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้ากำลังเตรียมอาหาร', 'ร้านค้ารับออเดอร์และเริ่มเตรียมอาหารให้คุณแล้ว', p_order_id,
      jsonb_build_object('event', 'order_preparing', 'order_id', p_order_id, 'order_no', v_o.order_no, 'status', 'preparing', 'target_app_variant', 'customer'));

  ELSIF p_new = 'ready_for_pickup' THEN
    IF v_o.status = 'rider_assigned'::public.order_status THEN
      IF v_o.ready_at IS NOT NULL THEN RAISE EXCEPTION 'แจ้งอาหารพร้อมรับไปแล้ว'; END IF;
      UPDATE public.orders SET ready_at = now() WHERE id = p_order_id;
      IF v_o.rider_id IS NOT NULL THEN
        INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
        VALUES (v_o.rider_id, 'order'::public.notif_type, '🍽️ อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
          'ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text) || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' ทำเสร็จแล้ว เข้ารับได้เลย',
          p_order_id, jsonb_build_object('event', 'rider_food_ready', 'order_id', p_order_id, 'order_no', v_o.order_no, 'shop_name', COALESCE(v_shop_name, ''), 'channel_id', 'dumri-orders-alert-v2', 'target_app_variant', 'rider'));
      END IF;
      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (v_o.customer_id, 'order'::public.notif_type, 'อาหารพร้อมรับแล้ว', 'ร้านค้าเตรียมอาหารเสร็จแล้ว ไรเดอร์กำลังเข้ารับอาหาร', p_order_id,
        jsonb_build_object('event', 'order_ready_for_pickup', 'order_id', p_order_id, 'order_no', v_o.order_no, 'status', 'ready_for_pickup', 'target_app_variant', 'customer'));
    ELSIF v_o.status = 'preparing'::public.order_status THEN
      UPDATE public.orders SET status = 'ready_for_pickup'::public.order_status, ready_at = now() WHERE id = p_order_id;
      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (v_o.customer_id, 'order'::public.notif_type,
        CASE WHEN COALESCE(v_o.delivery_mode, 'delivery') = 'pickup' THEN '🛍️ อาหารทำเสร็จแล้ว มารับที่ร้านได้เลย!' ELSE 'อาหารพร้อมรับแล้ว' END,
        CASE WHEN COALESCE(v_o.delivery_mode, 'delivery') = 'pickup' THEN 'ร้าน ' || COALESCE(v_shop_name, '') || ' เตรียมอาหารเสร็จเรียบร้อยแล้ว เชิญรับที่หน้าร้านได้เลยครับ' ELSE 'ร้านค้าเตรียมอาหารเสร็จแล้ว' END,
        p_order_id,
        jsonb_build_object('event', 'order_ready_for_pickup', 'order_id', p_order_id, 'order_no', v_o.order_no, 'status', 'ready_for_pickup', 'delivery_mode', COALESCE(v_o.delivery_mode, 'delivery'), 'target_app_variant', 'customer'));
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

CREATE OR REPLACE FUNCTION public.fn_trg_orders_notify_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_order_no TEXT;
  v_shop_name TEXT;
  v_service TEXT;
  v_delivery_mode TEXT;
  v_req_vehicle TEXT;
  v_is_paid_or_cash BOOLEAN;
  v_sched_ready BOOLEAN;
  v_emit_rider_pool BOOLEAN := false;
  v_is_ready_pool BOOLEAN := false;
  v_job_title TEXT;
  v_job_body TEXT;
  v_rider_rec RECORD;
BEGIN
  v_order_no := COALESCE(NEW.order_no, '#' || NEW.id::TEXT);
  v_service := lower(COALESCE(NEW.service_type, 'food'));
  v_delivery_mode := lower(COALESCE(NEW.delivery_mode, 'delivery'));
  v_req_vehicle := CASE
    WHEN v_service = 'food' THEN 'motorcycle'
    ELSE lower(COALESCE(NULLIF(btrim(NEW.vehicle_type), ''), 'motorcycle'))
  END;
  v_is_paid_or_cash := (
    NEW.payment_method = 'cash'::public.payment_method
    OR NEW.payment_status = 'paid'::public.payment_status
  );
  v_sched_ready := (
    COALESCE(NEW.is_scheduled, false) = false
    OR (NEW.rider_dispatch_at IS NOT NULL AND now() >= NEW.rider_dispatch_at)
    OR NEW.rider_scheduled_dispatched_at IS NOT NULL
  );

  -- Case A: Merchant PromptPay Paid (suppress premature cooking siren on future scheduled orders!)
  IF TG_OP = 'UPDATE'
     AND NEW.merchant_id IS NOT NULL
     AND NEW.status = 'placed'::public.order_status
     AND (
       OLD.status = 'pending_payment'::public.order_status
       OR (
         OLD.payment_status IS DISTINCT FROM 'paid'::public.payment_status
         AND NEW.payment_status = 'paid'::public.payment_status
       )
     ) THEN
    IF COALESCE(NEW.is_scheduled, false) = true
       AND NEW.merchant_alert_at IS NOT NULL
       AND now() < NEW.merchant_alert_at THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        NEW.merchant_id,
        'order'::public.notif_type,
        '📅 ชำระเงินออเดอร์สั่งล่วงหน้าแล้ว',
        'ออเดอร์ ' || v_order_no || ' นัดรับ ' || to_char(NEW.scheduled_for AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI') ||
          ' น. (ระบบจะส่งเสียงเตือนให้เริ่มทำเวลา ' || to_char(NEW.merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.)',
        NEW.id,
        jsonb_build_object(
          'event', 'merchant_scheduled_order_paid_booked',
          'order_id', NEW.id,
          'order_no', NEW.order_no,
          'is_scheduled', true,
          'scheduled_for', NEW.scheduled_for,
          'merchant_alert_at', NEW.merchant_alert_at,
          'target_app_variant', 'merchant'
        )
      );
    ELSE
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        NEW.merchant_id,
        'order'::public.notif_type,
        '🔔 ออเดอร์ชำระเงินแล้ว! พร้อมรับงาน',
        'ออเดอร์ ' || v_order_no || ' ยอด ฿' || round(COALESCE(NEW.total_amount, 0))::TEXT || ' ชำระพร้อมเพย์เรียบร้อย กดรับออเดอร์ได้เลย',
        NEW.id,
        jsonb_build_object(
          'event', 'merchant_new_order_paid',
          'order_id', NEW.id,
          'order_no', NEW.order_no,
          'total_amount', NEW.total_amount,
          'subtotal', NEW.subtotal,
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'merchant'
        )
      );
    END IF;
  END IF;

  -- Case B: Online Verified Riders New Job Pool (strictly vehicle-matched: motorcycle vs car!)
  IF NEW.rider_id IS NULL AND v_is_paid_or_cash AND v_sched_ready THEN
    IF v_service = 'food' AND v_delivery_mode = 'delivery' THEN
      IF TG_OP = 'UPDATE' AND (
        (
          NEW.status = 'preparing'::public.order_status
          AND OLD.status IS DISTINCT FROM 'preparing'::public.order_status
        )
        OR (
          NEW.status = 'ready_for_pickup'::public.order_status
          AND OLD.status IS DISTINCT FROM 'ready_for_pickup'::public.order_status
        )
      ) THEN
        v_emit_rider_pool := true;
        IF NEW.status = 'ready_for_pickup'::public.order_status THEN
          v_is_ready_pool := true;
        END IF;
      ELSIF TG_OP = 'INSERT' AND NEW.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status) THEN
        v_emit_rider_pool := true;
        IF NEW.status = 'ready_for_pickup'::public.order_status THEN
          v_is_ready_pool := true;
        END IF;
      END IF;
    ELSIF v_service IN ('ride', 'mart', 'parcel', 'express') THEN
      IF (TG_OP = 'INSERT' AND NEW.status = 'placed'::public.order_status)
         OR (
           TG_OP = 'UPDATE'
           AND NEW.status = 'placed'::public.order_status
           AND OLD.status IS DISTINCT FROM 'placed'::public.order_status
         ) THEN
        v_emit_rider_pool := true;
      END IF;
    END IF;
  END IF;

  IF v_emit_rider_pool THEN
    IF NEW.merchant_id IS NOT NULL THEN
      SELECT mp.shop_name INTO v_shop_name
      FROM public.merchant_profiles mp
      WHERE mp.user_id = NEW.merchant_id
      LIMIT 1;
    END IF;

    IF v_is_ready_pool THEN
      v_job_title := '🍽️ อาหารทำเสร็จแล้ว พร้อมรับทันที!';
      v_job_body := 'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' พร้อมรับแล้ว ค่ารอบ ฿' || COALESCE(NEW.rider_payout, 15)::TEXT;
    ELSIF v_service = 'ride' THEN
      v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚗 มีงานเรียกรถยนต์ใหม่!' ELSE '🛵 มีงานเรียกรถมอเตอร์ไซค์ใหม่!' END;
      v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(NEW.rider_payout, 20)::TEXT || ' กดเปิดรับงานได้ทันที';
    ELSIF v_service IN ('mart', 'parcel', 'express') THEN
      v_job_title := CASE WHEN v_req_vehicle = 'car' THEN '🚚 มีงานส่งของ/พัสดุ (รถยนต์) ใหม่!' ELSE '📦 มีงานฝากซื้อ/ส่งพัสดุใหม่!' END;
      v_job_body := 'งาน ' || v_order_no || ' ค่ารอบ ฿' || COALESCE(NEW.rider_payout, 20)::TEXT || ' กดเปิดรับงานได้ทันที';
    ELSE
      v_job_title := '🍔 ออเดอดำริมาแล้วนะครับ!';
      v_job_body := 'งานส่งอาหาร ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' ค่ารอบ ฿' || COALESCE(NEW.rider_payout, 15)::TEXT;
    END IF;

    FOR v_rider_rec IN
      SELECT u.id AS rider_uid
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND (
          CASE
            WHEN rp.vehicle_type = 'dual' THEN COALESCE(NULLIF(rp.active_vehicle_type, ''), 'motorcycle')
            WHEN rp.vehicle_type = 'car' THEN 'car'
            ELSE 'motorcycle'
          END
        ) = v_req_vehicle
        AND (
          SELECT COUNT(*)
          FROM public.orders ao
          WHERE ao.rider_id = u.id
            AND COALESCE(ao.delivery_mode, 'delivery') <> 'pickup'
            AND ao.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status)
        ) < 3
      ORDER BY u.id ASC
      LIMIT 30
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rider_rec.rider_uid,
        'order'::public.notif_type,
        v_job_title,
        v_job_body,
        NEW.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'order_id', NEW.id,
          'order_no', NEW.order_no,
          'service_type', v_service,
          'vehicle_type', v_req_vehicle,
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', NEW.rider_payout,
          'distance_km', NEW.distance_km,
          'payment_method', NEW.payment_method::text,
          'subtotal', NEW.subtotal,
          'platform_fee', COALESCE(NEW.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
    END LOOP;
  END IF;

  -- Case C: Assigned Rider Food Ready
  IF TG_OP = 'UPDATE'
     AND NEW.rider_id IS NOT NULL
     AND NEW.status = 'ready_for_pickup'::public.order_status
     AND OLD.status IS DISTINCT FROM 'ready_for_pickup'::public.order_status THEN
    IF v_shop_name IS NULL AND NEW.merchant_id IS NOT NULL THEN
      SELECT mp.shop_name INTO v_shop_name
      FROM public.merchant_profiles mp
      WHERE mp.user_id = NEW.merchant_id
      LIMIT 1;
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      NEW.rider_id,
      'order'::public.notif_type,
      '🍽️ อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
      'ออเดอร์ ' || v_order_no || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' ทำเสร็จแล้ว เข้ารับได้เลย',
      NEW.id,
      jsonb_build_object(
        'event', 'rider_food_ready',
        'order_id', NEW.id,
        'order_no', NEW.order_no,
        'shop_name', COALESCE(v_shop_name, ''),
        'channel_id', 'dumri-orders-alert-v2',
        'target_app_variant', 'rider'
      )
    );
  END IF;

  RETURN NEW;
EXCEPTION
  WHEN OTHERS THEN
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_process_scheduled_orders()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  r RECORD;
  d RECORD;
  v_rider RECORD;
  v_shop_name TEXT;
  v_m_cnt INT := 0;
  v_r_cnt INT := 0;
BEGIN
  -- 1) Alert Merchant at T-55m (only for cash or already-paid PromptPay orders)
  FOR r IN
    SELECT id, order_no, merchant_id, scheduled_for, rider_dispatch_at, delivery_mode, total_amount, subtotal
    FROM public.orders
    WHERE is_scheduled = true
      AND status = 'placed'::public.order_status
      AND (payment_method = 'cash'::public.payment_method OR payment_status = 'paid'::public.payment_status)
      AND merchant_scheduled_notified_at IS NULL
      AND merchant_alert_at IS NOT NULL
      AND merchant_alert_at <= now()
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET merchant_scheduled_notified_at = now()
    WHERE id = r.id;

    v_m_cnt := v_m_cnt + 1;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      r.merchant_id,
      'order'::public.notif_type,
      '⏰ ถึงเวลาเตรียมออเดอร์สั่งล่วงหน้า #' || COALESCE(r.order_no, r.id::text),
      'ลูกค้านัดรับ ' || to_char(r.scheduled_for AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.' ||
        CASE
          WHEN r.delivery_mode = 'delivery'
            THEN ' • ไรเดอร์เข้ารับเวลา ' || to_char(r.rider_dispatch_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.'
          ELSE ' • ลูกค้ารับเองที่ร้าน'
        END,
      r.id,
      jsonb_build_object(
        'event', 'merchant_new_order_paid',
        'order_id', r.id,
        'order_no', r.order_no,
        'scheduled_alert', true,
        'total_amount', r.total_amount,
        'subtotal', r.subtotal,
        'channel_id', 'dumri-orders-alert-v2',
        'target_app_variant', 'merchant'
      )
    );
  END LOOP;

  -- 2) Dispatch to Online Verified Motorcycle Riders at T-40m AND emit rider_new_job voice/push alerts!
  FOR d IN
    SELECT id, order_no, merchant_id, rider_payout, distance_km, payment_method, subtotal, platform_fee, status
    FROM public.orders
    WHERE is_scheduled = true
      AND delivery_mode = 'delivery'
      AND (payment_method = 'cash'::public.payment_method OR payment_status = 'paid'::public.payment_status)
      AND status IN (
        'merchant_accepted'::public.order_status,
        'preparing'::public.order_status,
        'ready_for_pickup'::public.order_status
      )
      AND rider_id IS NULL
      AND rider_scheduled_dispatched_at IS NULL
      AND rider_dispatch_at IS NOT NULL
      AND rider_dispatch_at <= now()
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET rider_scheduled_dispatched_at = now()
    WHERE id = d.id;

    v_r_cnt := v_r_cnt + 1;
    v_shop_name := NULL;
    IF d.merchant_id IS NOT NULL THEN
      SELECT mp.shop_name INTO v_shop_name
      FROM public.merchant_profiles mp WHERE mp.user_id = d.merchant_id LIMIT 1;
    END IF;

    FOR v_rider IN
      SELECT u.id AS rider_uid
      FROM public.users u
      JOIN public.rider_profiles rp ON rp.user_id = u.id
      WHERE u.role = 'rider'::public.user_role
        AND u.status = 'active'::public.user_status
        AND rp.is_verified = true
        AND rp.is_online = true
        AND (
          CASE
            WHEN rp.vehicle_type = 'dual' THEN COALESCE(NULLIF(rp.active_vehicle_type, ''), 'motorcycle')
            WHEN rp.vehicle_type = 'car' THEN 'car'
            ELSE 'motorcycle'
          END
        ) = 'motorcycle'
      ORDER BY u.id ASC
      LIMIT 30
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        v_rider.rider_uid,
        'order'::public.notif_type,
        '⏰ งานสั่งล่วงหน้าพร้อมให้รับแล้ว!',
        'งานส่งอาหาร ' || COALESCE(d.order_no, '#' || d.id::text) || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') ||
          ' ค่ารอบ ฿' || COALESCE(d.rider_payout, 15)::text,
        d.id,
        jsonb_build_object(
          'event', 'rider_new_job',
          'order_id', d.id,
          'order_no', d.order_no,
          'service_type', 'food',
          'vehicle_type', 'motorcycle',
          'shop_name', COALESCE(v_shop_name, ''),
          'rider_payout', d.rider_payout,
          'distance_km', d.distance_km,
          'payment_method', d.payment_method::text,
          'subtotal', d.subtotal,
          'platform_fee', COALESCE(d.platform_fee, 2),
          'channel_id', 'dumri-orders-alert-v2',
          'target_app_variant', 'rider'
        )
      );
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'merchant_alerted', v_m_cnt,
    'rider_dispatched', v_r_cnt,
    'ran_at', now()
  );
END;
$function$;

-- -----------------------------------------------------------------------------
-- 6) Rule #26 Customer No-Show Return: Atomic SQL Phone Ban + Claim Payout
-- -----------------------------------------------------------------------------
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
  IF v_photo = '' OR (v_photo !~ '/storage/v1/object/(public|sign)/delivery-proofs/' AND v_photo !~ '^[0-9]+/') THEN
    RAISE EXCEPTION 'หลักฐานรูปคืนอาหารต้องอัปโหลดผ่านระบบถ่ายภาพของแอปเท่านั้น' USING ERRCODE = '22023';
  END IF;
  IF p_rider_lat IS NULL OR p_rider_lng IS NULL OR NOT (p_rider_lat BETWEEN -90 AND 90) OR NOT (p_rider_lng BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'พิกัด GPS ไม่ถูกต้อง กรุณาเปิด GPS จริงก่อนทำรายการ' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ' USING ERRCODE = '42501'; END IF;
  IF v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่สามารถทำรายการคืนสินค้าได้' USING ERRCODE = '22023';
  END IF;
  IF now() < COALESCE(v_o.picked_up_at, v_o.placed_at) + interval '10 minutes' THEN
    RAISE EXCEPTION 'ต้องรอครบ 10 นาทีจริงนับจากเวลารับอาหารก่อนจึงจะส่งคืนร้านและเบิกเคลมได้' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_claim_payouts WHERE order_id = v_o.id AND claim_type = 'no_show_return_shop') THEN
    RAISE EXCEPTION 'ออเดอร์นี้บันทึกการเคลมไปแล้ว' USING ERRCODE = '23505';
  END IF;

  SELECT COALESCE(v_o.pickup_lat, mp.lat), COALESCE(v_o.pickup_lng, mp.lng)
  INTO v_shop_lat, v_shop_lng
  FROM public.merchant_profiles mp WHERE mp.user_id = v_o.merchant_id;
  IF v_shop_lat IS NULL OR v_shop_lng IS NULL THEN
    v_shop_lat := v_o.pickup_lat;
    v_shop_lng := v_o.pickup_lng;
  END IF;
  IF v_shop_lat IS NOT NULL AND v_shop_lng IS NOT NULL THEN
    v_dist_km := public.fn_distance_km(v_shop_lat, v_shop_lng, p_rider_lat::numeric, p_rider_lng::numeric);
    IF v_dist_km > 0.25 THEN
      RAISE EXCEPTION 'พิกัด GPS ของคุณยังไม่ถึงร้านค้า (ห่าง % กม. • ต้องอยู่ภายใน 250 เมตร)', round(v_dist_km, 2) USING ERRCODE = '22023';
    END IF;
  END IF;

  v_rider_fee := GREATEST(0, COALESCE(v_o.rider_payout, v_o.delivery_fee, 0))::numeric(12,2);

  IF v_o.payment_method = 'cash'::public.payment_method AND COALESCE(v_o.service_type, 'food') = 'food' THEN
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
  v_reason := format('ลูกค้าไม่รับสายครบ %s สาย และรอครบ %s นาที (GPS ถึงร้าน + รูปถ่ายยืนยันแล้ว • เลขเคลม %s)', p_call_count, GREATEST(10, floor(p_waited_seconds / 60.0)::int), v_claim_code);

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

  -- Atomically ban customer phone inside the same SQL transaction (Rule #26)!
  SELECT COALESCE(NULLIF(btrim(v_o.contact_phone), ''), u.phone)
  INTO v_cust_phone
  FROM public.users u
  WHERE u.id = v_o.customer_id;

  v_norm_ban_phone := public.fn_normalize_thai_phone(COALESCE(v_cust_phone, v_o.contact_phone, ''));
  IF v_norm_ban_phone <> '' AND length(v_norm_ban_phone) >= 9 THEN
    v_disp_ban_phone := COALESCE(NULLIF(btrim(v_cust_phone), ''), v_norm_ban_phone);
    INSERT INTO public.banned_phones (
      normalized_phone, display_phone, is_banned, cash_restricted, ban_count,
      last_order_no, last_reason, banned_at, banned_by_name, updated_at
    ) VALUES (
      v_norm_ban_phone, v_disp_ban_phone, true, true, 1,
      COALESCE(v_o.order_no, '#' || v_o.id::text), v_reason, now(), v_rider_name, now()
    )
    ON CONFLICT (normalized_phone) DO UPDATE
    SET is_banned = true,
        cash_restricted = true,
        ban_count = COALESCE(public.banned_phones.ban_count, 0) + 1,
        last_order_no = EXCLUDED.last_order_no,
        last_reason = EXCLUDED.last_reason,
        banned_at = now(),
        banned_by_name = EXCLUDED.banned_by_name,
        updated_at = now();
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
    'phone_banned', (v_norm_ban_phone <> ''),
    'rider_delivery_fee_comp', v_rider_fee,
    'rider_food_reimbursement', v_rider_food,
    'merchant_food_payout_comp', v_merchant_comp,
    'payment_collected_by_platform', v_collected,
    'total_claim_payout', v_total_payout,
    'platform_net_impact', v_net_impact
  );
END;
$function$;

-- -----------------------------------------------------------------------------
-- 7) Dual-Vehicle Active Mode Switcher RPC & Partner Change Request Dual Fields
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_switch_active_vehicle(p_target_vehicle text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_target text := lower(btrim(COALESCE(p_target_vehicle, '')));
  v_rp public.rider_profiles%ROWTYPE;
  v_active_orders int := 0;
  v_active_laundry int := 0;
  v_new_plate text;
  v_new_model text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบด้วยบัญชีไรเดอร์' USING ERRCODE = '42501';
  END IF;
  IF v_target NOT IN ('motorcycle', 'car') THEN
    RAISE EXCEPTION 'ประเภทรถที่เลือกไม่ถูกต้อง (ต้องเป็น motorcycle หรือ car)' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_rp FROM public.rider_profiles WHERE user_id = v_me FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบโปรไฟล์ไรเดอร์' USING ERRCODE = 'P0002';
  END IF;

  IF v_rp.vehicle_type <> 'dual'
     AND NOT (NULLIF(btrim(COALESCE(v_rp.motorcycle_plate, '')), '') IS NOT NULL
              AND NULLIF(btrim(COALESCE(v_rp.car_plate, '')), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'บัญชีของคุณลงทะเบียนรถไว้ 1 คัน หากต้องการเพิ่มรถคันที่ 2 กรุณาทำเรื่องแก้ไขข้อมูลยานพาหนะในหน้าโปรไฟล์' USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*)::int INTO v_active_orders
  FROM public.orders o
  WHERE o.rider_id = v_me
    AND COALESCE(o.delivery_mode, 'delivery') <> 'pickup'
    AND o.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status);

  SELECT COUNT(*)::int INTO v_active_laundry
  FROM public.laundry_orders lo
  WHERE lo.status NOT IN ('completed', 'cancelled')
    AND (
      (lo.leg1_rider_id = v_me AND lo.leg1_status IN ('assigned', 'picked_up'))
      OR (lo.leg2_rider_id = v_me AND lo.leg2_status IN ('assigned', 'picked_up'))
    );

  IF (v_active_orders + v_active_laundry) > 0 THEN
    RAISE EXCEPTION 'ไม่สามารถสลับประเภทรถระหว่างมีงานค้างอยู่ (% งาน) กรุณาส่งงานปัจจุบันให้เสร็จสิ้นก่อนครับ',
      (v_active_orders + v_active_laundry) USING ERRCODE = '22023';
  END IF;

  v_new_plate := CASE
    WHEN v_target = 'car' THEN COALESCE(NULLIF(btrim(v_rp.car_plate), ''), v_rp.vehicle_plate)
    ELSE COALESCE(NULLIF(btrim(v_rp.motorcycle_plate), ''), v_rp.vehicle_plate)
  END;
  v_new_model := CASE
    WHEN v_target = 'car' THEN COALESCE(NULLIF(btrim(v_rp.car_model), ''), v_rp.vehicle_model)
    ELSE COALESCE(NULLIF(btrim(v_rp.motorcycle_model), ''), v_rp.vehicle_model)
  END;

  UPDATE public.rider_profiles
  SET vehicle_type = 'dual',
      active_vehicle_type = v_target,
      vehicle_plate = v_new_plate,
      vehicle_model = v_new_model
  WHERE user_id = v_me;

  RETURN jsonb_build_object(
    'ok', true,
    'vehicle_type', 'dual',
    'active_vehicle_type', v_target,
    'vehicle_plate', v_new_plate,
    'vehicle_model', v_new_model
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_switch_active_vehicle(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_switch_active_vehicle(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_resolve_partner_change_request(
  p_request_id bigint,
  p_approve boolean,
  p_reject_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('users.verify');
  v_admin_name text := 'Admin';
  v_req public.partner_profile_change_requests%ROWTYPE;
  v_rd jsonb;
  v_reason text := btrim(COALESCE(p_reject_reason, ''));
  v_new_phone text;
  v_new_name text;
  v_support_path text;
BEGIN
  IF NOT public.fn_is_non_investor_admin() THEN
    RAISE EXCEPTION 'เฉพาะแอดมินเท่านั้นที่สามารถอนุมัติการแก้ไขข้อมูลสำคัญได้' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_approve IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลการพิจารณาคำขอไม่ครบถ้วน' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), 'Admin #' || v_me::text)
    INTO v_admin_name
  FROM public.users WHERE id = v_me;

  SELECT * INTO v_req
  FROM public.partner_profile_change_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบคำขอแก้ไขข้อมูลนี้' USING ERRCODE = 'P0002';
  END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'คำขอนี้ได้รับการพิจารณาไปแล้ว' USING ERRCODE = '22023';
  END IF;

  v_rd := COALESCE(v_req.requested_data, '{}'::jsonb);

  IF NOT p_approve THEN
    IF length(v_reason) < 3 THEN
      RAISE EXCEPTION 'กรุณาระบุเหตุผลที่ไม่อนุมัติอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
    END IF;

    UPDATE public.partner_profile_change_requests
    SET status = 'rejected',
        rejection_reason = v_reason,
        reviewed_by = v_me,
        reviewed_by_name = v_admin_name,
        reviewed_at = now(),
        updated_at = now()
    WHERE id = p_request_id;

    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_req.partner_user_id,
      'approval'::public.notif_type,
      '❌ คำขอแก้ไขข้อมูลสำคัญไม่ผ่านการอนุมัติ',
      'รหัสคำขอ ' || v_req.request_code || ' ไม่อนุมัติเนื่องจาก: ' || v_reason,
      jsonb_build_object(
        'event', 'partner_profile_edit_rejected',
        'request_id', p_request_id,
        'request_code', v_req.request_code,
        'reason', v_reason,
        'target_app_variant', v_req.partner_role
      )
    );

    PERFORM public.fn_log('REJECT_PARTNER_EDIT', v_req.partner_role, v_req.partner_user_id, v_req.request_code || ': ' || left(v_reason, 200));
    RETURN jsonb_build_object('ok', true, 'id', p_request_id, 'status', 'rejected');
  END IF;

  IF v_req.partner_role = 'merchant' THEN
    v_new_name := NULLIF(btrim(COALESCE(v_rd->>'owner_name', '')), '');
    v_new_phone := NULLIF(public.fn_normalize_thai_phone(COALESCE(v_rd->>'phone', '')), '');

    UPDATE public.merchant_profiles mp
    SET phone = COALESCE(v_new_phone, mp.phone),
        bank_name = COALESCE(NULLIF(btrim(v_rd->>'bank_name'), ''), mp.bank_name),
        bank_account = COALESCE(NULLIF(btrim(v_rd->>'bank_account'), ''), mp.bank_account),
        bank_account_name = COALESCE(NULLIF(btrim(v_rd->>'bank_account_name'), ''), mp.bank_account_name),
        address_text = COALESCE(NULLIF(btrim(v_rd->>'address_text'), ''), mp.address_text),
        lat = CASE
          WHEN (v_rd ? 'lat') AND NULLIF(btrim(v_rd->>'lat'), '') IS NOT NULL AND (v_rd->>'lat')::numeric <> 0
          THEN (v_rd->>'lat')::numeric
          ELSE mp.lat
        END,
        lng = CASE
          WHEN (v_rd ? 'lng') AND NULLIF(btrim(v_rd->>'lng'), '') IS NOT NULL AND (v_rd->>'lng')::numeric <> 0
          THEN (v_rd->>'lng')::numeric
          ELSE mp.lng
        END
    WHERE mp.user_id = v_req.partner_user_id;
  ELSE
    v_new_name := NULLIF(btrim(COALESCE(v_rd->>'full_name', '')), '');
    v_new_phone := NULLIF(public.fn_normalize_thai_phone(COALESCE(v_rd->>'phone', '')), '');

    UPDATE public.rider_profiles rp
    SET license_no = COALESCE(NULLIF(btrim(v_rd->>'license_no'), ''), rp.license_no),
        vehicle_plate = COALESCE(NULLIF(btrim(v_rd->>'vehicle_plate'), ''), rp.vehicle_plate),
        vehicle_type = COALESCE(NULLIF(btrim(v_rd->>'vehicle_type'), ''), rp.vehicle_type),
        vehicle_model = COALESCE(NULLIF(btrim(v_rd->>'vehicle_model'), ''), rp.vehicle_model),
        motorcycle_plate = COALESCE(NULLIF(btrim(v_rd->>'motorcycle_plate'), ''), rp.motorcycle_plate),
        motorcycle_model = COALESCE(NULLIF(btrim(v_rd->>'motorcycle_model'), ''), rp.motorcycle_model),
        motorcycle_license_no = COALESCE(NULLIF(btrim(v_rd->>'motorcycle_license_no'), ''), rp.motorcycle_license_no),
        car_plate = COALESCE(NULLIF(btrim(v_rd->>'car_plate'), ''), rp.car_plate),
        car_model = COALESCE(NULLIF(btrim(v_rd->>'car_model'), ''), rp.car_model),
        car_license_no = COALESCE(NULLIF(btrim(v_rd->>'car_license_no'), ''), rp.car_license_no),
        active_vehicle_type = CASE
          WHEN COALESCE(NULLIF(btrim(v_rd->>'vehicle_type'), ''), rp.vehicle_type) = 'dual'
          THEN COALESCE(NULLIF(btrim(v_rd->>'active_vehicle_type'), ''), rp.active_vehicle_type, 'motorcycle')
          ELSE rp.active_vehicle_type
        END,
        bank_name = COALESCE(NULLIF(btrim(v_rd->>'bank_name'), ''), rp.bank_name),
        bank_account = COALESCE(NULLIF(btrim(v_rd->>'bank_account'), ''), rp.bank_account),
        bank_account_name = COALESCE(NULLIF(btrim(v_rd->>'bank_account_name'), ''), rp.bank_account_name),
        vehicle_photo_url = COALESCE(NULLIF(btrim(v_rd->>'vehicle_photo_url'), ''), rp.vehicle_photo_url)
    WHERE rp.user_id = v_req.partner_user_id;
  END IF;

  UPDATE public.users u
  SET full_name = COALESCE(v_new_name, u.full_name),
      phone = CASE
        WHEN v_new_phone IS NOT NULL AND length(v_new_phone) >= 9
             AND NOT EXISTS (
               SELECT 1 FROM public.users u2
               WHERE u2.id <> u.id AND u2.role = u.role AND u2.phone = v_new_phone
             )
        THEN v_new_phone
        ELSE u.phone
      END,
      updated_at = now()
  WHERE u.id = v_req.partner_user_id;

  FOR v_support_path IN
    SELECT DISTINCT val
    FROM unnest(ARRAY[
      NULLIF(btrim(COALESCE(v_rd->>'supporting_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'driver_license_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'motorcycle_license_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'car_license_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'passbook_photo_url', '')), '')
    ]) AS val
    WHERE val IS NOT NULL AND val !~* '^https?://' AND val !~* '^file://'
  LOOP
    INSERT INTO public.storage_cleanup_queue (bucket_id, object_path, reason)
    VALUES ('kyc-documents', v_support_path, 'rule_16a_partner_edit_approved')
    ON CONFLICT DO NOTHING;
  END LOOP;

  UPDATE public.partner_profile_change_requests
  SET status = 'approved',
      reviewed_by = v_me,
      reviewed_by_name = v_admin_name,
      reviewed_at = now(),
      updated_at = now()
  WHERE id = p_request_id;

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    v_req.partner_user_id,
    'approval'::public.notif_type,
    '✅ อนุมัติการแก้ไขข้อมูลสำคัญเรียบร้อยแล้ว',
    'รหัสคำขอ ' || v_req.request_code || ' ได้รับการอนุมัติจากแอดมินแล้ว ข้อมูลใหม่มีผลใช้งานทันที',
    jsonb_build_object(
      'event', 'partner_profile_edit_approved',
      'request_id', p_request_id,
      'request_code', v_req.request_code,
      'target_app_variant', v_req.partner_role
    )
  );

  PERFORM public.fn_log('APPROVE_PARTNER_EDIT', v_req.partner_role, v_req.partner_user_id, v_req.request_code);
  RETURN jsonb_build_object('ok', true, 'id', p_request_id, 'status', 'approved');
END;
$function$;

COMMIT;
