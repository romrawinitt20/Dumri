SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.fn_owner_review_company_expense(p_expense_id bigint, p_approve boolean, p_review_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner bigint := public.fn_assert_owner();
  v_note text := btrim(COALESCE(p_review_note,''));
  v_expense public.company_expenses%ROWTYPE;
BEGIN
  IF p_expense_id IS NULL OR p_approve IS NULL OR length(v_note)>1000 THEN
    RAISE EXCEPTION 'ข้อมูลตรวจสอบรายจ่ายไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_expense FROM public.company_expenses WHERE id=p_expense_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการรายจ่าย' USING ERRCODE = 'P0002'; END IF;
  IF v_expense.status <> 'submitted' THEN RAISE EXCEPTION 'รายการนี้ได้รับการตรวจสอบแล้ว'; END IF;
  IF NOT p_approve AND length(v_note)<3 THEN RAISE EXCEPTION 'กรุณาระบุเหตุผลเมื่อไม่อนุมัติ'; END IF;
  UPDATE public.company_expenses
  SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
      reviewed_by=v_owner,reviewed_at=now(),review_note=NULLIF(v_note,'')
  WHERE id=p_expense_id;
  PERFORM public.fn_log(CASE WHEN p_approve THEN 'COMPANY_EXPENSE_APPROVED' ELSE 'COMPANY_EXPENSE_REJECTED' END,
    'company_expense',p_expense_id,COALESCE(NULLIF(v_note,''),'owner reviewed'));
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_revoke_admin(p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner bigint := public.fn_assert_owner();
  v_old_permissions jsonb;
BEGIN
  IF p_user_id IS NULL OR p_user_id = v_owner OR p_user_id = 1 THEN
    RAISE EXCEPTION 'ไม่สามารถถอดสิทธิ์เจ้าของระบบได้' USING ERRCODE = '42501';
  END IF;

  SELECT permissions INTO v_old_permissions
  FROM public.admin_profiles
  WHERE user_id = p_user_id AND admin_level <> 'owner' AND is_active = true
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบแอดมินที่ยังมีสิทธิ์ใช้งาน' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.admin_profiles SET is_active = false WHERE user_id = p_user_id;
  -- Revoke admin access but keep the account usable as a regular customer.
  UPDATE public.users
  SET role = 'customer'::public.user_role,
      status = 'active'::public.user_status,
      updated_at = now()
  WHERE id = p_user_id AND role = 'admin'::public.user_role;

  INSERT INTO public.admin_access_audit(actor_id,target_user_id,action,old_permissions,new_permissions)
  VALUES (v_owner,p_user_id,'ADMIN_REVOKED',v_old_permissions,NULL);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_upsert_admin(p_user_id bigint, p_permissions jsonb, p_admin_level text DEFAULT 'staff'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner bigint := public.fn_assert_owner();
  v_old_permissions jsonb;
  v_role public.user_role;
  v_status public.user_status;
  v_level text := lower(btrim(COALESCE(p_admin_level,'staff')));
  v_allowed text[] := ARRAY['users.verify','payments.verify','refunds.view','refunds.resolve','orders.view','orders.cancel','finance.read','finance.expenses.manage'];
  v_key text;
BEGIN
  IF p_user_id IS NULL OR p_user_id = v_owner THEN
    RAISE EXCEPTION 'ไม่สามารถเพิ่มหรือแก้ไขสิทธิ์เจ้าของระบบผ่านเมนูนี้ได้' USING ERRCODE = '22023';
  END IF;
  IF v_level <> 'staff' THEN
    RAISE EXCEPTION 'ระดับที่สร้างได้ต้องเป็น staff; สิทธิ์ owner มีได้เพียงเจ้าของระบบ' USING ERRCODE = '22023';
  END IF;
  IF p_permissions IS NULL OR jsonb_typeof(p_permissions) <> 'object' THEN
    RAISE EXCEPTION 'สิทธิ์ต้องอยู่ในรูปแบบ JSON object' USING ERRCODE = '22023';
  END IF;
  IF p_permissions ? 'all' THEN
    RAISE EXCEPTION 'ห้ามกำหนดสิทธิ์ all ให้พนักงาน' USING ERRCODE = '42501';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_permissions)
  LOOP
    IF NOT (v_key = ANY(v_allowed)) THEN
      RAISE EXCEPTION 'ไม่รู้จักสิทธิ์: %', v_key USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_permissions->v_key) <> 'boolean' THEN
      RAISE EXCEPTION 'ค่าสิทธิ์ต้องเป็น true/false: %', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT role, status INTO v_role, v_status
  FROM public.users
  WHERE id = p_user_id AND auth_uid IS NOT NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบผู้ใช้ที่เชื่อมกับระบบเข้าสู่ระบบแล้ว' USING ERRCODE = 'P0002';
  END IF;
  IF v_role NOT IN ('customer'::public.user_role, 'admin'::public.user_role) THEN
    RAISE EXCEPTION 'เพิ่มแอดมินได้เฉพาะบัญชีลูกค้าหรือบัญชีแอดมินเดิม เพื่อไม่กระทบโปรไฟล์ร้าน/ไรเดอร์' USING ERRCODE = '22023';
  END IF;
  IF v_status IN ('banned'::public.user_status) THEN
    RAISE EXCEPTION 'ไม่สามารถให้สิทธิ์แอดมินแก่บัญชีที่ถูกแบน' USING ERRCODE = '42501';
  END IF;

  SELECT permissions INTO v_old_permissions
  FROM public.admin_profiles WHERE user_id = p_user_id;

  UPDATE public.users
  SET role = 'admin'::public.user_role, status = 'active'::public.user_status, updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.admin_profiles(user_id, admin_level, permissions, is_active)
  VALUES (p_user_id, 'staff', p_permissions, true)
  ON CONFLICT (user_id) DO UPDATE
  SET admin_level = 'staff', permissions = EXCLUDED.permissions, is_active = true;

  INSERT INTO public.admin_access_audit(actor_id,target_user_id,action,old_permissions,new_permissions)
  VALUES (
    v_owner,p_user_id,
    CASE WHEN v_old_permissions IS NULL THEN 'ADMIN_GRANTED' ELSE 'ADMIN_PERMISSIONS_UPDATED' END,
    v_old_permissions,p_permissions
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_phone_exists(p_phone character varying)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM users WHERE phone = p_phone);
$function$;

CREATE OR REPLACE FUNCTION public.fn_place_order(p_merchant_id bigint, p_address_id bigint, p_items jsonb, p_payment_method payment_method, p_note text)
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
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_cust
      AND u.auth_uid = auth.uid()
      AND u.role = 'customer'::public.user_role
      AND u.status = 'active'::public.user_status
  ) THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า หรือรูปแบบตะกร้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method IS NULL THEN
    RAISE EXCEPTION 'กรุณาเลือกวิธีชำระเงิน' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกิน 1000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.customer_profiles
    WHERE user_id = v_cust AND is_blacklisted
  ) THEN
    RAISE EXCEPTION 'บัญชีของคุณถูกระงับการสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO m
  FROM public.merchant_profiles
  WHERE user_id = p_merchant_id;

  IF NOT FOUND OR NOT m.is_verified THEN
    RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน';
  END IF;
  IF NOT m.is_open THEN
    RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ';
  END IF;

  SELECT * INTO a
  FROM public.addresses
  WHERE id = p_address_id AND user_id = v_cust;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบที่อยู่จัดส่งของบัญชีนี้';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));

  v_ver := COALESCE(
    (SELECT value::integer FROM public.app_settings WHERE key = 'pricing_version'),
    1
  );
  v_dist := public.fn_distance_km(m.lat, m.lng, a.lat, a.lng);
  v_fee := public.fn_delivery_fee(v_dist, v_ver);
  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);
  v_pf := public.fn_platform_fee(v_sub);

  -- Cash is not allowed when the final amount exceeds the agreed 500 THB threshold.
  IF p_payment_method = 'cash'::public.payment_method
     AND round(v_sub + v_fee + v_pf, 2) > 500 THEN
    RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ต้องชำระด้วยการโอนเงินหรือพร้อมเพย์';
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := round(v_sub * v_gp / 100, 2);

  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method
      THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  INSERT INTO public.orders (
    customer_id, merchant_id, status,
    pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee,
    total_amount, gp_percent, gp_amount, merchant_payout, rider_payout,
    payment_method, payment_status, note
  ) VALUES (
    v_cust, p_merchant_id, v_status,
    m.lat, m.lng, m.address_text,
    a.lat, a.lng, a.address_text, a.detail,
    COALESCE(a.contact_phone, (SELECT u.phone FROM public.users u WHERE u.id = v_cust)),
    v_dist, v_ver, v_fee, v_sub, v_pf,
    round(v_sub + v_fee + v_pf, 2), v_gp, v_gp_amt,
    round(v_sub - v_gp_amt, 2), v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(trim(p_note), '')
  )
  RETURNING id INTO v_order_id;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price
    FROM public.menu_items mi
    WHERE mi.id = (it->>'item_id')::bigint
      AND mi.merchant_id = p_merchant_id
      AND mi.is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;

    v_qty := COALESCE((it->>'quantity')::integer, 1);
    IF v_qty < 1 OR v_qty > 99 THEN
      RAISE EXCEPTION 'จำนวนอาหารต้องอยู่ระหว่าง 1 ถึง 99' USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra
    FROM public.options o
    WHERE o.id IN (
      SELECT value::bigint
      FROM jsonb_array_elements_text(COALESCE(it->'option_ids','[]'::jsonb)) AS x(value)
    );

    INSERT INTO public.order_items (
      order_id, item_id, item_name, unit_price, quantity, line_total, note
    ) VALUES (
      v_order_id, (it->>'item_id')::bigint, v_name, v_price, v_qty,
      round((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note','')
    )
    RETURNING id INTO v_oi_id;

    INSERT INTO public.order_item_options(order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price
    FROM public.options o
    WHERE o.id IN (
      SELECT value::bigint
      FROM jsonb_array_elements_text(COALESCE(it->'option_ids','[]'::jsonb)) AS x(value)
    );
  END LOOP;

  PERFORM public.fn_notify(
    p_merchant_id,
    'order',
    'มีออเดอร์ใหม่เข้ามา',
    'ยอดสั่งซื้อ ' || round(v_sub)::text || ' บาท',
    jsonb_build_object('order_id', v_order_id)
  );

  RETURN v_order_id;
END;
$function$;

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

CREATE OR REPLACE FUNCTION public.fn_rider_set_status(p_order_id bigint, p_new order_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_order_seq integer;
  v_gp numeric;
  v_gp_amt numeric;
  v_month_start timestamptz;
  v_next_month timestamptz;
  v_wallet_balance numeric(12,2);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;

  v_me := public.fn_my_user_id();
  v_role := public.fn_my_role();
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider role required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_new IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และสถานะใหม่' USING ERRCODE = '22023';
  END IF;
  IF p_new NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'delivered'::public.order_status) THEN
    RAISE EXCEPTION 'ไรเดอร์ไม่สามารถเปลี่ยนสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;

  SELECT u.status, rp.is_verified INTO v_user_status, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ'; END IF;

  IF p_new = 'picked_up' AND v_o.status <> 'rider_assigned'::public.order_status THEN
    RAISE EXCEPTION 'รับอาหารได้หลังจากรับงานแล้วเท่านั้น';
  END IF;
  IF p_new = 'delivering' AND v_o.status <> 'picked_up'::public.order_status THEN
    RAISE EXCEPTION 'ต้องรับอาหารจากร้านก่อน';
  END IF;
  IF p_new = 'delivered' AND v_o.status <> 'delivering'::public.order_status THEN
    RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะกดส่งสำเร็จได้';
  END IF;
  IF p_new = 'delivered' AND v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน';
  END IF;

  IF p_new = 'delivered' THEN
    PERFORM pg_advisory_xact_lock(hashtext('merchant_gp:' || v_o.merchant_id::text));
  END IF;

  UPDATE public.orders
  SET status = p_new,
      delivered_at = CASE WHEN p_new = 'delivered' THEN now() ELSE delivered_at END,
      payment_status = CASE
        WHEN p_new = 'delivered' AND payment_method = 'cash'::public.payment_method
          THEN 'paid'::public.payment_status
        ELSE payment_status
      END
  WHERE id = p_order_id;

  IF p_new = 'delivered' THEN
    v_month_start := date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
    v_next_month := (date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';

    SELECT COUNT(*)::integer + 1 INTO v_order_seq
    FROM public.orders
    WHERE merchant_id = v_o.merchant_id AND id <> p_order_id
      AND status = 'delivered'::public.order_status
      AND payment_status = 'paid'::public.payment_status
      AND delivered_at >= v_month_start AND delivered_at < v_next_month
      AND gp_excluded = false;

    IF NOT v_o.gp_excluded THEN
      SELECT gp_percent INTO v_gp FROM public.gp_tiers
      WHERE is_active AND min_monthly_orders <= v_order_seq
      ORDER BY min_monthly_orders DESC LIMIT 1;
      IF v_gp IS NULL THEN
        SELECT gp_percent INTO v_gp FROM public.gp_tiers
        WHERE is_active ORDER BY min_monthly_orders ASC LIMIT 1;
      END IF;
      v_gp := COALESCE(v_gp, 5.00);
      v_gp_amt := ROUND(v_o.subtotal * v_gp / 100, 2);

      UPDATE public.orders SET gp_percent = v_gp, gp_amount = v_gp_amt,
        merchant_payout = ROUND(subtotal - v_gp_amt, 2)
      WHERE id = p_order_id;

      IF v_o.payment_method = 'cash'::public.payment_method AND v_gp_amt > 0 THEN
        INSERT INTO public.rider_wallet_accounts(rider_id, balance)
        VALUES (v_me, 0) ON CONFLICT (rider_id) DO NOTHING;
        SELECT balance INTO v_wallet_balance FROM public.rider_wallet_accounts
        WHERE rider_id = v_me FOR UPDATE;

        IF NOT EXISTS (
          SELECT 1 FROM public.rider_wallet_transactions
          WHERE order_id = p_order_id AND transaction_type = 'cash_order_gp_debit'
        ) THEN
          UPDATE public.rider_wallet_accounts
          SET balance = balance - ROUND(v_gp_amt, 2), updated_at = now()
          WHERE rider_id = v_me RETURNING balance INTO v_wallet_balance;
          INSERT INTO public.rider_wallet_transactions
            (rider_id, order_id, transaction_type, amount, balance_after, description)
          VALUES
            (v_me, p_order_id, 'cash_order_gp_debit', -ROUND(v_gp_amt, 2), v_wallet_balance,
             'หักเฉพาะ GP ที่ไรเดอร์ต้องนำส่งจากออเดอร์เงินสด')
          ON CONFLICT DO NOTHING;
        END IF;
      END IF;
    END IF;

    UPDATE public.rider_profiles
    SET total_earned = total_earned + v_o.rider_payout,
        completed_jobs = completed_jobs + 1
    WHERE user_id = v_me;
  END IF;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES (
    v_o.customer_id, 'อัปเดตออเดอร์ ' || v_o.order_no,
    CASE p_new WHEN 'picked_up' THEN 'ไรเดอร์รับอาหารแล้ว กำลังไปส่ง'
      WHEN 'delivering' THEN 'ไรเดอร์กำลังเดินทางถึงคุณ'
      ELSE 'ส่งสำเร็จแล้ว ขอบคุณที่ใช้บริการ Dumri' END,
    p_order_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_stats()
 RETURNS TABLE(today_jobs integer, today_earn numeric, week_earn numeric, month_earn numeric, total_earn numeric, rating_avg numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT fn_my_user_id() AS uid)
  SELECT
    COUNT(*) FILTER (WHERE o.delivered_at >= CURRENT_DATE)::INT,
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= CURRENT_DATE),0),
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= date_trunc('week', now())),0),
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= date_trunc('month', now())),0),
    COALESCE(SUM(o.rider_payout),0),
    (SELECT r.rating_avg FROM rider_profiles r, me WHERE r.user_id = me.uid)
  FROM orders o, me
  WHERE o.rider_id = me.uid AND o.status = 'delivered';
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_wallet_history(p_limit integer DEFAULT 50)
 RETURNS TABLE(id bigint, order_id bigint, transaction_type text, amount numeric, balance_after numeric, description text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit,50),1),100);
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น';
  END IF;

  RETURN QUERY
  SELECT t.id, t.order_id, t.transaction_type, t.amount,
         t.balance_after, t.description, t.created_at
  FROM public.rider_wallet_transactions t
  WHERE t.rider_id = v_me
  ORDER BY t.created_at DESC, t.id DESC
  LIMIT v_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_wallet_summary()
 RETURNS TABLE(rider_id bigint, balance numeric, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น';
  END IF;

  RETURN QUERY
  SELECT v_me, COALESCE(a.balance, 0::numeric), COALESCE(a.updated_at, now())
  FROM (SELECT 1) seed
  LEFT JOIN public.rider_wallet_accounts a ON a.rider_id = v_me;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_single_default_address()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.is_default THEN
    UPDATE addresses SET is_default = false
     WHERE user_id = NEW.user_id AND id <> NEW.id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_submit_payment(p_order_id bigint, p_method payment_method, p_slip_url text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_o public.orders%ROWTYPE;
  v_payment_id bigint;
  v_slip text := btrim(COALESCE(p_slip_url,''));
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE='42501';
  END IF;
  IF p_order_id IS NULL OR p_method IS NULL THEN RAISE EXCEPTION 'ข้อมูลการชำระเงินไม่ครบ' USING ERRCODE='22023'; END IF;
  IF p_method NOT IN ('transfer'::public.payment_method,'promptpay'::public.payment_method) THEN
    RAISE EXCEPTION 'ขณะนี้รองรับการส่งหลักฐานโอนเงินหรือพร้อมเพย์เท่านั้น' USING ERRCODE='22023';
  END IF;
  IF length(v_slip)<5 OR length(v_slip)>500 THEN RAISE EXCEPTION 'กรุณาแนบหลักฐานการชำระเงินที่ถูกต้อง' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id AND customer_id=v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.status NOT IN ('pending_payment'::public.order_status,'placed'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่รองรับการส่งหลักฐานชำระเงิน';
  END IF;
  IF v_o.payment_method IS DISTINCT FROM p_method THEN RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์'; END IF;
  IF v_o.payment_status='paid'::public.payment_status THEN RAISE EXCEPTION 'ออเดอร์นี้ชำระครบแล้ว'; END IF;
  IF v_o.payment_plan='deposit' THEN
    IF EXISTS (SELECT 1 FROM public.payments WHERE order_id=p_order_id AND payment_part='deposit' AND status='paid') THEN
      v_part := 'balance';
      v_amount := round(v_o.total_amount - round(v_o.total_amount/2,2),2);
    ELSE
      v_part := 'deposit';
      v_amount := round(v_o.total_amount/2,2);
    END IF;
  ELSE
    v_part := 'full';
    v_amount := round(v_o.total_amount,2);
  END IF;
  IF EXISTS (SELECT 1 FROM public.payments WHERE order_id=p_order_id AND payment_part=v_part AND status IN ('pending','paid')) THEN
    RAISE EXCEPTION 'งวดนี้มีรายการชำระเงินที่กำลังตรวจสอบหรือชำระแล้ว';
  END IF;
  IF v_slip !~ ('^' || v_me::text || '/' || p_order_id::text || '/[^/]+$') THEN
    RAISE EXCEPTION 'ตำแหน่งไฟล์หลักฐานไม่ถูกต้อง' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects so WHERE so.bucket_id='payment-slips' AND so.name=v_slip) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์หลักฐานในระบบ กรุณาอัปโหลดใหม่' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.payments(order_id,method,amount,status,slip_url,payment_part)
  VALUES(p_order_id,p_method,v_amount,'pending',v_slip,v_part) RETURNING id INTO v_payment_id;
  PERFORM public.fn_log('SUBMIT_PAYMENT','payment',v_payment_id,
    'ส่งหลักฐานงวด '||v_part||' สำหรับออเดอร์ '||COALESCE(v_o.order_no,p_order_id::text));
  RETURN v_payment_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_submit_review(p_order_id bigint, p_merchant_rating smallint DEFAULT NULL::smallint, p_merchant_comment text DEFAULT NULL::text, p_rider_rating smallint DEFAULT NULL::smallint, p_rider_comment text DEFAULT NULL::text, p_tags text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_o RECORD; v_n INT := 0;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  SELECT * INTO v_o FROM orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  END IF;
  IF v_o.customer_id <> v_me THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER');
  END IF;
  IF v_o.status <> 'delivered' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_DELIVERED');
  END IF;

  IF p_merchant_rating IS NOT NULL AND v_o.merchant_id IS NOT NULL THEN
    INSERT INTO reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'merchant', v_o.merchant_id,
            p_merchant_rating, p_merchant_comment, COALESCE(p_tags,'{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    PERFORM fn_notify(v_o.merchant_id, 'order', 'ได้รับรีวิวใหม่',
      'ลูกค้าให้ ' || p_merchant_rating || ' ดาว',
      jsonb_build_object('order_id', p_order_id));
  END IF;

  IF p_rider_rating IS NOT NULL AND v_o.rider_id IS NOT NULL THEN
    INSERT INTO reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'rider', v_o.rider_id,
            p_rider_rating, p_rider_comment, COALESCE(p_tags,'{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    PERFORM fn_notify(v_o.rider_id, 'order', 'ได้รับรีวิวใหม่',
      'ลูกค้าให้ ' || p_rider_rating || ' ดาว',
      jsonb_build_object('order_id', p_order_id));
  END IF;

  RETURN jsonb_build_object('ok', true, 'saved', v_n);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_sync_platform_order_finance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_old_wallet numeric(12,2) := 0;
  v_old_tax numeric(12,2) := 0;
  v_old_pending numeric(12,2) := 0;
  v_old_gp numeric(12,2) := 0;
  v_desired_gp numeric(12,2) := 0;
  v_desired_wallet numeric(12,2) := 0;
  v_desired_tax numeric(12,2) := 0;
  v_desired_pending numeric(12,2) := 0;
  v_tax_percent numeric(5,2);
  v_wallet_delta numeric(12,2);
  v_tax_delta numeric(12,2);
  v_pending_delta numeric(12,2);
  v_entry_type text;
BEGIN
  IF NEW.status = 'delivered'::public.order_status
     AND NEW.payment_status = 'paid'::public.payment_status
     AND NEW.gp_excluded = false THEN
    v_desired_gp := GREATEST(ROUND(COALESCE(NEW.gp_amount, 0), 2), 0);
  END IF;

  SELECT tax_reserve_percent INTO v_tax_percent
  FROM public.platform_finance_settings WHERE id = 1;

  IF v_tax_percent IS NULL THEN
    v_desired_pending := v_desired_gp;
  ELSE
    v_desired_tax := ROUND(v_desired_gp * v_tax_percent / 100, 2);
    v_desired_wallet := v_desired_gp - v_desired_tax;
  END IF;

  INSERT INTO public.platform_order_financials(order_id)
  VALUES (NEW.id)
  ON CONFLICT (order_id) DO NOTHING;

  SELECT gp_recorded, wallet_recorded, tax_reserve_recorded, unallocated_recorded
    INTO v_old_gp, v_old_wallet, v_old_tax, v_old_pending
  FROM public.platform_order_financials
  WHERE order_id = NEW.id
  FOR UPDATE;

  v_wallet_delta := v_desired_wallet - v_old_wallet;
  v_tax_delta := v_desired_tax - v_old_tax;
  v_pending_delta := v_desired_pending - v_old_pending;

  v_entry_type := CASE
    WHEN v_desired_gp < v_old_gp THEN 'gp_reversal'
    WHEN v_old_gp = 0 THEN 'gp_allocation'
    ELSE 'allocation_adjustment'
  END;

  IF v_wallet_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'platform_wallet', v_entry_type, v_wallet_delta,
      CASE WHEN v_wallet_delta < 0 THEN 'ปรับลด/กลับรายการ GP ของออเดอร์' ELSE 'จัดสรร GP เข้าเงินบริษัท' END);
  END IF;

  IF v_tax_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'tax_reserve', v_entry_type, v_tax_delta,
      CASE WHEN v_tax_delta < 0 THEN 'ปรับลดเงินสำรองภาษีของออเดอร์' ELSE 'จัดสรรเงินสำรองภาษีจาก GP' END);
  END IF;

  IF v_pending_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'gp_pending_allocation', v_entry_type, v_pending_delta,
      CASE WHEN v_pending_delta < 0 THEN 'ปรับลด GP ที่รอจัดสรร' ELSE 'พัก GP ไว้รอตั้งค่าสำรองภาษี' END);
  END IF;

  UPDATE public.platform_order_financials
  SET gp_recorded = v_desired_gp,
      wallet_recorded = v_desired_wallet,
      tax_reserve_recorded = v_desired_tax,
      unallocated_recorded = v_desired_pending,
      last_synced_at = now()
  WHERE order_id = NEW.id;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_touch_login()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.users
  SET last_login_at = now()
  WHERE auth_uid = auth.uid()
    AND auth.uid() IS NOT NULL;
