SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.fn_place_order_with_plan(p_merchant_id bigint, p_address_id bigint, p_items jsonb, p_payment_method payment_method, p_note text, p_payment_plan text DEFAULT 'full'::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_cust bigint := public.fn_uid();
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_dist numeric;
  v_fee integer;
  v_sub numeric;
  v_pf integer;
  v_gp numeric;
  v_gp_amt numeric;
  v_ver integer;
  v_status public.order_status;
  v_order_id bigint;
  v_oi_id bigint;
  it jsonb;
  v_price numeric;
  v_name varchar;
  v_qty integer;
  v_extra numeric;
  v_total numeric;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_cust AND u.auth_uid = auth.uid()
      AND u.role = 'customer'::public.user_role
      AND u.status = 'active'::public.user_status
  ) THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า หรือรูปแบบตะกร้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method IS NULL THEN RAISE EXCEPTION 'กรุณาเลือกวิธีชำระเงิน' USING ERRCODE = '22023'; END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF p_payment_plan IS NULL OR p_payment_plan NOT IN ('full','deposit') THEN
    RAISE EXCEPTION 'รูปแบบการชำระเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกิน 1000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_profiles WHERE user_id = v_cust AND is_blacklisted) THEN
    RAISE EXCEPTION 'บัญชีของคุณถูกระงับการสั่งซื้อ' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน'; END IF;
  IF NOT m.is_open THEN RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ'; END IF;
  SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบที่อยู่จัดส่งของบัญชีนี้'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));
  v_ver := COALESCE((SELECT value::integer FROM public.app_settings WHERE key = 'pricing_version'),1);
  v_dist := public.fn_distance_km(m.lat,m.lng,a.lat,a.lng);
  v_fee := public.fn_delivery_fee(v_dist,v_ver);
  v_sub := public.fn_calc_subtotal(p_merchant_id,p_items);
  v_pf := public.fn_platform_fee(v_sub);
  v_total := round(v_sub + v_fee + v_pf,2);

  IF p_payment_method = 'cash'::public.payment_method AND v_total > 500 THEN
    RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ต้องชำระด้วยการโอนเงินหรือพร้อมเพย์';
  END IF;
  IF p_payment_method = 'cash'::public.payment_method AND p_payment_plan <> 'full' THEN
    RAISE EXCEPTION 'ออเดอร์เงินสดไม่รองรับการแบ่งชำระ';
  END IF;
  IF p_payment_plan = 'deposit' AND v_total <= 500 THEN
    RAISE EXCEPTION 'มัดจำ 50%% ใช้ได้เฉพาะออเดอร์ที่ยอดรวมเกิน 500 บาท';
  END IF;
  IF p_payment_plan = 'deposit' AND p_payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์เงินสดไม่รองรับการมัดจำ';
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id,now());
  v_gp_amt := round(v_sub * v_gp / 100,2);
  v_status := CASE WHEN p_payment_method = 'cash'::public.payment_method
    THEN 'placed'::public.order_status ELSE 'pending_payment'::public.order_status END;

  INSERT INTO public.orders (
    customer_id,merchant_id,status,pickup_lat,pickup_lng,pickup_address,
    drop_lat,drop_lng,drop_address,drop_detail,contact_phone,distance_km,
    pricing_version,delivery_fee,subtotal,platform_fee,total_amount,gp_percent,
    gp_amount,merchant_payout,rider_payout,payment_method,payment_status,payment_plan,note
  ) VALUES (
    v_cust,p_merchant_id,v_status,m.lat,m.lng,m.address_text,
    a.lat,a.lng,a.address_text,a.detail,
    COALESCE(a.contact_phone,(SELECT u.phone FROM public.users u WHERE u.id=v_cust)),
    v_dist,v_ver,v_fee,v_sub,v_pf,v_total,v_gp,v_gp_amt,
    round(v_sub-v_gp_amt,2),v_fee,p_payment_method,'unpaid'::public.payment_status,
    p_payment_plan,NULLIF(trim(p_note),'')
  ) RETURNING id INTO v_order_id;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name,mi.price INTO v_name,v_price FROM public.menu_items mi
    WHERE mi.id=(it->>'item_id')::bigint AND mi.merchant_id=p_merchant_id AND mi.is_available=true;
    IF NOT FOUND THEN RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า'; END IF;
    v_qty := COALESCE((it->>'quantity')::integer,1);
    IF v_qty < 1 OR v_qty > 99 THEN RAISE EXCEPTION 'จำนวนอาหารต้องอยู่ระหว่าง 1 ถึง 99' USING ERRCODE='22023'; END IF;
    SELECT COALESCE(SUM(o.extra_price),0) INTO v_extra
    FROM public.options o
    WHERE o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids','[]'::jsonb)) AS x(value));
    INSERT INTO public.order_items(order_id,item_id,item_name,unit_price,quantity,line_total,note)
    VALUES(v_order_id,(it->>'item_id')::bigint,v_name,v_price,v_qty,
      round((v_price+v_extra)*v_qty,2),NULLIF(it->>'note','')) RETURNING id INTO v_oi_id;
    INSERT INTO public.order_item_options(order_item_id,option_name,extra_price)
    SELECT v_oi_id,o.name,o.extra_price FROM public.options o
    WHERE o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids','[]'::jsonb)) AS x(value));
  END LOOP;

  PERFORM public.fn_notify(p_merchant_id,'order','มีออเดอร์ใหม่เข้ามา',
    'ยอดสั่งซื้อ ' || round(v_sub)::text || ' บาท',jsonb_build_object('order_id',v_order_id));
  RETURN v_order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_platform_fee(p_subtotal numeric)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE v_fee INT;
