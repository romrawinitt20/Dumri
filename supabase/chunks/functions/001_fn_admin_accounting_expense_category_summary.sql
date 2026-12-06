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
$function$
;
