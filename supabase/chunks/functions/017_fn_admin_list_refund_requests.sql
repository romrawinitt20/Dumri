CREATE OR REPLACE FUNCTION public.fn_admin_list_refund_requests(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS TABLE(refund_id bigint, order_id bigint, order_no character varying, payment_id bigint, customer_id bigint, customer_name character varying, amount numeric, reason text, refund_status text, requested_at timestamp with time zone, resolved_at timestamp with time zone, resolved_by bigint, external_reference text, admin_note text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('refunds.view');
  IF p_status IS NOT NULL AND p_status NOT IN ('requested','refunded','rejected') THEN
    RAISE EXCEPTION 'สถานะคำขอคืนเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'จำนวนรายการต้องอยู่ระหว่าง 1 ถึง 200' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT rr.id,rr.order_id,o.order_no,rr.payment_id,rr.customer_id,u.full_name,
         rr.amount,rr.reason,rr.status,rr.requested_at,rr.resolved_at,
         rr.resolved_by,rr.external_reference,rr.admin_note
  FROM public.refund_requests rr
  JOIN public.orders o ON o.id=rr.order_id
  JOIN public.users u ON u.id=rr.customer_id
  WHERE p_status IS NULL OR rr.status=p_status
  ORDER BY rr.requested_at DESC,rr.id DESC LIMIT p_limit;
END;
$function$
;
