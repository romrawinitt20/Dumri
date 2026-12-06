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
$function$
;
