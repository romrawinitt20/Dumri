SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.fn_admin_submit_company_expense(p_expense_date date, p_category text, p_amount numeric, p_vendor text DEFAULT NULL::text, p_reference_no text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor bigint := public.fn_assert_admin_permission('finance.expenses.manage');
  v_id bigint;
BEGIN
  IF p_expense_date IS NULL OR p_expense_date > current_date + 31 OR p_expense_date < current_date - 3660 THEN
    RAISE EXCEPTION 'วันที่รายจ่ายไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_category IS NULL OR length(btrim(p_category)) NOT BETWEEN 2 AND 100 THEN
    RAISE EXCEPTION 'หมวดรายจ่ายต้องมี 2 ถึง 100 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 100000000 THEN
    RAISE EXCEPTION 'ยอดรายจ่ายไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_vendor IS NOT NULL AND length(p_vendor)>200 OR
     p_reference_no IS NOT NULL AND length(p_reference_no)>200 OR
     p_note IS NOT NULL AND length(p_note)>2000 THEN
    RAISE EXCEPTION 'ข้อมูลรายจ่ายยาวเกินกำหนด' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.company_expenses(expense_date,category,amount,vendor,reference_no,note,created_by)
  VALUES (p_expense_date,btrim(p_category),round(p_amount,2),NULLIF(btrim(p_vendor),''),NULLIF(btrim(p_reference_no),''),NULLIF(btrim(p_note),''),v_actor)
  RETURNING id INTO v_id;
  PERFORM public.fn_log('COMPANY_EXPENSE_SUBMITTED','company_expense',v_id,'บันทึกรายจ่ายบริษัทเพื่อรอตรวจสอบ');
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_tax_reserve_change_history(p_limit integer DEFAULT 50)
 RETURNS TABLE(change_id bigint, old_rate numeric, new_rate numeric, orders_reprocessed integer, changed_by bigint, changed_at timestamp with time zone, note text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin();
BEGIN
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'limit must be between 1 and 200' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT a.id, a.old_tax_reserve_percent, a.new_tax_reserve_percent,
         a.qualifying_orders_reprocessed, a.changed_by, a.changed_at, a.note
  FROM public.platform_finance_setting_changes a
  ORDER BY a.changed_at DESC, a.id DESC
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_verify_payment(p_payment_id bigint, p_ok boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('payments.verify');
  v_payment public.payments%ROWTYPE;
  v_order public.orders%ROWTYPE;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE='42501'; END IF;
  IF p_payment_id IS NULL OR p_ok IS NULL THEN RAISE EXCEPTION 'ข้อมูลตรวจสอบการชำระเงินไม่ครบ' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_payment FROM public.payments WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการชำระเงิน'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id=v_payment.order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์ที่ผูกกับรายการชำระเงิน'; END IF;
  IF v_payment.status <> 'pending' THEN RAISE EXCEPTION 'รายการชำระเงินนี้ถูกตรวจสอบไปแล้ว'; END IF;

  IF p_ok THEN
    IF v_order.status IN ('cancelled'::public.order_status,'merchant_rejected'::public.order_status,'delivered'::public.order_status) THEN
      RAISE EXCEPTION 'ไม่สามารถยืนยันการชำระเงินของออเดอร์ที่ยกเลิก ร้านปฏิเสธ หรือส่งสำเร็จแล้ว';
    END IF;
    IF v_order.payment_method='cash'::public.payment_method THEN RAISE EXCEPTION 'ออเดอร์เงินสดไม่ควรยืนยันผ่านรายการโอนเงิน'; END IF;
    IF v_payment.method IS DISTINCT FROM v_order.payment_method THEN RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์'; END IF;
    IF v_order.payment_status <> 'unpaid'::public.payment_status THEN RAISE EXCEPTION 'สถานะการชำระเงินของออเดอร์ไม่ใช่รอชำระ'; END IF;

    IF v_payment.payment_part='full' THEN
      IF round(v_payment.amount,2)<>round(v_order.total_amount,2) OR v_order.payment_plan<>'full' THEN
        RAISE EXCEPTION 'ยอดชำระหรือแผนการชำระเงินไม่ตรงกับออเดอร์';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      UPDATE public.orders SET payment_status='paid'::public.payment_status,
        status=CASE WHEN status='pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END
      WHERE id=v_order.id;
    ELSIF v_payment.payment_part='deposit' THEN
      IF v_order.payment_plan<>'deposit' OR round(v_payment.amount,2)<>round(v_order.total_amount/2,2) THEN
        RAISE EXCEPTION 'ยอดมัดจำไม่ตรงกับออเดอร์';
      END IF;
      IF EXISTS(SELECT 1 FROM public.payments WHERE order_id=v_order.id AND payment_part='deposit' AND status='paid') THEN
        RAISE EXCEPTION 'ออเดอร์นี้ชำระมัดจำแล้ว';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      -- Keep order unpaid and unavailable to merchant/rider until balance is confirmed.
    ELSIF v_payment.payment_part='balance' THEN
      IF v_order.payment_plan<>'deposit'
        OR round(v_payment.amount,2)<>round(v_order.total_amount - round(v_order.total_amount/2,2),2)
        OR NOT EXISTS(SELECT 1 FROM public.payments WHERE order_id=v_order.id AND payment_part='deposit' AND status='paid') THEN
        RAISE EXCEPTION 'ยอดคงเหลือไม่ถูกต้อง หรือยังไม่ยืนยันมัดจำ';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      UPDATE public.orders SET payment_status='paid'::public.payment_status,
        status=CASE WHEN status='pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END
      WHERE id=v_order.id;
    ELSE
      RAISE EXCEPTION 'ประเภทการชำระเงินไม่ถูกต้อง';
    END IF;
  ELSE
    UPDATE public.payments SET status='rejected',verified_by=v_me,paid_at=NULL WHERE id=p_payment_id;
  END IF;
  PERFORM public.fn_log(CASE WHEN p_ok THEN 'VERIFY_PAYMENT' ELSE 'REJECT_PAYMENT' END,
    'payment',p_payment_id,'ออเดอร์ ID '||v_order.id||' งวด '||v_payment.payment_part);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_verify_user(p_user_id bigint, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('users.verify');
  v_role public.user_role;
BEGIN
  IF p_user_id IS NULL OR p_approve IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลอนุมัติไม่ครบ' USING ERRCODE = '22023';
  END IF;
  SELECT role INTO v_role FROM public.users WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบผู้ใช้รายนี้'; END IF;
  IF v_role = 'merchant'::public.user_role THEN
    IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles WHERE user_id=p_user_id) THEN
      RAISE EXCEPTION 'ร้านต้องกรอกข้อมูลร้านก่อนอนุมัติ';
    END IF;
  ELSIF v_role = 'rider'::public.user_role THEN
    IF NOT EXISTS (SELECT 1 FROM public.rider_profiles WHERE user_id=p_user_id) THEN
      RAISE EXCEPTION 'ผู้ส่งอาหารต้องกรอกข้อมูลก่อนอนุมัติ';
    END IF;
  ELSE
    RAISE EXCEPTION 'อนุมัติได้เฉพาะร้านอาหารหรือไรเดอร์';
  END IF;

  IF p_approve THEN
    UPDATE public.users SET status='active'::public.user_status, updated_at=now() WHERE id=p_user_id;
    IF v_role='merchant'::public.user_role THEN
      UPDATE public.merchant_profiles SET is_verified=true WHERE user_id=p_user_id;
    ELSE
      UPDATE public.rider_profiles SET is_verified=true WHERE user_id=p_user_id;
    END IF;
    INSERT INTO public.notifications(user_id,title,body)
    VALUES (p_user_id,'บัญชีได้รับการอนุมัติแล้ว','ยินดีต้อนรับสู่ Dumri เริ่มใช้งานได้ทันที');
  ELSE
    UPDATE public.users SET status='suspended'::public.user_status, updated_at=now() WHERE id=p_user_id;
    INSERT INTO public.notifications(user_id,title,body)
    VALUES (p_user_id,'บัญชีไม่ผ่านการตรวจสอบ','กรุณาติดต่อผู้ดูแลระบบเพื่อขอข้อมูลเพิ่มเติม');
  END IF;
  PERFORM public.fn_log(CASE WHEN p_approve THEN 'APPROVE' ELSE 'REJECT' END,v_role::text,p_user_id,'ตรวจสอบสมาชิกใหม่');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_verify_user_raw(p_user_id bigint, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_assert_admin(); v_role user_role;
BEGIN
  SELECT role INTO v_role FROM users WHERE id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบผู้ใช้รายนี้'; END IF;

  IF p_approve THEN
    UPDATE users SET status='active' WHERE id = p_user_id;
    IF v_role='merchant' THEN
      UPDATE merchant_profiles SET is_verified=true WHERE user_id = p_user_id;
    ELSIF v_role='rider' THEN
      UPDATE rider_profiles SET is_verified=true WHERE user_id = p_user_id;
    END IF;
    INSERT INTO notifications (user_id, title, body)
    VALUES (p_user_id, 'บัญชีได้รับการอนุมัติแล้ว', 'ยินดีต้อนรับสู่ดำริ เริ่มใช้งานได้ทันที');
  ELSE
    UPDATE users SET status='suspended' WHERE id = p_user_id;
    INSERT INTO notifications (user_id, title, body)
    VALUES (p_user_id, 'บัญชีไม่ผ่านการตรวจสอบ', 'กรุณาติดต่อผู้ดูแลระบบเพื่อขอข้อมูลเพิ่มเติม');
  END IF;

  PERFORM fn_log(CASE WHEN p_approve THEN 'APPROVE' ELSE 'REJECT' END,
                 v_role::TEXT, p_user_id, 'ตรวจสอบสมาชิกใหม่');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_assert_admin()
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: owner login required' USING ERRCODE = '42501';
  END IF;
  SELECT u.id INTO v_me
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
    AND ap.is_active = true
    AND ap.admin_level = 'owner'
    AND COALESCE(ap.permissions->>'all','false') = 'true'
  LIMIT 1;
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'forbidden: owner permission required' USING ERRCODE = '42501';
  END IF;
  RETURN v_me;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_assert_admin_permission(p_permission text)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint;
  v_permissions jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_permission IS NULL OR length(btrim(p_permission)) = 0 THEN
    RAISE EXCEPTION 'forbidden: authenticated admin permission required' USING ERRCODE = '42501';
  END IF;

  SELECT u.id, ap.permissions
    INTO v_me, v_permissions
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
    AND ap.is_active = true
  LIMIT 1;

  IF v_me IS NULL OR NOT (
    COALESCE(v_permissions->>'all','false') = 'true'
    OR COALESCE(v_permissions->>p_permission,'false') = 'true'
  ) THEN
    RAISE EXCEPTION 'forbidden: missing admin permission %', p_permission USING ERRCODE = '42501';
  END IF;
  RETURN v_me;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_assert_owner()
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: owner login required' USING ERRCODE = '42501';
  END IF;

  v_me := public.fn_my_user_id();

  IF v_me IS DISTINCT FROM 1
     OR public.fn_my_role() IS DISTINCT FROM 'admin'::public.user_role
     OR NOT EXISTS (
       SELECT 1
       FROM public.admin_profiles ap
       JOIN public.users u ON u.id = ap.user_id
       WHERE ap.user_id = v_me
         AND ap.admin_level = 'owner'
         AND ap.is_active = true
         AND u.status = 'active'::public.user_status
         AND u.auth_uid = auth.uid()
     ) THEN
    RAISE EXCEPTION 'forbidden: owner permission required' USING ERRCODE = '42501';
  END IF;

  RETURN v_me;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_calc_subtotal(p_merchant_id bigint, p_items jsonb)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  it jsonb;
  v_item_id bigint;
  v_price numeric;
  v_extra numeric;
  v_qty integer;
  v_sum numeric := 0;
  v_option_ids jsonb;
  v_option_count integer;
  v_distinct_option_count integer;
  g record;
  v_selected_count integer;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า';
  END IF;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    IF jsonb_typeof(it) <> 'object' OR NULLIF(it->>'item_id','') IS NULL THEN
      RAISE EXCEPTION 'รูปแบบรายการอาหารไม่ถูกต้อง';
    END IF;

    v_item_id := (it->>'item_id')::bigint;
    v_qty := COALESCE((it->>'quantity')::integer, 1);
    IF v_qty < 1 OR v_qty > 99 THEN
      RAISE EXCEPTION 'จำนวนอาหารต้องอยู่ระหว่าง 1 ถึง 99';
    END IF;

    SELECT mi.price INTO v_price
    FROM public.menu_items mi
    WHERE mi.id = v_item_id
      AND mi.merchant_id = p_merchant_id
      AND mi.is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;

    v_option_ids := COALESCE(it->'option_ids', '[]'::jsonb);
    IF jsonb_typeof(v_option_ids) <> 'array' THEN
      RAISE EXCEPTION 'รูปแบบตัวเลือกอาหารไม่ถูกต้อง';
    END IF;

    SELECT COUNT(*)::integer,
           COUNT(DISTINCT value::bigint)::integer
      INTO v_option_count, v_distinct_option_count
    FROM jsonb_array_elements_text(v_option_ids) AS x(value);

    IF v_option_count <> v_distinct_option_count THEN
      RAISE EXCEPTION 'ไม่สามารถเลือกตัวเลือกเดิมซ้ำได้';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(v_option_ids) AS x(value)
      LEFT JOIN public.options o ON o.id = x.value::bigint
      LEFT JOIN public.option_groups og ON og.id = o.group_id
      WHERE o.id IS NULL OR og.id IS NULL OR og.item_id <> v_item_id
    ) THEN
      RAISE EXCEPTION 'มีตัวเลือกที่ไม่ตรงกับเมนูอาหารนี้';
    END IF;

    FOR g IN
      SELECT og.id, og.name, og.min_select, og.max_select, og.is_required
      FROM public.option_groups og
      WHERE og.item_id = v_item_id
    LOOP
      SELECT COUNT(*)::integer INTO v_selected_count
      FROM public.options o
      WHERE o.group_id = g.id
        AND o.id IN (
          SELECT value::bigint
          FROM jsonb_array_elements_text(v_option_ids) AS x(value)
        );

      IF v_selected_count < GREATEST(COALESCE(g.min_select,0), CASE WHEN g.is_required THEN 1 ELSE 0 END) THEN
        RAISE EXCEPTION 'กรุณาเลือกตัวเลือกให้ครบในกลุ่ม: %', g.name;
      END IF;

      IF g.max_select IS NOT NULL AND v_selected_count > g.max_select THEN
        RAISE EXCEPTION 'เลือกตัวเลือกเกินจำนวนที่กำหนดในกลุ่ม: %', g.name;
      END IF;
    END LOOP;

    SELECT COALESCE(SUM(o.extra_price),0) INTO v_extra
    FROM public.options o
    WHERE o.id IN (
      SELECT value::bigint
      FROM jsonb_array_elements_text(v_option_ids) AS x(value)
    );

    v_sum := v_sum + (v_price + v_extra) * v_qty;
  END LOOP;

  RETURN ROUND(v_sum, 2);
END;
$function$;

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

  -- A pending slip must not remain in the admin payment queue after cancellation.
  UPDATE public.payments
  SET status = 'rejected', paid_at = NULL
  WHERE order_id = p_order_id AND status = 'pending';

  INSERT INTO public.notifications(user_id, title, body, order_id)
  VALUES (
    v_ord.merchant_id,
    'ลูกค้ายกเลิกออเดอร์',
    'ออเดอร์ ' || COALESCE(v_ord.order_no, p_order_id::text) || ' ถูกยกเลิก เหตุผล: ' || v_reason,
    p_order_id
  );

  PERFORM public.fn_log('CANCEL_ORDER', 'order', p_order_id,
    COALESCE(v_ord.order_no, p_order_id::text) || ' : ' || v_reason);
END;
$function$;