$function$;

CREATE OR REPLACE FUNCTION public.fn_uid()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT id FROM public.users WHERE auth_uid = auth.uid() LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.fn_update_my_profile(p_full_name text, p_phone text, p_email text DEFAULT NULL::text, p_avatar_url text DEFAULT NULL::text)
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, email character varying, avatar_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_full_name text := btrim(p_full_name);
  v_phone text := btrim(p_phone);
  v_email text := NULLIF(btrim(p_email), '');
  v_avatar text := NULLIF(btrim(p_avatar_url), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแก้ไขโปรไฟล์'
      USING ERRCODE = '42501';
  END IF;

  IF v_full_name IS NULL OR length(v_full_name) < 2 OR length(v_full_name) > 120 THEN
    RAISE EXCEPTION 'ชื่อต้องมีความยาว 2–120 ตัวอักษร'
      USING ERRCODE = '22023';
  END IF;

  IF v_phone IS NULL OR length(v_phone) < 9 OR length(v_phone) > 20 THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง'
      USING ERRCODE = '22023';
  END IF;

  IF v_email IS NOT NULL AND
     (length(v_email) > 254 OR v_email !~* '^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$') THEN
    RAISE EXCEPTION 'รูปแบบอีเมลไม่ถูกต้อง'
      USING ERRCODE = '22023';
  END IF;

  IF v_avatar IS NOT NULL AND length(v_avatar) > 1000 THEN
    RAISE EXCEPTION 'ลิงก์รูปโปรไฟล์ยาวเกินกำหนด'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  UPDATE public.users u
  SET full_name = v_full_name,
      phone = v_phone,
      email = v_email,
      avatar_url = v_avatar,
      updated_at = now()
  WHERE u.auth_uid = auth.uid()
  RETURNING u.id, u.full_name, u.phone, u.email, u.avatar_url;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบโปรไฟล์ที่เชื่อมกับบัญชีนี้'
      USING ERRCODE = 'P0002';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_validate_menu_item_category_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.menu_categories c
    WHERE c.id = NEW.category_id
      AND c.merchant_id = NEW.merchant_id
  ) THEN
    RAISE EXCEPTION 'CATEGORY_MERCHANT_MISMATCH: หมวดหมู่ต้องเป็นของร้านเดียวกับเมนู';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_guard_order_checkout()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_merchant_status public.user_status;
  v_verified boolean;
  v_open boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT u.status, mp.is_verified, mp.is_open
      INTO v_merchant_status, v_verified, v_open
    FROM public.users u
    JOIN public.merchant_profiles mp ON mp.user_id = u.id
    WHERE u.id = NEW.merchant_id;

    IF NOT FOUND OR v_merchant_status IS DISTINCT FROM 'active'::public.user_status
       OR v_verified IS DISTINCT FROM true OR v_open IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'ร้านค้านี้ยังไม่พร้อมรับออเดอร์' USING ERRCODE = '23514';
    END IF;

    IF NEW.payment_method = 'cash'::public.payment_method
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

