CREATE OR REPLACE FUNCTION public.fn_owner_review_company_expense(p_expense_id bigint, p_approve boolean, p_review_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner bigint := public.fn_assert_owner();
  v_note text := btrim(COALESCE(p_review_note,''));
  v_expense public.company_expenses%ROWTYPE;
BEGIN
  IF p_expense_id IS NULL OR p_approve IS NULL OR length(v_note)>1000 THEN
    RAISE EXCEPTION 'ข้อมูลตรวจสอบรายจ่ายไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_expense FROM public.company_expenses WHERE id=p_expense_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการรายจ่าย' USING ERRCODE = 'P0002'; END IF;
  IF v_expense.status <> 'submitted' THEN RAISE EXCEPTION 'รายการนี้ได้รับการตรวจสอบแล้ว'; END IF;
  IF NOT p_approve AND length(v_note)<3 THEN RAISE EXCEPTION 'กรุณาระบุเหตุผลเมื่อไม่อนุมัติ'; END IF;
  UPDATE public.company_expenses
  SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
      reviewed_by=v_owner,reviewed_at=now(),review_note=NULLIF(v_note,'')
  WHERE id=p_expense_id;
  PERFORM public.fn_log(CASE WHEN p_approve THEN 'COMPANY_EXPENSE_APPROVED' ELSE 'COMPANY_EXPENSE_REJECTED' END,
    'company_expense',p_expense_id,COALESCE(NULLIF(v_note,''),'owner reviewed'));
END;
$function$
;
