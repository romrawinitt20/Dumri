SET check_function_bodies = false;
CREATE OR REPLACE FUNCTION public.fn_admin_pending()
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, role user_role, created_at timestamp with time zone, title text, info text, bank text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('users.verify');
  RETURN QUERY
  SELECT u.id, u.full_name, u.phone, u.role, u.created_at,
    COALESCE(m.shop_name, u.full_name)::text,
    CASE WHEN u.role='merchant'
      THEN 'หมวด: ' || COALESCE(m.category,'-') || ' · ' || COALESCE(m.address_text,'-')
      ELSE 'บัตร ' || COALESCE(r.id_card,'-') || ' · ' || COALESCE(r.vehicle_type,'-')
           || ' ' || COALESCE(r.vehicle_plate,'-') || ' · โซน ' || COALESCE(r.zone,'-')
    END::text,
    (COALESCE(m.bank_name, r.bank_name,'-') || ' ' ||
     COALESCE(m.bank_account, r.bank_account,'-'))::text
  FROM public.users u
  LEFT JOIN public.merchant_profiles m ON m.user_id = u.id
  LEFT JOIN public.rider_profiles r ON r.user_id = u.id
  WHERE u.status = 'pending' AND u.role IN ('merchant','rider')
  ORDER BY u.created_at ASC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_pending_payments(p_limit integer DEFAULT 100)
 RETURNS TABLE(payment_id bigint, order_id bigint, order_no character varying, customer_name character varying, payment_method text, amount numeric, slip_object_path text, submitted_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('payments.verify');
  IF p_limit IS NULL OR p_limit<1 OR p_limit>200 THEN RAISE EXCEPTION 'limit must be between 1 and 200' USING ERRCODE='22023'; END IF;
  RETURN QUERY
  SELECT p.id,o.id,o.order_no,u.full_name,p.method::text || ' / ' || p.payment_part,p.amount,p.slip_url,p.created_at
  FROM public.payments p JOIN public.orders o ON o.id=p.order_id JOIN public.users u ON u.id=o.customer_id
  WHERE p.status='pending'
    AND ((p.payment_part='full' AND o.payment_status='unpaid'::public.payment_status)
      OR (p.payment_part='deposit' AND o.payment_plan='deposit' AND o.payment_status='unpaid'::public.payment_status
          AND NOT EXISTS(SELECT 1 FROM public.payments d WHERE d.order_id=o.id AND d.payment_part='deposit' AND d.status='paid'))
      OR (p.payment_part='balance' AND o.payment_plan='deposit' AND o.payment_status='unpaid'::public.payment_status
          AND EXISTS(SELECT 1 FROM public.payments d WHERE d.order_id=o.id AND d.payment_part='deposit' AND d.status='paid')))
    AND o.status IN ('pending_payment'::public.order_status,'placed'::public.order_status)
    AND o.payment_method <> 'cash'::public.payment_method
  ORDER BY p.created_at ASC,p.id ASC LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_platform_finance_ledger(p_limit integer DEFAULT 50, p_account_code text DEFAULT NULL::text)
 RETURNS TABLE(ledger_id bigint, order_id bigint, account_code text, entry_type text, amount numeric, description text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role := public.fn_my_role();
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit,50),1),100);
BEGIN
  IF public.fn_my_user_id() IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_account_code IS NOT NULL AND p_account_code NOT IN
    ('platform_wallet','tax_reserve','gp_pending_allocation') THEN
    RAISE EXCEPTION 'invalid account code' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT l.id, l.order_id, l.account_code, l.entry_type, l.amount, l.description, l.created_at
  FROM public.platform_financial_ledger l
  WHERE p_account_code IS NULL OR l.account_code = p_account_code
  ORDER BY l.created_at DESC, l.id DESC
  LIMIT v_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_platform_finance_summary()
 RETURNS TABLE(tax_reserve_percent numeric, platform_wallet_balance numeric, tax_reserve_balance numeric, gp_pending_allocation_balance numeric, total_gp_recorded numeric, last_ledger_entry_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role := public.fn_my_role();
BEGIN
  IF public.fn_my_user_id() IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    s.tax_reserve_percent,
    COALESCE(a.platform_wallet_balance,0)::numeric,
    COALESCE(a.tax_reserve_balance,0)::numeric,
    COALESCE(a.gp_pending_balance,0)::numeric,
    COALESCE(f.total_gp_recorded,0)::numeric,
    a.last_ledger_entry_at
  FROM public.platform_finance_settings s
  CROSS JOIN LATERAL (
    SELECT
      SUM(l.amount) FILTER (WHERE l.account_code = 'platform_wallet') AS platform_wallet_balance,
      SUM(l.amount) FILTER (WHERE l.account_code = 'tax_reserve') AS tax_reserve_balance,
      SUM(l.amount) FILTER (WHERE l.account_code = 'gp_pending_allocation') AS gp_pending_balance,
      MAX(l.created_at) AS last_ledger_entry_at
    FROM public.platform_financial_ledger l
  ) a
  CROSS JOIN LATERAL (
    SELECT SUM(pof.gp_recorded) AS total_gp_recorded
    FROM public.platform_order_financials pof
  ) f
  WHERE s.id = 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_record_rider_wallet_topup(p_rider_id bigint, p_amount numeric, p_reference text, p_note text DEFAULT NULL::text)
 RETURNS TABLE(rider_id bigint, balance numeric, transaction_id bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_balance numeric(12,2);
  v_tx_id bigint;
  v_reference text := btrim(COALESCE(p_reference,''));
  v_note text := btrim(COALESCE(p_note,''));
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_rider_id IS NULL OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 100000 THEN
    RAISE EXCEPTION 'ยอดเติมเงินต้องมากกว่า 0 และไม่เกิน 100000 บาท' USING ERRCODE = '22023';
  END IF;

  IF length(v_reference) < 3 OR length(v_reference) > 200 THEN
    RAISE EXCEPTION 'เลขอ้างอิงต้องมีความยาว 3 ถึง 200 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'หมายเหตุต้องไม่เกิน 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.rider_profiles rp
    JOIN public.users u ON u.id = rp.user_id
    WHERE rp.user_id = p_rider_id
      AND u.role = 'rider'::public.user_role
  ) THEN
    RAISE EXCEPTION 'ไม่พบไรเดอร์';
  END IF;

  INSERT INTO public.rider_wallet_accounts(rider_id,balance)
  VALUES (p_rider_id,0)
  ON CONFLICT (rider_id) DO NOTHING;

  SELECT a.balance INTO v_balance
  FROM public.rider_wallet_accounts a
  WHERE a.rider_id = p_rider_id
  FOR UPDATE;

  UPDATE public.rider_wallet_accounts a
  SET balance = a.balance + ROUND(p_amount,2),
      updated_at = now()
  WHERE a.rider_id = p_rider_id
  RETURNING a.balance INTO v_balance;

  INSERT INTO public.rider_wallet_transactions(
    rider_id, order_id, transaction_type, amount, balance_after,
    description, created_by, external_reference
  )
  VALUES (
    p_rider_id, NULL, 'wallet_topup', ROUND(p_amount,2), v_balance,
    CASE WHEN v_note = '' THEN 'บันทึกเติมเงินโดยแอดมิน อ้างอิง: ' || v_reference
         ELSE 'บันทึกเติมเงินโดยแอดมิน อ้างอิง: ' || v_reference || ' | ' || v_note
    END,
    v_me, v_reference
  )
  RETURNING id INTO v_tx_id;

  RETURN QUERY SELECT p_rider_id, v_balance, v_tx_id;
END;
$function$;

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
