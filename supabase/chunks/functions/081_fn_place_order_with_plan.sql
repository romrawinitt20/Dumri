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
$function$
;
