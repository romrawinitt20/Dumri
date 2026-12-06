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
$function$
;