CREATE OR REPLACE FUNCTION public.trg_guard_rider_delivery_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'picked_up'::public.order_status AND OLD.status = 'rider_assigned'::public.order_status THEN
      NEW.picked_up_at := COALESCE(NEW.picked_up_at, now());
    ELSIF NEW.status = 'delivering'::public.order_status AND OLD.status = 'picked_up'::public.order_status THEN
      NEW.picked_up_at := COALESCE(NEW.picked_up_at, now());
    ELSIF NEW.status = 'delivered'::public.order_status AND OLD.status <> 'delivering'::public.order_status THEN
      RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะยืนยันส่งสำเร็จได้' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_set_order_gp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_rate NUMERIC;
BEGIN
    -- กันออเดอร์ของร้านเดียวกันเข้าพร้อมกันแล้วได้ลำดับซ้ำ
    PERFORM pg_advisory_xact_lock(hashtext(NEW.merchant_id::text));

    -- ดึงเรต GP ตามลำดับออเดอร์ในเดือนนี้ (ใช้เวลาจาก placed_at หรือเวลาปัจจุบัน)
    v_rate := public.fn_get_merchant_monthly_gp_rate(NEW.merchant_id, COALESCE(NEW.placed_at, NOW()));

    -- บันทึกค่าลงในคอลัมน์จริงของตาราง orders
    NEW.gp_percent := v_rate;
    NEW.gp_amount  := ROUND(COALESCE(NEW.subtotal, 0) * v_rate / 100.0, 2);
    
    -- คำนวณยอดเงินโอนให้ร้านค้าอัตโนมัติด้วย (ยอดรวมสุทธิ - ค่า GP)
    IF NEW.total_amount IS NOT NULL THEN
        NEW.merchant_payout := NEW.total_amount - NEW.gp_amount;
    END IF;

    RETURN NEW;
END;
$function$;

