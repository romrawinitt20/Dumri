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

CREATE OR REPLACE FUNCTION public.fn_admin_chart(p_days integer DEFAULT 7)
 RETURNS TABLE(d date, orders integer, gmv numeric, revenue numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin();
  RETURN QUERY
  SELECT g.day::date, COUNT(o.id)::integer,
         COALESCE(SUM(o.total_amount),0), COALESCE(SUM(o.platform_fee + o.gp_amount),0)
  FROM generate_series(
    CURRENT_DATE - (GREATEST(1,LEAST(COALESCE(p_days,7),90)) - 1),
    CURRENT_DATE, interval '1 day'
  ) AS g(day)
  LEFT JOIN public.orders o
    ON (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date = g.day::date
   AND o.status = 'delivered'
  GROUP BY g.day ORDER BY g.day;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_complaint_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v JSONB;
BEGIN
  IF NOT fn_is_admin() THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
  SELECT jsonb_build_object(
    'open',        COUNT(*) FILTER (WHERE status = 'open'),
    'in_progress', COUNT(*) FILTER (WHERE status = 'in_progress'),
    'resolved',    COUNT(*) FILTER (WHERE status = 'resolved'),
    'rejected',    COUNT(*) FILTER (WHERE status = 'rejected'),
    'closed',      COUNT(*) FILTER (WHERE status = 'closed'),
    'urgent',      COUNT(*) FILTER (WHERE priority = 1 AND status IN ('open','in_progress')),
    'today',       COUNT(*) FILTER (WHERE created_at >= date_trunc('day', now())),
    'refund_total',COALESCE(SUM(refund_amount), 0)
  ) INTO v FROM complaints;
  RETURN v;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_admin_complaints(p_status complaint_status DEFAULT NULL::complaint_status)
 RETURNS TABLE(id bigint, ticket_code character varying, subject character varying, category complaint_category, status complaint_status, priority smallint, reporter_name character varying, order_id bigint, created_at timestamp with time zone, msg_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT fn_is_admin() THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
  RETURN QUERY
    SELECT c.id, c.ticket_code, c.subject, c.category, c.status, c.priority,
           u.full_name, c.order_id, c.created_at,
           (SELECT COUNT(*)::INT FROM complaint_messages m WHERE m.complaint_id = c.id)
    FROM complaints c
    JOIN users u ON u.id = c.reporter_id
    WHERE (p_status IS NULL OR c.status = p_status)
    ORDER BY c.priority ASC, c.created_at DESC;
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_admin_financial_reconciliation()
 RETURNS TABLE(check_name text, expected_amount numeric, recorded_amount numeric, difference numeric, check_status text, details text)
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

  RETURN QUERY
  WITH platform_ledger AS (
    SELECT
      COALESCE(SUM(amount) FILTER (WHERE account_code='platform_wallet'),0)::numeric AS wallet,
      COALESCE(SUM(amount) FILTER (WHERE account_code='tax_reserve'),0)::numeric AS tax,
      COALESCE(SUM(amount) FILTER (WHERE account_code='gp_pending_allocation'),0)::numeric AS pending
    FROM public.platform_financial_ledger
  ),
  financial_snapshots AS (
    SELECT
      COALESCE(SUM(wallet_recorded),0)::numeric AS wallet,
      COALESCE(SUM(tax_reserve_recorded),0)::numeric AS tax,
      COALESCE(SUM(unallocated_recorded),0)::numeric AS pending,
      COALESCE(SUM(gp_recorded),0)::numeric AS gp
    FROM public.platform_order_financials
  ),
  qualifying_orders AS (
    SELECT COALESCE(SUM(GREATEST(ROUND(gp_amount,2),0)),0)::numeric AS gp
    FROM public.orders
    WHERE status='delivered'::public.order_status
      AND payment_status='paid'::public.payment_status
      AND gp_excluded=false
  ),
  rider_wallets AS (
    SELECT COALESCE(SUM(balance),0)::numeric AS balance
    FROM public.rider_wallet_accounts
  ),
  rider_transactions AS (
    SELECT COALESCE(SUM(amount),0)::numeric AS balance
    FROM public.rider_wallet_transactions
  ),
  duplicate_cash_debits AS (
    SELECT COUNT(*)::numeric AS n
    FROM (
      SELECT order_id
      FROM public.rider_wallet_transactions
      WHERE transaction_type='cash_order_gp_debit'
      GROUP BY order_id
      HAVING COUNT(*) > 1
    ) d
  ),
  missing_finance_snapshots AS (
    SELECT COUNT(*)::numeric AS n
    FROM public.orders o
    LEFT JOIN public.platform_order_financials f ON f.order_id=o.id
    WHERE o.status='delivered'::public.order_status
      AND o.payment_status='paid'::public.payment_status
      AND o.gp_excluded=false
      AND f.order_id IS NULL
  ),
  rows_to_check AS (
    SELECT 'platform_wallet_ledger_vs_snapshots'::text AS name,
           s.wallet AS expected, l.wallet AS actual,
           'บริษัท: ยอดบัญชีแยกประเภทเทียบยอดสแนปช็อต'::text AS note
    FROM platform_ledger l CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'tax_reserve_ledger_vs_snapshots', s.tax, l.tax,
           'ภาษี: ยอดบัญชีแยกประเภทเทียบยอดสแนปช็อต'
    FROM platform_ledger l CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'pending_gp_ledger_vs_snapshots', s.pending, l.pending,
           'GP รอจัดสรร: ยอดบัญชีแยกประเภทเทียบยอดสแนปช็อต'
    FROM platform_ledger l CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'qualifying_gp_vs_financial_snapshots', q.gp, s.gp,
           'GP จากออเดอร์ที่เข้าเงื่อนไขเทียบยอดที่บันทึก'
    FROM qualifying_orders q CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'rider_wallet_accounts_vs_transactions', t.balance, w.balance,
           'ยอดกระเป๋าไรเดอร์เทียบผลรวมรายการเคลื่อนไหว'
    FROM rider_wallets w CROSS JOIN rider_transactions t
  )
  SELECT c.name, c.expected, c.actual,
         ROUND(c.actual-c.expected,2),
         CASE WHEN ABS(c.actual-c.expected) <= 0.01 THEN 'ok' ELSE 'mismatch' END,
         c.note
  FROM rows_to_check c
  UNION ALL
  SELECT 'duplicate_cash_gp_debits', 0, d.n, d.n,
         CASE WHEN d.n=0 THEN 'ok' ELSE 'mismatch' END,
         'จำนวนออเดอร์ที่มีรายการหัก GP เงินสดซ้ำ'
  FROM duplicate_cash_debits d
  UNION ALL
  SELECT 'missing_financial_snapshots', 0, m.n, m.n,
         CASE WHEN m.n=0 THEN 'ok' ELSE 'mismatch' END,
         'จำนวนออเดอร์ที่เข้าเงื่อนไขแต่ไม่มีสแนปช็อตการเงิน'
  FROM missing_finance_snapshots m
  ORDER BY 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_generate_merchant_invoices(p_period_start date, p_period_end date)
 RETURNS TABLE(invoice_id bigint, merchant_id bigint, total_orders integer, total_sales numeric, gp_amount numeric, merchant_payout numeric, status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role;
BEGIN
  SELECT public.fn_my_role() INTO v_role;
  IF v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start THEN
    RAISE EXCEPTION 'invalid invoice period' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.merchant_invoices (
    merchant_id, period_start, period_end, total_orders, total_sales,
    gp_amount, merchant_payout, status
  )
  SELECT o.merchant_id, p_period_start, p_period_end, 0, 0, 0, 0, 'unpaid'
  FROM public.orders o
  WHERE o.status = 'delivered'::public.order_status
    AND o.payment_status = 'paid'::public.payment_status
    AND o.gp_excluded = false
    AND o.delivered_at IS NOT NULL
    AND (o.delivered_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN p_period_start AND p_period_end
    AND NOT EXISTS (
      SELECT 1 FROM public.merchant_invoice_orders mio WHERE mio.order_id = o.id
    )
  GROUP BY o.merchant_id
  ON CONFLICT (merchant_id, period_start, period_end) DO NOTHING;

  INSERT INTO public.merchant_invoice_orders (
    invoice_id, order_id, merchant_id, order_subtotal, gp_percent,
    gp_amount, merchant_payout, delivered_at
  )
  SELECT mi.id, o.id, o.merchant_id, GREATEST(o.subtotal,0),
         GREATEST(o.gp_percent,0), GREATEST(o.gp_amount,0),
         GREATEST(o.merchant_payout,0), o.delivered_at
  FROM public.orders o
  JOIN public.merchant_invoices mi
    ON mi.merchant_id = o.merchant_id
   AND mi.period_start = p_period_start
   AND mi.period_end = p_period_end
   AND mi.status <> 'paid'
  WHERE o.status = 'delivered'::public.order_status
    AND o.payment_status = 'paid'::public.payment_status
    AND o.gp_excluded = false
    AND o.delivered_at IS NOT NULL
    AND (o.delivered_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN p_period_start AND p_period_end
    AND NOT EXISTS (
      SELECT 1 FROM public.merchant_invoice_orders mio WHERE mio.order_id = o.id
    )
  ON CONFLICT (order_id) DO NOTHING;

  UPDATE public.merchant_invoices mi
  SET total_orders = totals.total_orders,
      total_sales = totals.total_sales,
      gp_amount = totals.gp_amount,
      merchant_payout = totals.merchant_payout,
      updated_at = now()
  FROM (
    SELECT mio.invoice_id,
           count(*)::integer AS total_orders,
           COALESCE(sum(mio.order_subtotal),0)::numeric(12,2) AS total_sales,
           COALESCE(sum(mio.gp_amount),0)::numeric(12,2) AS gp_amount,
           COALESCE(sum(mio.merchant_payout),0)::numeric(12,2) AS merchant_payout
    FROM public.merchant_invoice_orders mio
    JOIN public.merchant_invoices mi2 ON mi2.id = mio.invoice_id
    WHERE mi2.period_start = p_period_start AND mi2.period_end = p_period_end
    GROUP BY mio.invoice_id
  ) totals
  WHERE mi.id = totals.invoice_id AND mi.status <> 'paid';

  RETURN QUERY
  SELECT mi.id, mi.merchant_id, mi.total_orders, mi.total_sales,
         mi.gp_amount, mi.merchant_payout, mi.status::text
  FROM public.merchant_invoices mi
  WHERE mi.period_start = p_period_start AND mi.period_end = p_period_end
  ORDER BY mi.merchant_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_generate_rider_monthly_bonuses(p_period_start date, p_period_end date)
 RETURNS TABLE(period_id bigint, rider_id bigint, qualifying_order_count integer, bonus_amount numeric, status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start THEN
    RAISE EXCEPTION 'ช่วงวันที่ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_period_start <> date_trunc('month', p_period_start)::date
     OR p_period_end <> (date_trunc('month', p_period_start) + interval '1 month - 1 day')::date THEN
    RAISE EXCEPTION 'กรุณาระบุช่วงเต็มเดือนปฏิทิน' USING ERRCODE = '22023';
  END IF;

  v_start := p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok';
  v_end := (p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok';

  -- Create one draft period per rider. Never modify a period already marked paid.
  INSERT INTO public.rider_bonus_periods(rider_id, period_start, period_end, created_by)
  SELECT rp.user_id, p_period_start, p_period_end, v_me
  FROM public.rider_profiles rp
  JOIN public.users u ON u.id = rp.user_id AND u.role = 'rider'::public.user_role
  ON CONFLICT (rider_id, period_start, period_end) DO NOTHING;

  -- For each rider, rank all paid, delivered orders per local calendar day.
  -- Only orders 21+ of that day with total >= 100 THB qualify for a 0.50 THB bonus.
  WITH ranked AS (
    SELECT o.id AS order_id, o.rider_id, o.delivered_at, o.total_amount,
           row_number() OVER (
             PARTITION BY o.rider_id, (o.delivered_at AT TIME ZONE 'Asia/Bangkok')::date
             ORDER BY o.delivered_at, o.id
           )::integer AS daily_order_number
    FROM public.orders o
    WHERE o.status = 'delivered'::public.order_status
      AND o.payment_status = 'paid'::public.payment_status
      AND o.rider_id IS NOT NULL
      AND o.delivered_at >= v_start AND o.delivered_at < v_end
  ),
  eligible AS (
    SELECT r.* FROM ranked r
    JOIN public.rider_bonus_periods bp
      ON bp.rider_id = r.rider_id
     AND bp.period_start = p_period_start AND bp.period_end = p_period_end
     AND bp.status = 'draft'
    WHERE r.daily_order_number > 20 AND r.total_amount >= 100
      AND NOT EXISTS (
        SELECT 1 FROM public.rider_bonus_orders bo WHERE bo.order_id = r.order_id
      )
  )
  INSERT INTO public.rider_bonus_orders(
    bonus_period_id, rider_id, order_id, delivered_at, order_total, daily_order_number, bonus_amount
  )
  SELECT bp.id, e.rider_id, e.order_id, e.delivered_at, e.total_amount, e.daily_order_number, 0.50
  FROM eligible e
  JOIN public.rider_bonus_periods bp
    ON bp.rider_id = e.rider_id
   AND bp.period_start = p_period_start AND bp.period_end = p_period_end
   AND bp.status = 'draft'
  ON CONFLICT (order_id) DO NOTHING;

  UPDATE public.rider_bonus_periods bp
  SET qualifying_order_count = x.cnt,
      bonus_amount = x.total,
      updated_at = now()
  FROM (
    SELECT bp2.id,
           count(bo.id)::integer AS cnt,
           COALESCE(sum(bo.bonus_amount),0)::numeric(12,2) AS total
    FROM public.rider_bonus_periods bp2
    LEFT JOIN public.rider_bonus_orders bo ON bo.bonus_period_id = bp2.id
    WHERE bp2.period_start = p_period_start AND bp2.period_end = p_period_end
      AND bp2.status = 'draft'
    GROUP BY bp2.id
  ) x
  WHERE bp.id = x.id AND bp.status = 'draft';

  RETURN QUERY
  SELECT bp.id, bp.rider_id, bp.qualifying_order_count, bp.bonus_amount, bp.status
  FROM public.rider_bonus_periods bp
  WHERE bp.period_start = p_period_start AND bp.period_end = p_period_end
  ORDER BY bp.rider_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_list_refund_requests(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS TABLE(refund_id bigint, order_id bigint, order_no character varying, payment_id bigint, customer_id bigint, customer_name character varying, amount numeric, reason text, refund_status text, requested_at timestamp with time zone, resolved_at timestamp with time zone, resolved_by bigint, external_reference text, admin_note text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('refunds.view');
  IF p_status IS NOT NULL AND p_status NOT IN ('requested','refunded','rejected') THEN
    RAISE EXCEPTION 'สถานะคำขอคืนเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'จำนวนรายการต้องอยู่ระหว่าง 1 ถึง 200' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT rr.id,rr.order_id,o.order_no,rr.payment_id,rr.customer_id,u.full_name,
         rr.amount,rr.reason,rr.status,rr.requested_at,rr.resolved_at,
         rr.resolved_by,rr.external_reference,rr.admin_note
  FROM public.refund_requests rr
  JOIN public.orders o ON o.id=rr.order_id
  JOIN public.users u ON u.id=rr.customer_id
  WHERE p_status IS NULL OR rr.status=p_status
  ORDER BY rr.requested_at DESC,rr.id DESC LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_mark_merchant_invoice_paid(p_invoice_id bigint, p_payout_reference text, p_note text DEFAULT NULL::text)
 RETURNS merchant_invoices
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role public.user_role;
  v_invoice public.merchant_invoices%ROWTYPE;
BEGIN
  SELECT public.fn_my_role() INTO v_role;
  IF v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_invoice_id IS NULL OR NULLIF(btrim(p_payout_reference), '') IS NULL THEN
    RAISE EXCEPTION 'invoice id and payout reference are required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_invoice
  FROM public.merchant_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_invoice.status = 'paid' THEN
    RAISE EXCEPTION 'invoice already marked paid' USING ERRCODE = '55000';
  END IF;

  IF v_invoice.total_orders <= 0 THEN
    RAISE EXCEPTION 'cannot pay an empty invoice' USING ERRCODE = '22023';
  END IF;

  UPDATE public.merchant_invoices
  SET status = 'paid',
      paid_at = now(),
      payout_reference = btrim(p_payout_reference),
      payout_note = NULLIF(btrim(p_note), ''),
      updated_at = now()
  WHERE id = p_invoice_id
  RETURNING * INTO v_invoice;

  RETURN v_invoice;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_mark_rider_bonus_paid(p_period_id bigint, p_payout_reference text, p_note text DEFAULT NULL::text)
 RETURNS TABLE(period_id bigint, rider_id bigint, qualifying_order_count integer, bonus_amount numeric, status text, paid_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_period public.rider_bonus_periods%ROWTYPE;
  v_ref text := btrim(COALESCE(p_payout_reference,''));
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_period_id IS NULL OR length(v_ref) < 3 OR length(v_ref) > 200 THEN
    RAISE EXCEPTION 'ต้องระบุรหัสอ้างอิงการจ่ายที่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกินไป' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_period
  FROM public.rider_bonus_periods
  WHERE id = p_period_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรอบโบนัสนี้'; END IF;
  IF v_period.status = 'paid' THEN RAISE EXCEPTION 'รอบโบนัสนี้ถูกทำเครื่องหมายว่าจ่ายแล้ว'; END IF;
  IF v_period.qualifying_order_count = 0 OR v_period.bonus_amount <= 0 THEN
    RAISE EXCEPTION 'รอบโบนัสนี้ไม่มียอดที่ต้องจ่าย';
  END IF;

  UPDATE public.rider_bonus_periods
  SET status = 'paid', paid_at = now(), paid_by = v_me,
      payout_reference = v_ref, payout_note = p_note, updated_at = now()
  WHERE id = p_period_id;

  RETURN QUERY
  SELECT bp.id, bp.rider_id, bp.qualifying_order_count, bp.bonus_amount, bp.status, bp.paid_at
  FROM public.rider_bonus_periods bp WHERE bp.id = p_period_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_orders(p_q text DEFAULT ''::text, p_status text DEFAULT ''::text)
 RETURNS TABLE(id bigint, order_no character varying, status order_status, shop_name character varying, customer_name character varying, rider_name character varying, subtotal numeric, delivery_fee numeric, platform_fee numeric, gp_amount numeric, merchant_payout numeric, rider_payout numeric, total_amount numeric, distance_km numeric, payment_method character varying, payment_status character varying, placed_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('orders.view');
  RETURN QUERY
  SELECT o.id, o.order_no, o.status, m.shop_name, c.full_name, r.full_name,
         o.subtotal, o.delivery_fee, o.platform_fee, o.gp_amount,
         o.merchant_payout, o.rider_payout, o.total_amount, o.distance_km,
         o.payment_method::varchar, o.payment_status::varchar, o.placed_at
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users c ON c.id = o.customer_id
  LEFT JOIN public.users r ON r.id = o.rider_id
  WHERE (COALESCE(p_q,'') = '' OR o.order_no ILIKE '%'||p_q||'%' OR m.shop_name ILIKE '%'||p_q||'%'
         OR c.full_name ILIKE '%'||p_q||'%' OR c.phone ILIKE '%'||p_q||'%')
    AND (COALESCE(p_status,'') = '' OR o.status::text = p_status)
  ORDER BY o.placed_at DESC LIMIT 100;
END;
$function$;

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

