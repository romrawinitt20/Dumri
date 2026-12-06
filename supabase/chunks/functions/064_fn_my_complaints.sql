CREATE OR REPLACE FUNCTION public.fn_my_complaints(p_limit integer DEFAULT 30)
 RETURNS TABLE(id bigint, ticket_code character varying, subject character varying, category complaint_category, status complaint_status, order_id bigint, refund_amount numeric, created_at timestamp with time zone, msg_count integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT c.id, c.ticket_code, c.subject, c.category, c.status,
         c.order_id, c.refund_amount, c.created_at,
         (SELECT COUNT(*)::INT FROM complaint_messages m
           WHERE m.complaint_id = c.id AND m.is_internal = false)
  FROM complaints c
  WHERE c.reporter_id = fn_uid()
  ORDER BY c.created_at DESC
  LIMIT LEAST(COALESCE(p_limit, 30), 100);
$function$
;
