SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.fn_notify_unread()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COUNT(*)::INT FROM notifications
  WHERE user_id = fn_uid() AND is_read = false;
$function$;

CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name',  m.shop_name,
      'shop_phone', m.phone,
      'shop_slug',  m.shop_slug,
      'rider_name', ru.full_name,
      'rider_phone', ru.phone,
      'rider_plate', rp.vehicle_plate,
      'has_review', EXISTS (SELECT 1 FROM reviews WHERE order_id = o.id),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name, 'quantity', oi.quantity,
          'line_total', oi.line_total, 'note', oi.note,
          'options', COALESCE((SELECT jsonb_agg(oo.option_name)
                       FROM order_item_options oo WHERE oo.order_item_id = oi.id), '[]'::jsonb)
        )) FROM order_items oi WHERE oi.order_id = o.id), '[]'::jsonb)
    )
  FROM orders o
  JOIN merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN users ru ON ru.id = o.rider_id
  LEFT JOIN rider_profiles rp ON rp.user_id = o.rider_id
  WHERE o.id = p_order_id
    AND (o.customer_id = fn_my_user_id() OR o.merchant_id = fn_my_user_id()
         OR o.rider_id = fn_my_user_id() OR fn_my_role() = 'admin');
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_admin_access_audit(p_limit integer DEFAULT 100)
 RETURNS TABLE(audit_id bigint, actor_id bigint, actor_name character varying, target_user_id bigint, target_name character varying, action text, old_permissions jsonb, new_permissions jsonb, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'limit must be between 1 and 500' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT a.id,a.actor_id,actor.full_name,a.target_user_id,target.full_name,
         a.action,a.old_permissions,a.new_permissions,a.created_at
  FROM public.admin_access_audit a
  JOIN public.users actor ON actor.id=a.actor_id
  JOIN public.users target ON target.id=a.target_user_id
  ORDER BY a.created_at DESC,a.id DESC
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_can_review_company_expenses()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_list_admins()
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, email character varying, admin_level character varying, permissions jsonb, is_active boolean, account_status user_status, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN QUERY
  SELECT u.id,u.full_name,u.phone,u.email,ap.admin_level,ap.permissions,ap.is_active,u.status,u.created_at
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id=ap.user_id
  ORDER BY CASE WHEN ap.admin_level='owner' THEN 0 ELSE 1 END, u.id;
END;
$function$;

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

