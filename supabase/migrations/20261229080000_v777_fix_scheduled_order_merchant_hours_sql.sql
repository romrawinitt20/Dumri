-- v7.77 Hotfix: Fix `record "m" has no field "open_time"` in public.fn_place_food_order_v2
-- Root cause: `m` is `public.merchant_profiles%ROWTYPE`, which has no `open_time` / `close_time` columns.
-- Opening hours live in `public.merchant_hours` (merchant_id, weekday, open_time, close_time, is_open).
-- Aligns scheduled pre-order validation with `fn_eval_merchant_schedule_bkk` (overnight/day-off/24h)
-- and `src/utils/scheduledOrder.ts` (default 08:00-21:00 fallback when no `merchant_hours` row exists).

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
  v_user_role public.user_role;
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
  v_sched_dow SMALLINT;
  v_sched_min INT;
  v_mh_is_open BOOLEAN;
  v_mh_open_time TIME;
  v_mh_close_time TIME;
  v_eval_open BOOLEAN := false;
  v_eval_alert BOOLEAN := false;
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
  SELECT u.role, u.phone INTO v_user_role, v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND OR v_user_role <> 'customer'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะบัญชีลูกค้าที่พร้อมใช้งานเท่านั้นที่สั่งซื้อได้' USING ERRCODE = '42501';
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

    v_sched_bkk := timezone('Asia/Bangkok', p_scheduled_for);
    v_sched_dow := EXTRACT(DOW FROM v_sched_bkk)::smallint;
    v_sched_min := EXTRACT(HOUR FROM v_sched_bkk)::int * 60 + EXTRACT(MINUTE FROM v_sched_bkk)::int;

    SELECT mh.is_open, mh.open_time, mh.close_time
      INTO v_mh_is_open, v_mh_open_time, v_mh_close_time
    FROM public.merchant_hours mh
    WHERE mh.merchant_id = p_merchant_id
      AND mh.weekday = v_sched_dow
    LIMIT 1;

    IF FOUND THEN
      IF NOT COALESCE(v_mh_is_open, true) THEN
        SELECT is_within_hours INTO v_eval_alert
        FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, v_merchant_alert_at)
        LIMIT 1;
        SELECT is_within_hours INTO v_eval_open
        FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, p_scheduled_for - INTERVAL '1 minute')
        LIMIT 1;
        IF NOT COALESCE(v_eval_alert, false) OR NOT COALESCE(v_eval_open, false) THEN
          RAISE EXCEPTION 'ร้านค้าปิดทำการในวันและเวลาที่เลือก กรุณาเลือกวันหรือเวลานัดรับอื่น' USING ERRCODE = '22023';
        END IF;
      ELSE
        v_open_min := EXTRACT(HOUR FROM v_mh_open_time)::int * 60 + EXTRACT(MINUTE FROM v_mh_open_time)::int;
        v_close_min := EXTRACT(HOUR FROM v_mh_close_time)::int * 60 + EXTRACT(MINUTE FROM v_mh_close_time)::int;
        IF v_open_min = v_close_min THEN
          -- Equal open/close (e.g. 00:00 - 00:00) = 24h shop
          NULL;
        ELSIF v_close_min > v_open_min THEN
          IF v_sched_min < (v_open_min + 55) THEN
            RAISE EXCEPTION 'เวลานัดรับต้องห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023';
          END IF;
          IF v_sched_min > v_close_min THEN
            RAISE EXCEPTION 'เวลานัดรับเกินเวลาปิดทำการของร้าน กรุณาเลือกเวลานัดรับภายในเวลาเปิดร้าน' USING ERRCODE = '22023';
          END IF;
        ELSE
          -- Overnight schedule (e.g. 18:00 - 02:00 or 08:00 - 00:00)
          SELECT is_within_hours INTO v_eval_alert
          FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, v_merchant_alert_at)
          LIMIT 1;
          SELECT is_within_hours INTO v_eval_open
          FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, p_scheduled_for - INTERVAL '1 minute')
          LIMIT 1;
          IF NOT COALESCE(v_eval_alert, false) OR NOT COALESCE(v_eval_open, false) THEN
            RAISE EXCEPTION 'เวลานัดรับต้องอยู่ในช่วงเวลาเปิดร้านและห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023';
          END IF;
        END IF;
      END IF;
    ELSE
      -- Default fallback matching client src/utils/scheduledOrder.ts (08:00 - 21:00)
      IF v_sched_min < (8 * 60 + 55) THEN
        RAISE EXCEPTION 'เวลานัดรับต้องห่างจากเวลาเปิดร้านอย่างน้อย 55 นาที เพื่อให้ร้านมีเวลาเตรียมอาหารโดยไม่ถูกยกเลิกอัตโนมัติ' USING ERRCODE = '22023';
      END IF;
      IF v_sched_min > (21 * 60) THEN
        RAISE EXCEPTION 'เวลานัดรับเกินเวลาปิดทำการของร้าน กรุณาเลือกเวลานัดรับภายในเวลาเปิดร้าน' USING ERRCODE = '22023';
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
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL OR p_drop_lat = 'NaN'::numeric OR p_drop_lng = 'NaN'::numeric THEN
      RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023';
    END IF;
    v_drop_lat := p_drop_lat;
    v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;

  IF v_drop_lat = 'NaN'::numeric OR v_drop_lng = 'NaN'::numeric
     OR v_drop_lat < -90 OR v_drop_lat > 90 OR v_drop_lng < -180 OR v_drop_lng > 180 THEN
    RAISE EXCEPTION 'พิกัดจุดจัดส่งไม่ถูกต้อง' USING ERRCODE = '22023';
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

  v_ver := COALESCE((SELECT value::INTEGER FROM public.app_settings WHERE key = 'pricing_version'), 1);
  IF NOT v_is_pickup THEN
    v_dist := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist > 25 THEN
      RAISE EXCEPTION 'อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม. — ระยะจริง % กม.) กรุณาปักหมุดภายในระยะ 25 กม. หรือเปลี่ยนเป็นรับเองที่ร้าน', v_dist USING ERRCODE = '22023';
    END IF;
    v_fee := public.fn_delivery_fee(v_dist, v_ver);
  END IF;

  -- Calculate subtotal BEFORE deducting stock so purchasing the final remaining unit (stock 1 -> 0) succeeds!
  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);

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

REVOKE ALL ON FUNCTION public.fn_place_food_order_v2(
  bigint,
  bigint,
  jsonb,
  public.payment_method,
  text,
  text,
  numeric,
  numeric,
  text,
  text,
  text,
  timestamp with time zone
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fn_place_food_order_v2(
  bigint,
  bigint,
  jsonb,
  public.payment_method,
  text,
  text,
  numeric,
  numeric,
  text,
  text,
  text,
  timestamp with time zone
) TO authenticated, service_role;
