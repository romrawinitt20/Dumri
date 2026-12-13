-- Round 124: Scheduled Food Pre-Orders
-- Adds scheduled pre-order columns, 12-arg fn_place_food_order_v2,
-- and 1-minute pg_cron dispatcher (40m rider dispatch & 55m / 15m pre-rider merchant alert).

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS is_scheduled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS merchant_alert_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rider_dispatch_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS merchant_scheduled_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rider_scheduled_dispatched_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_orders_scheduled_dispatch
  ON public.orders (is_scheduled, status, merchant_alert_at, rider_dispatch_at)
  WHERE is_scheduled = true;

DROP FUNCTION IF EXISTS public.fn_place_food_order_v2(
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
  text
);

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
  v_has_delivered BOOLEAN := false;
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_is_pickup BOOLEAN := (lower(COALESCE(p_delivery_mode, 'delivery')) = 'pickup');
  v_is_scheduled BOOLEAN := (p_scheduled_for IS NOT NULL);
  v_merchant_alert_at TIMESTAMPTZ := NULL;
  v_rider_dispatch_at TIMESTAMPTZ := NULL;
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

  SELECT u.phone INTO v_user_phone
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

  IF v_is_scheduled THEN
    IF p_scheduled_for < now() + INTERVAL '55 minutes' THEN
      RAISE EXCEPTION 'กรุณาเลือกเวลาสั่งล่วงหน้าอย่างน้อย 60 นาทีจากเวลาปัจจุบัน'
        USING ERRCODE = '22023';
    END IF;
    IF p_scheduled_for > now() + INTERVAL '72 hours' THEN
      RAISE EXCEPTION 'สามารถสั่งล่วงหน้าได้สูงสุดไม่เกิน 72 ชั่วโมง'
        USING ERRCODE = '22023';
    END IF;
    v_rider_dispatch_at := p_scheduled_for - INTERVAL '40 minutes';
    v_merchant_alert_at := p_scheduled_for - INTERVAL '55 minutes';
  END IF;

  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN
    RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน';
  END IF;
  IF NOT m.is_open AND NOT v_is_scheduled THEN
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
    merchant_tax_id, merchant_tax_name, merchant_tax_branch,
    is_scheduled, scheduled_for, merchant_alert_at, rider_dispatch_at
  ) VALUES (
    v_cust, p_merchant_id, 'food', CASE WHEN v_is_pickup THEN 'pickup' ELSE 'delivery' END, v_status,
    m.lat, m.lng, m.address_text,
    v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
    v_dist, v_ver, v_fee, v_sub, v_pf,
    v_total, v_gp, v_gp_amt, ROUND(v_food_total - v_gp_amt, 2), v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(trim(p_note), ''),
    COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
    v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code,
    v_is_scheduled, p_scheduled_for, v_merchant_alert_at, v_rider_dispatch_at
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

  IF v_is_scheduled THEN
    PERFORM public.fn_notify(
      p_merchant_id,
      'order',
      '📅 มีออเดอร์สั่งล่วงหน้าใหม่',
      'นัดรับ ' || to_char(p_scheduled_for AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI') ||
        ' น. (แจ้งเตรียมก่อน ' || to_char(v_merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') ||
        ' น.) • ฿' || round(v_food_total)::TEXT,
      jsonb_build_object(
        'order_id', v_order_id,
        'is_scheduled', true,
        'scheduled_for', p_scheduled_for
      )
    );
  ELSE
    PERFORM public.fn_notify(
      p_merchant_id,
      'order',
      CASE WHEN v_is_pickup THEN 'มีออเดอร์รับเองที่ร้านใหม่' ELSE 'มีออเดอร์ใหม่เข้ามา' END,
      'ยอดสั่งซื้อ ' || round(v_food_total)::TEXT || ' บาท',
      jsonb_build_object('order_id', v_order_id)
    );
  END IF;

  RETURN v_order_id;
END;
$function$;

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
) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_process_scheduled_orders()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  r RECORD;
  v_m_cnt INT := 0;
  v_r_cnt INT := 0;
BEGIN
  FOR r IN
    SELECT id, order_no, merchant_id, scheduled_for, rider_dispatch_at, delivery_mode
    FROM public.orders
    WHERE is_scheduled = true
      AND status = 'placed'::public.order_status
      AND merchant_scheduled_notified_at IS NULL
      AND merchant_alert_at IS NOT NULL
      AND merchant_alert_at <= now()
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET merchant_scheduled_notified_at = now()
    WHERE id = r.id;

    v_m_cnt := v_m_cnt + 1;

    PERFORM public.fn_notify(
      r.merchant_id,
      'order',
      '⏰ ถึงเวลาเตรียมออเดอร์สั่งล่วงหน้า #' || COALESCE(r.order_no, r.id::text),
      'ลูกค้านัดรับ ' || to_char(r.scheduled_for AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.' ||
        CASE
          WHEN r.delivery_mode = 'delivery'
            THEN ' • ไรเดอร์เข้ารับเวลา ' || to_char(r.rider_dispatch_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.'
          ELSE ' • ลูกค้ารับเองที่ร้าน'
        END,
      jsonb_build_object('order_id', r.id, 'scheduled_alert', true)
    );
  END LOOP;

  UPDATE public.orders
  SET rider_scheduled_dispatched_at = now()
  WHERE is_scheduled = true
    AND delivery_mode = 'delivery'
    AND status IN (
      'placed'::public.order_status,
      'merchant_accepted'::public.order_status,
      'preparing'::public.order_status,
      'ready_for_pickup'::public.order_status
    )
    AND rider_id IS NULL
    AND rider_scheduled_dispatched_at IS NULL
    AND rider_dispatch_at IS NOT NULL
    AND rider_dispatch_at <= now();

  GET DIAGNOSTICS v_r_cnt = ROW_COUNT;

  RETURN jsonb_build_object(
    'merchant_alerted', v_m_cnt,
    'rider_dispatched', v_r_cnt,
    'ran_at', now()
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_process_scheduled_orders() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname = 'dumri-scheduled-order-dispatcher';

  PERFORM cron.schedule(
    'dumri-scheduled-order-dispatcher',
    '* * * * *',
    $cron$SELECT public.fn_process_scheduled_orders();$cron$
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs()
 RETURNS TABLE(id bigint, order_no character varying, shop_name character varying, shop_address text, shop_lat numeric, shop_lng numeric, drop_zone text, distance_km numeric, rider_payout numeric, total_amount numeric, payment_method character varying, item_count integer, ready_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT o.id, o.order_no, m.shop_name, m.address_text, m.lat, m.lng,
         split_part(o.drop_address, ' ', 1) || ' (พื้นที่ส่ง)',
         o.distance_km, o.rider_payout, o.total_amount, o.payment_method::varchar,
         (SELECT COUNT(*)::INT FROM public.order_items oi WHERE oi.order_id = o.id),
         COALESCE(o.ready_at, o.accepted_at, o.placed_at)
  FROM public.orders o
  JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  JOIN public.users rider_user ON rider_user.id = public.fn_my_user_id()
  JOIN public.rider_profiles rp ON rp.user_id = rider_user.id
  WHERE auth.uid() IS NOT NULL
    AND public.fn_my_role() = 'rider'::public.user_role
    AND rider_user.auth_uid = auth.uid()
    AND rider_user.role = 'rider'::public.user_role
    AND rider_user.status = 'active'::public.user_status
    AND rp.is_verified = true
    AND rp.is_online = true
    AND COALESCE(o.delivery_mode, 'delivery') = 'delivery'
    AND o.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
    AND o.rider_id IS NULL
    AND (
      COALESCE(o.is_scheduled, false) = false
      OR (o.rider_dispatch_at IS NOT NULL AND now() >= o.rider_dispatch_at)
      OR o.rider_scheduled_dispatched_at IS NOT NULL
    )
    AND (
      o.payment_method = 'cash'::public.payment_method
      OR o.payment_status = 'paid'::public.payment_status
    )
  ORDER BY COALESCE(o.ready_at, o.accepted_at, o.placed_at) ASC;
$function$;
