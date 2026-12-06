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
$function$
;
