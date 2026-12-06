CREATE OR REPLACE FUNCTION public.fn_admin_pending_payments(p_limit integer DEFAULT 100)
 RETURNS TABLE(payment_id bigint, order_id bigint, order_no character varying, customer_name character varying, payment_method text, amount numeric, slip_object_path text, submitted_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('payments.verify');
  IF p_limit IS NULL OR p_limit<1 OR p_limit>200 THEN RAISE EXCEPTION 'limit must be between 1 and 200' USING ERRCODE='22023'; END IF;
  RETURN QUERY
  SELECT p.id,o.id,o.order_no,u.full_name,p.method::text || ' / ' || p.payment_part,p.amount,p.slip_url,p.created_at
  FROM public.payments p JOIN public.orders o ON o.id=p.order_id JOIN public.users u ON u.id=o.customer_id
  WHERE p.status='pending'
    AND ((p.payment_part='full' AND o.payment_status='unpaid'::public.payment_status)
      OR (p.payment_part='deposit' AND o.payment_plan='deposit' AND o.payment_status='unpaid'::public.payment_status
          AND NOT EXISTS(SELECT 1 FROM public.payments d WHERE d.order_id=o.id AND d.payment_part='deposit' AND d.status='paid'))
      OR (p.payment_part='balance' AND o.payment_plan='deposit' AND o.payment_status='unpaid'::public.payment_status
          AND EXISTS(SELECT 1 FROM public.payments d WHERE d.order_id=o.id AND d.payment_part='deposit' AND d.status='paid')))
    AND o.status IN ('pending_payment'::public.order_status,'placed'::public.order_status)
    AND o.payment_method <> 'cash'::public.payment_method
  ORDER BY p.created_at ASC,p.id ASC LIMIT p_limit;
END;
$function$
;
