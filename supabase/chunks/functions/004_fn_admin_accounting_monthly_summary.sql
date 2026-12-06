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
$function$
;
