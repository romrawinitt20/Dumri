SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.fn_admin_resolve_refund(p_refund_id bigint, p_refunded boolean, p_external_reference text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin_permission('refunds.resolve');
  v_refund public.refund_requests%ROWTYPE;
  v_reference text := btrim(COALESCE(p_external_reference,''));
  v_note text := btrim(COALESCE(p_note,''));
BEGIN
  IF p_refund_id IS NULL OR p_refunded IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลการดำเนินการคืนเงินไม่ครบ' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกิน 1000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_refund FROM public.refund_requests WHERE id=p_refund_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบคำขอคืนเงิน'; END IF;
  IF v_refund.status <> 'requested' THEN RAISE EXCEPTION 'คำขอคืนเงินนี้ถูกดำเนินการไปแล้ว'; END IF;

  IF p_refunded THEN
    IF length(v_reference) < 5 OR length(v_reference) > 250 THEN
      RAISE EXCEPTION 'ต้องบันทึกเลขอ้างอิงการโอนคืนเงินที่ตรวจสอบย้อนหลังได้';
    END IF;
    UPDATE public.refund_requests
    SET status='refunded', resolved_at=now(), resolved_by=v_admin_id,
        external_reference=v_reference, admin_note=NULLIF(v_note,'')
    WHERE id=p_refund_id;
    UPDATE public.payments SET status='refunded'
    WHERE id=v_refund.payment_id AND status='paid';
    IF NOT FOUND THEN RAISE EXCEPTION 'สถานะรายการชำระเงินเปลี่ยนไปแล้ว ไม่สามารถบันทึกคืนเงินได้'; END IF;
    UPDATE public.orders SET payment_status='refunded'::public.payment_status
    WHERE id=v_refund.order_id AND payment_status='paid'::public.payment_status;
    IF NOT FOUND THEN RAISE EXCEPTION 'สถานะออเดอร์ไม่ตรงกับรายการชำระเงิน'; END IF;
    PERFORM public.fn_log('REFUND_RECORDED','refund_request',p_refund_id,'บันทึกคืนเงินภายนอกแล้ว เลขอ้างอิง: ' || v_reference);
  ELSE
    IF length(v_note) < 3 THEN RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธอย่างน้อย 3 ตัวอักษร'; END IF;
    UPDATE public.refund_requests
    SET status='rejected', resolved_at=now(), resolved_by=v_admin_id, admin_note=v_note
    WHERE id=p_refund_id;
    PERFORM public.fn_log('REFUND_REJECTED','refund_request',p_refund_id,v_note);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_set_gp_exclusion(p_order_id bigint, p_excluded boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin();
  v_order public.orders%ROWTYPE;
BEGIN
  IF COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลสำหรับการเปลี่ยนสถานะการนับ GP';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;

  UPDATE public.orders
  SET gp_excluded = p_excluded,
      gp_exclusion_reason = trim(p_reason)
  WHERE id = p_order_id;

  PERFORM public.fn_log(
    CASE WHEN p_excluded THEN 'GP_ORDER_EXCLUDED' ELSE 'GP_ORDER_INCLUDED' END,
    'order',
    p_order_id,
    trim(p_reason)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_set_user_status(p_user_id bigint, p_status user_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT fn_is_admin() THEN
    RAISE EXCEPTION 'ACCESS_DENIED: สำหรับแอดมินเท่านั้น';
  END IF;
  UPDATE users SET status = p_status, updated_at = now() WHERE id = p_user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_set_user_status_raw(p_user_id bigint, p_status user_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_assert_admin();
BEGIN
  IF p_user_id = v_me THEN RAISE EXCEPTION 'ไม่สามารถเปลี่ยนสถานะบัญชีตัวเองได้'; END IF;
  UPDATE users SET status = p_status WHERE id = p_user_id;
  IF p_status <> 'active' THEN
    UPDATE rider_profiles SET is_online=false WHERE user_id = p_user_id;
    UPDATE merchant_profiles SET is_open=false WHERE user_id = p_user_id;
  END IF;
  PERFORM fn_log('SET_STATUS','user',p_user_id,'เปลี่ยนสถานะเป็น ' || p_status);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_stats()
 RETURNS TABLE(today_orders integer, today_gmv numeric, today_revenue numeric, month_gmv numeric, month_revenue numeric, online_riders integer, open_merchants integer, pending_approvals integer, problem_orders integer, unpaid_slips integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin();
  RETURN QUERY
  SELECT
    COUNT(*) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date = (now() AT TIME ZONE 'Asia/Bangkok')::date)::integer,
    COALESCE(SUM(total_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date = (now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    COALESCE(SUM(platform_fee + gp_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date = (now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    COALESCE(SUM(total_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date >= date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    COALESCE(SUM(platform_fee + gp_amount) FILTER (WHERE (placed_at AT TIME ZONE 'Asia/Bangkok')::date >= date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok')::date AND status='delivered'),0),
    (SELECT COUNT(*)::integer FROM public.rider_profiles WHERE is_online AND is_verified),
    (SELECT COUNT(*)::integer FROM public.merchant_profiles WHERE is_open AND is_verified),
    (SELECT COUNT(*)::integer FROM public.users WHERE status='pending'),
    COUNT(*) FILTER (WHERE status='ready_for_pickup' AND ready_at < now() - interval '15 minutes')::integer,
    (SELECT COUNT(*)::integer FROM public.payments WHERE status='pending' AND slip_url IS NOT NULL)
  FROM public.orders;
END;
$function$;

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

CREATE OR REPLACE FUNCTION public.fn_complaint_assign(p_complaint_id bigint, p_priority smallint DEFAULT NULL::smallint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_code VARCHAR(20);
BEGIN
  IF NOT fn_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED');
  END IF;

  UPDATE complaints
     SET assigned_to = v_me,
         priority    = COALESCE(p_priority, priority),
         status      = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END,
         updated_at  = now()
   WHERE id = p_complaint_id
   RETURNING ticket_code INTO v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND');
  END IF;
  RETURN jsonb_build_object('ok', true, 'ticket_code', v_code);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_create(p_subject character varying, p_detail text, p_category complaint_category DEFAULT 'other'::complaint_category, p_order_id bigint DEFAULT NULL::bigint, p_against_id bigint DEFAULT NULL::bigint, p_images text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_code VARCHAR(20); v_id BIGINT;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  -- อ้างออเดอร์ได้เฉพาะออเดอร์ที่ตัวเองเกี่ยวข้องจริง
  IF p_order_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM orders
       WHERE id = p_order_id
         AND v_me IN (customer_id, merchant_id, rider_id)
     ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER');
  END IF;

  v_code := 'DR-' || to_char(now(),'YYMMDD') || '-' ||
            lpad((floor(random()*10000))::TEXT, 4, '0');

  INSERT INTO complaints (ticket_code, order_id, reporter_id, against_id,
                          category, subject, detail, images)
  VALUES (v_code, p_order_id, v_me, p_against_id,
          p_category, p_subject, p_detail, COALESCE(p_images,'{}'))
  RETURNING id INTO v_id;

  INSERT INTO complaint_messages (complaint_id, sender_id, message, images)
  VALUES (v_id, v_me, p_detail, COALESCE(p_images,'{}'));

  PERFORM fn_notify(v_me, 'complaint', 'รับเรื่องร้องเรียนแล้ว',
    'เลขที่ตั๋ว ' || v_code || ' ทีมงานกำลังตรวจสอบให้ครับ',
    jsonb_build_object('complaint_id', v_id, 'ticket_code', v_code));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'ticket_code', v_code);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_detail(p_complaint_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_admin BOOLEAN := fn_is_admin(); v JSONB;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  SELECT jsonb_build_object(
    'ok', true, 'is_admin_view', v_admin,
    'complaint', jsonb_build_object(
      'id', c.id, 'ticket_code', c.ticket_code, 'subject', c.subject,
      'detail', c.detail, 'category', c.category, 'status', c.status,
      'priority', c.priority, 'images', c.images,
      'order_id', c.order_id, 'order_no', o.order_no,
      'order_total',   CASE WHEN v_admin THEN o.total_amount END,
      'reporter_id',   CASE WHEN v_admin THEN c.reporter_id END,
      'reporter_name', CASE WHEN v_admin THEN ru.full_name END,
      'reporter_role', CASE WHEN v_admin THEN ru.role::TEXT END,
      'against_id',    CASE WHEN v_admin THEN c.against_id END,
      'against_name',  CASE WHEN v_admin THEN au.full_name END,
      'assigned_to',   CASE WHEN v_admin THEN c.assigned_to END,
      'resolution', c.resolution, 'refund_amount', c.refund_amount,
      'resolved_at', c.resolved_at, 'created_at', c.created_at
    ),
    'messages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', m.id, 'sender_id', m.sender_id, 'sender_name', su.full_name,
               'sender_role', su.role::TEXT, 'message', m.message,
               'images', m.images, 'is_internal', m.is_internal,
               'created_at', m.created_at
             ) ORDER BY m.created_at)
      FROM complaint_messages m
      JOIN users su ON su.id = m.sender_id
      WHERE m.complaint_id = c.id
        AND (v_admin OR m.is_internal = false)      -- 🔒 บันทึกภายในไม่หลุด
    ), '[]'::jsonb)
  ) INTO v
  FROM complaints c
  JOIN users ru ON ru.id = c.reporter_id
  LEFT JOIN users  au ON au.id = c.against_id
  LEFT JOIN orders o  ON o.id  = c.order_id
  WHERE c.id = p_complaint_id
    AND (v_admin OR c.reporter_id = v_me);          -- 🔒 ไม่ใช่ของตัวเอง = ไม่เห็น

  IF v IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED');
  END IF;
  RETURN v;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_reply(p_complaint_id bigint, p_message text, p_images text[] DEFAULT '{}'::text[], p_internal boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me BIGINT := fn_uid(); v_admin BOOLEAN := fn_is_admin();
  v_owner BIGINT; v_status complaint_status; v_assigned BIGINT; v_code VARCHAR(20);
  v_internal BOOLEAN;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;
  IF p_message IS NULL OR length(trim(p_message)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'EMPTY_MESSAGE');
  END IF;

  SELECT reporter_id, status, assigned_to, ticket_code
    INTO v_owner, v_status, v_assigned, v_code
  FROM complaints WHERE id = p_complaint_id;

  IF NOT FOUND OR NOT (v_admin OR v_owner = v_me) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED');
  END IF;
  IF NOT v_admin AND v_status IN ('resolved','rejected','closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CASE_CLOSED');
  END IF;

  v_internal := v_admin AND COALESCE(p_internal, false);   -- 🔒 ผู้ใช้ตั้ง internal ไม่ได้

  INSERT INTO complaint_messages (complaint_id, sender_id, message, images, is_internal)
  VALUES (p_complaint_id, v_me, p_message, COALESCE(p_images,'{}'), v_internal);

  UPDATE complaints
     SET status = CASE WHEN v_admin AND status = 'open' THEN 'in_progress' ELSE status END,
         updated_at = now()
   WHERE id = p_complaint_id;

  IF NOT v_internal THEN
    IF v_admin AND v_owner <> v_me THEN
      PERFORM fn_notify(v_owner, 'complaint', 'มีข้อความใหม่ในเรื่องร้องเรียน',
        'ตั๋ว ' || v_code || ' : ' || left(p_message, 80),
        jsonb_build_object('complaint_id', p_complaint_id));
    ELSIF NOT v_admin AND v_assigned IS NOT NULL THEN
      PERFORM fn_notify(v_assigned, 'complaint', 'ลูกค้าตอบกลับในเคส',
        v_code || ' : ' || left(p_message, 80),
        jsonb_build_object('complaint_id', p_complaint_id));
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_complaint_resolve(p_complaint_id bigint, p_status complaint_status, p_resolution text, p_refund numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_reporter BIGINT; v_code VARCHAR(20);
BEGIN
  IF NOT fn_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED');
  END IF;
  IF p_status NOT IN ('resolved','rejected','closed') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
  END IF;

  UPDATE complaints
     SET status = p_status, resolution = p_resolution,
         refund_amount = GREATEST(COALESCE(p_refund, 0), 0),
         assigned_to = v_me, resolved_at = now(), updated_at = now()
   WHERE id = p_complaint_id
   RETURNING reporter_id, ticket_code INTO v_reporter, v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND');
  END IF;

  PERFORM fn_notify(v_reporter, 'complaint', 'เรื่องร้องเรียนได้ข้อสรุปแล้ว',
    'ตั๋ว ' || v_code || ' : ' || COALESCE(p_resolution, '-'),
    jsonb_build_object('complaint_id', p_complaint_id, 'refund', p_refund));

  RETURN jsonb_build_object('ok', true);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_create_merchant_profile(p_shop_name text, p_shop_slug text, p_phone text, p_address_text text, p_lat numeric, p_lng numeric, p_category text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_zone_id bigint DEFAULT NULL::bigint)
 RETURNS merchant_profiles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id bigint;
  v_role user_role;
  v_status user_status;
  v_profile public.merchant_profiles%ROWTYPE;
  v_slug text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED: กรุณาเข้าสู่ระบบก่อน';
  END IF;

  v_user_id := public.fn_my_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND: ไม่พบบัญชีผู้ใช้ที่เชื่อมกับการเข้าสู่ระบบ';
  END IF;

  SELECT u.role, u.status
    INTO v_role, v_status
  FROM public.users u
  WHERE u.id = v_user_id
    AND u.auth_uid = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_role <> 'merchant' THEN
    RAISE EXCEPTION 'MERCHANT_ONLY: ฟังก์ชันนี้สำหรับบัญชีร้านอาหารเท่านั้น';
  END IF;

  IF v_status IN ('suspended', 'banned') THEN
    RAISE EXCEPTION 'ACCOUNT_RESTRICTED: บัญชีนี้ถูกระงับหรือแบน';
  END IF;

  IF EXISTS (SELECT 1 FROM public.merchant_profiles m WHERE m.user_id = v_user_id) THEN
    RAISE EXCEPTION 'PROFILE_EXISTS: บัญชีนี้มีโปรไฟล์ร้านแล้ว';
  END IF;

  IF length(trim(coalesce(p_shop_name, ''))) < 2 OR length(trim(p_shop_name)) > 120 THEN
    RAISE EXCEPTION 'INVALID_SHOP_NAME: ชื่อร้านต้องมี 2-120 ตัวอักษร';
  END IF;

  v_slug := lower(trim(coalesce(p_shop_slug, '')));
  IF length(v_slug) < 3 OR length(v_slug) > 80 OR v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'INVALID_SHOP_SLUG: รหัสร้านต้องเป็น a-z, 0-9 และขีดกลาง โดยไม่มีช่องว่าง';
  END IF;

  IF length(regexp_replace(coalesce(p_phone, ''), '\s', '', 'g')) < 9
     OR length(regexp_replace(coalesce(p_phone, ''), '\s', '', 'g')) > 20 THEN
    RAISE EXCEPTION 'INVALID_PHONE: กรุณากรอกเบอร์โทรร้านให้ถูกต้อง';
  END IF;

  IF length(trim(coalesce(p_address_text, ''))) < 5 OR length(trim(p_address_text)) > 500 THEN
    RAISE EXCEPTION 'INVALID_ADDRESS: ที่อยู่ร้านต้องมี 5-500 ตัวอักษร';
  END IF;

  IF p_lat IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng IS NULL OR p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'INVALID_COORDINATES: พิกัดละติจูด/ลองจิจูดไม่ถูกต้อง';
  END IF;

  IF p_category IS NOT NULL AND length(trim(p_category)) > 80 THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: หมวดหมู่ยาวเกินไป';
  END IF;
  IF p_description IS NOT NULL AND length(p_description) > 2000 THEN
    RAISE EXCEPTION 'INVALID_DESCRIPTION: รายละเอียดร้านยาวเกินไป';
  END IF;

  IF p_zone_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.zones z WHERE z.id = p_zone_id AND z.is_active = true
  ) THEN
    RAISE EXCEPTION 'INVALID_ZONE: ไม่พบโซนที่เปิดใช้งาน';
  END IF;

  INSERT INTO public.merchant_profiles (
    user_id, shop_name, shop_slug, phone, address_text, lat, lng,
    category, description, zone_id, is_open, is_verified
  ) VALUES (
    v_user_id, trim(p_shop_name), v_slug, trim(p_phone), trim(p_address_text),
    p_lat, p_lng, nullif(trim(coalesce(p_category, '')), ''),
    nullif(trim(coalesce(p_description, '')), ''), p_zone_id, false, false
  )
  RETURNING * INTO v_profile;

  RETURN v_profile;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'SHOP_SLUG_TAKEN: รหัสร้านนี้มีผู้ใช้แล้ว กรุณาเลือกชื่ออื่น';
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_create_rider_profile(p_national_id text, p_license_no text, p_vehicle_type text, p_vehicle_plate text, p_bank_name text, p_bank_account text, p_zone text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_uid bigint; v_role public.user_role; v_status public.user_status;
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  v_uid := public.fn_my_user_id();
  select role,status into v_role,v_status from public.users where id=v_uid and auth_uid=auth.uid();
  if v_uid is null or v_role is distinct from 'rider'::public.user_role then raise exception 'ฟังก์ชันนี้ใช้ได้เฉพาะบัญชีไรเดอร์'; end if;
  if v_status in ('suspended'::public.user_status,'banned'::public.user_status) then raise exception 'บัญชีนี้ถูกระงับการใช้งาน'; end if;
  if exists(select 1 from public.rider_profiles where user_id=v_uid) then raise exception 'บัญชีนี้ส่งข้อมูลไรเดอร์แล้ว'; end if;
  if coalesce(p_national_id,'') !~ '^[0-9]{13}$' then raise exception 'กรุณากรอกเลขบัตรประชาชน 13 หลัก'; end if;
  if coalesce(length(trim(p_vehicle_type)),0)<2 or coalesce(length(trim(p_vehicle_plate)),0)<2 then raise exception 'กรุณากรอกประเภทรถและทะเบียนรถ'; end if;
  if coalesce(length(trim(p_bank_name)),0)<2 or coalesce(length(trim(p_bank_account)),0)<4 then raise exception 'กรุณากรอกธนาคารและเลขบัญชีรับเงิน'; end if;
  insert into public.rider_profiles(user_id,national_id,license_no,vehicle_type,vehicle_plate,bank_name,bank_account,zone,is_online,is_verified)
  values(v_uid,p_national_id,nullif(trim(p_license_no),''),trim(p_vehicle_type),trim(p_vehicle_plate),trim(p_bank_name),trim(p_bank_account),nullif(trim(p_zone),''),false,false);
end; $function$;

CREATE OR REPLACE FUNCTION public.fn_customer_payment_due(p_order_id bigint)
 RETURNS TABLE(payment_part text, amount numeric, total_amount numeric, payment_plan text, payment_pending boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_o public.orders%ROWTYPE;
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id AND customer_id=v_me;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.payment_status='paid'::public.payment_status THEN
    RETURN QUERY SELECT 'paid'::text,0::numeric,v_o.total_amount,v_o.payment_plan,false;
    RETURN;
  END IF;
  IF v_o.payment_plan='deposit' THEN
    IF EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=v_o.id AND p.payment_part='deposit' AND p.status='paid') THEN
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
  RETURN QUERY SELECT v_part,v_amount,v_o.total_amount,v_o.payment_plan,
    EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=v_o.id AND p.payment_part=v_part AND p.status='pending');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_customer_refund_status(p_order_id bigint)
 RETURNS TABLE(refund_id bigint, order_id bigint, amount numeric, reason text, refund_status text, requested_at timestamp with time zone, resolved_at timestamp with time zone, external_reference text, admin_note text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_customer_id bigint := public.fn_my_user_id();
BEGIN
  IF v_customer_id IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = p_order_id AND o.customer_id = v_customer_id
  ) THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;

  RETURN QUERY
  SELECT rr.id, rr.order_id, rr.amount, rr.reason, rr.status,
         rr.requested_at, rr.resolved_at, rr.external_reference,
         NULL::text AS admin_note
  FROM public.refund_requests rr
  WHERE rr.order_id = p_order_id
    AND rr.customer_id = v_customer_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_customer_request_refund(p_order_id bigint, p_reason text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_customer_id bigint := public.fn_my_user_id();
  v_order public.orders%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason,''));
  v_refund_id bigint;
BEGIN
  IF v_customer_id IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และเหตุผล 3–500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id AND customer_id = v_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;

  IF v_order.payment_status <> 'paid'::public.payment_status
     OR v_order.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ขอคืนเงินได้เฉพาะออเดอร์ที่ชำระแบบไม่ใช่เงินสดและสถานะชำระแล้ว';
  END IF;

  IF v_order.status NOT IN ('cancelled'::public.order_status,'merchant_rejected'::public.order_status) THEN
    RAISE EXCEPTION 'ออเดอร์ต้องถูกยกเลิกหรือร้านค้าปฏิเสธก่อนจึงขอคืนเงินได้';
  END IF;

  SELECT * INTO v_payment
  FROM public.payments
  WHERE order_id = p_order_id AND status = 'paid'
  ORDER BY paid_at DESC NULLS LAST, id DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบรายการชำระเงินจริงที่ยืนยันแล้ว';
  END IF;

  INSERT INTO public.refund_requests(order_id,payment_id,customer_id,amount,reason)
  VALUES (p_order_id,v_payment.id,v_customer_id,v_payment.amount,v_reason)
  RETURNING id INTO v_refund_id;

  PERFORM public.fn_log('REFUND_REQUEST','refund_request',v_refund_id,
    'ลูกค้าขอคืนเงินออเดอร์ ' || COALESCE(v_order.order_no,p_order_id::text));

  RETURN v_refund_id;
END;
$function$;