BEGIN
  SELECT fee_amount INTO v_fee FROM platform_fee_rules
  WHERE is_active AND p_subtotal >= min_subtotal
    AND (max_subtotal IS NULL OR p_subtotal <= max_subtotal)
  ORDER BY min_subtotal DESC LIMIT 1;
  RETURN COALESCE(v_fee, 0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_quote_order(p_merchant_id bigint, p_address_id bigint, p_items jsonb)
 RETURNS TABLE(distance_km numeric, subtotal numeric, delivery_fee integer, platform_fee integer, total_amount numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cust BIGINT := fn_uid();
  m merchant_profiles%ROWTYPE; a addresses%ROWTYPE;
  d NUMERIC; s NUMERIC; f INT; p INT;
BEGIN
  IF v_cust IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อน'; END IF;

  SELECT * INTO m FROM merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบร้านค้า'; END IF;

  SELECT * INTO a FROM addresses
   WHERE id = p_address_id AND user_id = v_cust;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบที่อยู่จัดส่ง'; END IF;

  d := fn_distance_km(m.lat, m.lng, a.lat, a.lng);
  f := fn_delivery_fee(d, COALESCE(
        (SELECT value::INT FROM app_settings WHERE key='pricing_version'), 1));
  s := fn_calc_subtotal(p_merchant_id, p_items);
  p := fn_platform_fee(s);

  RETURN QUERY SELECT d, s, f, p, ROUND(s + f + p, 2);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_register_profile(p_phone character varying, p_full_name character varying, p_role user_role, p_email character varying DEFAULT NULL::character varying)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id BIGINT;
  v_status  user_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ไม่พบการเข้าสู่ระบบ';
  END IF;

  IF p_role = 'admin' THEN
    RAISE EXCEPTION 'ไม่อนุญาตให้สมัครเป็นผู้ดูแลระบบ';
  END IF;

  -- ลูกค้าใช้งานได้ทันที / ร้านค้า+ไรเดอร์ต้องรออนุมัติ
  v_status := CASE WHEN p_role = 'customer' THEN 'active' ELSE 'pending' END;

  INSERT INTO users (phone, email, password_hash, full_name, role, status, auth_uid)
  VALUES (p_phone, p_email, '', p_full_name, p_role, v_status, auth.uid())
  RETURNING id INTO v_user_id;

  IF p_role = 'customer' THEN
    INSERT INTO customer_profiles (user_id) VALUES (v_user_id);
  END IF;

  RETURN v_user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_resync_platform_finance_on_tax_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_reprocessed integer := 0;
  v_actor_id bigint;
BEGIN
  IF NEW.tax_reserve_percent IS DISTINCT FROM OLD.tax_reserve_percent THEN
    UPDATE public.orders
       SET gp_amount = gp_amount
     WHERE status = 'delivered'::public.order_status
       AND payment_status = 'paid'::public.payment_status;
    GET DIAGNOSTICS v_reprocessed = ROW_COUNT;
    v_actor_id := public.fn_my_user_id();
    INSERT INTO public.platform_finance_setting_changes(
      old_tax_reserve_percent, new_tax_reserve_percent,
      qualifying_orders_reprocessed, changed_by, note
    )
    VALUES (
      OLD.tax_reserve_percent, NEW.tax_reserve_percent,
      v_reprocessed, v_actor_id,
      'Tax reserve percentage changed; qualifying paid orders were reallocated.'
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_review_sync_rating()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_target review_target;
  v_id     BIGINT;
  v_avg    NUMERIC(3,2);
  v_cnt    INT;
BEGIN
  v_target := COALESCE(NEW.target_type, OLD.target_type);
  v_id     := COALESCE(NEW.target_id,   OLD.target_id);

  SELECT ROUND(AVG(rating)::NUMERIC, 2), COUNT(*)
    INTO v_avg, v_cnt
  FROM reviews
  WHERE target_type = v_target AND target_id = v_id AND is_hidden = false;

  IF v_target = 'rider' THEN
    UPDATE rider_profiles
       SET rating_avg = COALESCE(v_avg, 5.00), rating_count = COALESCE(v_cnt, 0)
     WHERE user_id = v_id;
  ELSE
    UPDATE merchant_profiles
       SET rating_avg = COALESCE(v_avg, 5.00), rating_count = COALESCE(v_cnt, 0)
     WHERE user_id = v_id;
  END IF;

  RETURN NULL;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_reviews_list(p_target_type review_target, p_target_id bigint, p_limit integer DEFAULT 20)
 RETURNS TABLE(id bigint, rating smallint, comment text, tags text[], customer_name character varying, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    r.id,
    r.rating,
    r.comment,
    r.tags,
    'ลูกค้า Dumri'::varchar AS customer_name,
    r.created_at
  FROM public.reviews r
  WHERE r.target_type = p_target_type
    AND r.target_id = p_target_id
    AND r.is_hidden = false
  ORDER BY r.created_at DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_accept_job(p_order_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_user_status public.user_status;
  v_verified boolean;
  v_is_online boolean;
  v_o public.orders%ROWTYPE;
  v_busy integer;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL
     OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุงานที่ต้องการรับ' USING ERRCODE = '22023';
  END IF;

  SELECT u.status, rp.is_verified, rp.is_online
    INTO v_user_status, v_verified, v_is_online
  FROM public.users u
  JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;

  IF NOT FOUND
     OR v_user_status IS DISTINCT FROM 'active'::public.user_status
     OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ'
      USING ERRCODE = '42501';
  END IF;

  IF v_is_online IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'กรุณาเปิดรับงานก่อนรับออเดอร์' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_accept:' || v_me::text));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้'; END IF;

  IF v_o.status <> 'ready_for_pickup'::public.order_status OR v_o.rider_id IS NOT NULL THEN
    RAISE EXCEPTION 'งานนี้ไม่พร้อมรับ หรือถูกมอบหมายไปแล้ว';
  END IF;

  IF v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'งานนี้ยังไม่ได้ยืนยันการชำระเงิน';
  END IF;

  SELECT count(*) INTO v_busy
  FROM public.orders
  WHERE rider_id = v_me
    AND status IN ('rider_assigned'::public.order_status,
                   'picked_up'::public.order_status,
                   'delivering'::public.order_status);
  IF v_busy > 0 THEN
    RAISE EXCEPTION 'คุณมีงานค้างอยู่ กรุณาส่งงานเดิมให้เสร็จก่อน';
  END IF;

  UPDATE public.orders
  SET rider_id = v_me, status = 'rider_assigned'::public.order_status
  WHERE id = p_order_id
    AND status = 'ready_for_pickup'::public.order_status
    AND rider_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'งานนี้ถูกไรเดอร์ท่านอื่นรับไปแล้ว'; END IF;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES
    (v_o.customer_id, 'ไรเดอร์รับงานแล้ว', 'ไรเดอร์กำลังเดินทางไปรับอาหารที่ร้าน', p_order_id),
    (v_o.merchant_id, 'ไรเดอร์รับงานแล้ว', 'มีไรเดอร์รับงานจัดส่งออเดอร์นี้แล้ว', p_order_id);

  PERFORM public.fn_log('RIDER_ACCEPT_JOB', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' รับงาน');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs()
 RETURNS TABLE(id bigint, order_no character varying, shop_name character varying, shop_address text, shop_lat numeric, shop_lng numeric, drop_zone text, distance_km numeric, rider_payout numeric, total_amount numeric, payment_method character varying, item_count integer, ready_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT o.id, o.order_no, m.shop_name, m.address_text, m.lat, m.lng,
         split_part(o.drop_address, ' ', 1) || ' (พื้นที่ส่ง)',
         o.distance_km, o.rider_payout, o.total_amount, o.payment_method::varchar,
         (SELECT COUNT(*)::INT FROM public.order_items oi WHERE oi.order_id = o.id),
         o.ready_at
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
    AND o.status = 'ready_for_pickup'::public.order_status
    AND o.rider_id IS NULL
    AND (
      o.payment_method = 'cash'::public.payment_method
      OR o.payment_status = 'paid'::public.payment_status
    )
  ORDER BY o.ready_at ASC;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_set_online(p_is_online boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_status public.user_status;
  v_verified boolean;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น' USING ERRCODE = '42501';
  END IF;
  IF p_is_online IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุสถานะออนไลน์' USING ERRCODE = '22023';
  END IF;
  SELECT u.status, rp.is_verified INTO v_status, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;
  IF NOT FOUND OR v_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;
  IF NOT p_is_online AND EXISTS (
    SELECT 1 FROM public.orders o WHERE o.rider_id = v_me
      AND o.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status)
  ) THEN
    RAISE EXCEPTION 'ยังมีงานที่กำลังดำเนินการ กรุณาส่งงานให้เสร็จก่อนปิดสถานะออนไลน์';
  END IF;
  UPDATE public.rider_profiles SET is_online = p_is_online WHERE user_id = v_me;
  PERFORM public.fn_log(CASE WHEN p_is_online THEN 'RIDER_ONLINE' ELSE 'RIDER_OFFLINE' END, 'rider', v_me, CASE WHEN p_is_online THEN 'ไรเดอร์เปิดรับงาน' ELSE 'ไรเดอร์ปิดรับงาน' END);
  RETURN p_is_online;
END;
$function$;

