SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_expense_category_summary(p_period_start date, p_period_end date)
 RETURNS TABLE(category text, approved_total numeric, pending_total numeric, rejected_total numeric, item_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start
     OR p_period_end - p_period_start > 366 THEN
    RAISE EXCEPTION 'ช่วงวันที่ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT e.category,
    COALESCE(sum(e.amount) FILTER (WHERE e.status='approved'),0)::numeric,
    COALESCE(sum(e.amount) FILTER (WHERE e.status='submitted'),0)::numeric,
    COALESCE(sum(e.amount) FILTER (WHERE e.status='rejected'),0)::numeric,
    count(*)::bigint
  FROM public.company_expenses e
  WHERE e.expense_date BETWEEN p_period_start AND p_period_end
  GROUP BY e.category
  ORDER BY e.category;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_expenses(p_period_start date, p_period_end date, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 200)
 RETURNS TABLE(expense_id bigint, expense_date date, category text, amount numeric, vendor text, reference_no text, note text, status text, created_by bigint, created_by_name character varying, reviewed_by bigint, reviewed_by_name character varying, reviewed_at timestamp with time zone, review_note text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start
     OR p_period_end - p_period_start > 366 THEN
    RAISE EXCEPTION 'ช่วงวันที่ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('submitted','approved','rejected') THEN
    RAISE EXCEPTION 'สถานะรายจ่ายไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'limit ต้องอยู่ระหว่าง 1 ถึง 500' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT e.id,e.expense_date,e.category,e.amount,e.vendor,e.reference_no,e.note,e.status,
         e.created_by,creator.full_name,e.reviewed_by,reviewer.full_name,e.reviewed_at,e.review_note,e.created_at
  FROM public.company_expenses e
  JOIN public.users creator ON creator.id=e.created_by
  LEFT JOIN public.users reviewer ON reviewer.id=e.reviewed_by
  WHERE e.expense_date BETWEEN p_period_start AND p_period_end
    AND (p_status IS NULL OR e.status=p_status)
  ORDER BY e.expense_date DESC,e.id DESC LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_export_orders(p_period_start date, p_period_end date, p_limit integer DEFAULT 5000)
 RETURNS TABLE(order_no character varying, delivered_local timestamp without time zone, merchant_name character varying, payment_method text, subtotal numeric, delivery_fee numeric, platform_fee numeric, customer_total numeric, gp_percent numeric, gp_amount numeric, merchant_payout numeric, rider_payout numeric, tax_reserve_recorded numeric, platform_wallet_recorded numeric, gp_excluded boolean, gp_exclusion_reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start
     OR p_period_end - p_period_start > 366 THEN
    RAISE EXCEPTION 'ช่วงวันที่ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 5000 THEN
    RAISE EXCEPTION 'จำนวนแถวต้องอยู่ระหว่าง 1 ถึง 5000' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT o.order_no,
    o.delivered_at AT TIME ZONE 'Asia/Bangkok',
    m.shop_name,
    o.payment_method::text,
    o.subtotal,
    o.delivery_fee::numeric,
    o.platform_fee::numeric,
    o.total_amount,
    o.gp_percent,
    o.gp_amount,
    o.merchant_payout,
    o.rider_payout::numeric,
    COALESCE(f.tax_reserve_recorded,0),
    COALESCE(f.wallet_recorded,0),
    COALESCE(o.gp_excluded,false),
    o.gp_exclusion_reason
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id=o.merchant_id
  LEFT JOIN public.platform_order_financials f ON f.order_id=o.id
  WHERE o.delivered_at >= (p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND o.delivered_at < ((p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND o.status='delivered'::public.order_status
    AND o.payment_status='paid'::public.payment_status
  ORDER BY o.delivered_at,o.id
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_monthly_summary(p_year integer)
 RETURNS TABLE(report_year integer, report_month integer, month_start date, month_end date, delivered_orders bigint, gross_food_sales numeric, platform_fee_revenue numeric, gp_revenue_gross numeric, gp_reversals numeric, gp_revenue_net numeric, approved_expenses numeric, pending_expenses numeric, estimated_operating_result numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_year IS NULL OR p_year < 2000 OR p_year > 2200 THEN
    RAISE EXCEPTION 'ปีที่ระบุต้องอยู่ระหว่าง 2000 ถึง 2200' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT p_year, extract(month from d)::integer, d::date, (d + interval '1 month - 1 day')::date,
         r.delivered_orders,r.gross_food_sales,r.platform_fee_revenue,r.gp_revenue_gross,
         r.gp_reversals,r.gp_revenue_net,r.approved_expenses,r.pending_expenses,r.estimated_operating_result
  FROM generate_series(make_date(p_year,1,1)::timestamp,make_date(p_year,12,1)::timestamp,interval '1 month') d
  CROSS JOIN LATERAL public.fn_admin_accounting_report(d::date,(d + interval '1 month - 1 day')::date) r
  ORDER BY extract(month from d);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_report(p_period_start date, p_period_end date)
 RETURNS TABLE(period_start date, period_end date, delivered_orders bigint, gross_food_sales numeric, platform_fee_revenue numeric, gp_revenue_gross numeric, gp_reversals numeric, gp_revenue_net numeric, approved_expenses numeric, pending_expenses numeric, estimated_operating_result numeric, tax_reserve_percent numeric, tax_reserve_allocated numeric, platform_wallet_allocated numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start
     OR p_period_end - p_period_start > 366 THEN
    RAISE EXCEPTION 'กรุณาระบุช่วงวันที่ถูกต้อง ไม่เกิน 367 วัน' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH order_rev AS (
    SELECT
      count(*)::bigint AS order_count,
      COALESCE(sum(o.subtotal),0)::numeric AS food_sales,
      COALESCE(sum(o.platform_fee),0)::numeric AS platform_fees,
      COALESCE(sum(o.gp_amount),0)::numeric AS gp_gross
    FROM public.orders o
    WHERE o.delivered_at >= (p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND o.delivered_at < ((p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND o.status = 'delivered'::public.order_status
      AND o.payment_status = 'paid'::public.payment_status
      AND COALESCE(o.gp_excluded,false) = false
  ),
  ledger_rev AS (
    SELECT
      COALESCE(sum(CASE WHEN l.entry_type='gp_reversal' THEN abs(l.amount) ELSE 0 END),0)::numeric AS reversals,
      COALESCE(sum(CASE WHEN l.account_code='tax_reserve' AND l.entry_type='gp_allocation' THEN l.amount ELSE 0 END),0)::numeric AS tax_allocated,
      COALESCE(sum(CASE WHEN l.account_code='platform_wallet' AND l.entry_type='gp_allocation' THEN l.amount ELSE 0 END),0)::numeric AS wallet_allocated
    FROM public.platform_financial_ledger l
    WHERE l.created_at >= (p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND l.created_at < ((p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')
  ),
  expense_totals AS (
    SELECT
      COALESCE(sum(e.amount) FILTER (WHERE e.status='approved'),0)::numeric AS approved_total,
      COALESCE(sum(e.amount) FILTER (WHERE e.status='submitted'),0)::numeric AS pending_total
    FROM public.company_expenses e
    WHERE e.expense_date BETWEEN p_period_start AND p_period_end
  ),
  setting AS (
    SELECT tax_reserve_percent FROM public.platform_finance_settings WHERE id=1
  )
  SELECT
    p_period_start,p_period_end,r.order_count,r.food_sales,r.platform_fees,r.gp_gross,
    l.reversals,(r.gp_gross-l.reversals)::numeric,
    e.approved_total,e.pending_total,
    (r.platform_fees+r.gp_gross-l.reversals-e.approved_total)::numeric,
    s.tax_reserve_percent,l.tax_allocated,l.wallet_allocated
  FROM order_rev r CROSS JOIN ledger_rev l CROSS JOIN expense_totals e CROSS JOIN setting s;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_accounting_yearly_summary(p_year integer)
 RETURNS TABLE(report_year integer, delivered_orders bigint, gross_food_sales numeric, platform_fee_revenue numeric, gp_revenue_gross numeric, gp_reversals numeric, gp_revenue_net numeric, approved_expenses numeric, pending_expenses numeric, estimated_operating_result numeric, tax_reserve_percent numeric, tax_reserve_allocated numeric, platform_wallet_allocated numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('finance.read');
  IF p_year IS NULL OR p_year < 2000 OR p_year > 2200 THEN
    RAISE EXCEPTION 'ปีที่ระบุต้องอยู่ระหว่าง 2000 ถึง 2200' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT p_year,r.delivered_orders,r.gross_food_sales,r.platform_fee_revenue,
         r.gp_revenue_gross,r.gp_reversals,r.gp_revenue_net,r.approved_expenses,
         r.pending_expenses,r.estimated_operating_result,r.tax_reserve_percent,
         r.tax_reserve_allocated,r.platform_wallet_allocated
  FROM public.fn_admin_accounting_report(make_date(p_year,1,1),make_date(p_year,12,31)) r;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_adjust_rider_wallet(p_rider_id bigint, p_amount numeric, p_reason text)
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
  v_reason text := btrim(COALESCE(p_reason,''));
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_rider_id IS NULL OR p_amount IS NULL OR p_amount = 0 OR abs(p_amount) > 100000 THEN
    RAISE EXCEPTION 'invalid wallet adjustment' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 8 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'เหตุผลต้องมีความยาว 8 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.rider_profiles rp
    JOIN public.users u ON u.id = rp.user_id
    WHERE rp.user_id = p_rider_id AND u.role = 'rider'::public.user_role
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

  UPDATE public.rider_wallet_accounts
  SET balance = balance + ROUND(p_amount,2), updated_at = now()
  WHERE rider_wallet_accounts.rider_id = p_rider_id
  RETURNING rider_wallet_accounts.balance INTO v_balance;

  INSERT INTO public.rider_wallet_transactions(
    rider_id, order_id, transaction_type, amount, balance_after, description, created_by
  )
  VALUES (
    p_rider_id, NULL, 'manual_adjustment', ROUND(p_amount,2), v_balance, v_reason, v_me
  )
  RETURNING id INTO v_tx_id;

  RETURN QUERY SELECT p_rider_id, v_balance, v_tx_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_assign_rider(p_order_id bigint, p_rider_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
      BEGIN
        IF NOT fn_is_admin() THEN
          RAISE EXCEPTION 'ACCESS_DENIED: ฟังก์ชันนี้สำหรับแอดมินเท่านั้น';
        END IF;
        PERFORM public.fn_admin_assign_rider_raw(p_order_id, p_rider_id);
      END; $function$;

CREATE OR REPLACE FUNCTION public.fn_admin_assign_rider_raw(p_order_id bigint, p_rider_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_assert_admin(); v_busy INT;
BEGIN
  SELECT COUNT(*) INTO v_busy FROM orders
   WHERE rider_id = p_rider_id AND status IN ('rider_assigned','picked_up','delivering');
  IF v_busy > 0 THEN RAISE EXCEPTION 'ไรเดอร์รายนี้มีงานค้างอยู่'; END IF;

  UPDATE orders SET rider_id = p_rider_id, status = 'rider_assigned'
   WHERE id = p_order_id AND status = 'ready_for_pickup';
  IF NOT FOUND THEN RAISE EXCEPTION 'ออเดอร์นี้ไม่อยู่ในสถานะรอไรเดอร์'; END IF;

  INSERT INTO notifications (user_id, title, body, order_id)
  VALUES (p_rider_id, 'ได้รับมอบหมายงานใหม่', 'แอดมินจ่ายงานให้คุณ กรุณาตรวจสอบหน้างานปัจจุบัน', p_order_id);

  PERFORM fn_log('ASSIGN_RIDER','order',p_order_id,'จ่ายงานให้ไรเดอร์ ID ' || p_rider_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_cancel_order(p_order_id bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('orders.cancel');
  v_o public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason,''));
BEGIN
  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิก 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.status IN ('delivered'::public.order_status,'cancelled'::public.order_status) THEN
    RAISE EXCEPTION 'ออเดอร์ส่งสำเร็จหรือถูกยกเลิกแล้ว ไม่สามารถยกเลิกซ้ำได้';
  END IF;
  IF v_o.payment_status = 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์ชำระเงินแล้ว ห้ามยกเลิกโดยตรง ต้องมีขั้นตอนคืนเงินที่ตรวจสอบได้ก่อน';
  END IF;
  UPDATE public.orders SET status='cancelled'::public.order_status,cancel_reason=v_reason,
    cancelled_by=v_me,cancelled_at=now() WHERE id=p_order_id;
  UPDATE public.payments SET status='rejected',paid_at=NULL WHERE order_id=p_order_id AND status='pending';
  INSERT INTO public.notifications(user_id,title,body,order_id)
  SELECT uid,'ออเดอร์ถูกยกเลิกโดยผู้ดูแลระบบ','เหตุผล: '||v_reason,p_order_id
  FROM unnest(ARRAY[v_o.customer_id,v_o.merchant_id,v_o.rider_id]) AS uid
  WHERE uid IS NOT NULL;
  PERFORM public.fn_log('CANCEL_ORDER','order',p_order_id,COALESCE(v_o.order_no,p_order_id::text)||' : '||v_reason);
END;
$function$;

