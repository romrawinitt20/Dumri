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
$function$
;
