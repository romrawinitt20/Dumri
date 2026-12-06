CREATE OR REPLACE FUNCTION public.fn_customer_payment_due(p_order_id bigint)
 RETURNS TABLE(payment_part text, amount numeric, total_amount numeric, payment_plan text, payment_pending boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_o public.orders%ROWTYPE;
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id AND customer_id=v_me;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.payment_status='paid'::public.payment_status THEN
    RETURN QUERY SELECT 'paid'::text,0::numeric,v_o.total_amount,v_o.payment_plan,false;
    RETURN;
  END IF;
  IF v_o.payment_plan='deposit' THEN
    IF EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=v_o.id AND p.payment_part='deposit' AND p.status='paid') THEN
      v_part := 'balance';
      v_amount := round(v_o.total_amount - round(v_o.total_amount/2,2),2);
    ELSE
      v_part := 'deposit';
      v_amount := round(v_o.total_amount/2,2);
    END IF;
  ELSE
    v_part := 'full';
    v_amount := round(v_o.total_amount,2);
  END IF;
  RETURN QUERY SELECT v_part,v_amount,v_o.total_amount,v_o.payment_plan,
    EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=v_o.id AND p.payment_part=v_part AND p.status='pending');
END;
$function$
;
