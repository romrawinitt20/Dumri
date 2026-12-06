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
$function$
;
