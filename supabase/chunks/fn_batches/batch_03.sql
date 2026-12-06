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

