CREATE OR REPLACE FUNCTION public.fn_customer_refund_status(p_order_id bigint)
 RETURNS TABLE(refund_id bigint, order_id bigint, amount numeric, reason text, refund_status text, requested_at timestamp with time zone, resolved_at timestamp with time zone, external_reference text, admin_note text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_customer_id bigint := public.fn_my_user_id();
BEGIN
  IF v_customer_id IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = p_order_id AND o.customer_id = v_customer_id
  ) THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;

  RETURN QUERY
  SELECT rr.id, rr.order_id, rr.amount, rr.reason, rr.status,
         rr.requested_at, rr.resolved_at, rr.external_reference,
         NULL::text AS admin_note
  FROM public.refund_requests rr
  WHERE rr.order_id = p_order_id
    AND rr.customer_id = v_customer_id;
END;
$function$
;
