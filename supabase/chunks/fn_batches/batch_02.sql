SET check_function_bodies = false;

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

