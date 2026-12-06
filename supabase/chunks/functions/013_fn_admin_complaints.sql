CREATE OR REPLACE FUNCTION public.fn_admin_complaints(p_status complaint_status DEFAULT NULL::complaint_status)
 RETURNS TABLE(id bigint, ticket_code character varying, subject character varying, category complaint_category, status complaint_status, priority smallint, reporter_name character varying, order_id bigint, created_at timestamp with time zone, msg_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT fn_is_admin() THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
  RETURN QUERY
    SELECT c.id, c.ticket_code, c.subject, c.category, c.status, c.priority,
           u.full_name, c.order_id, c.created_at,
           (SELECT COUNT(*)::INT FROM complaint_messages m WHERE m.complaint_id = c.id)
    FROM complaints c
    JOIN users u ON u.id = c.reporter_id
    WHERE (p_status IS NULL OR c.status = p_status)
    ORDER BY c.priority ASC, c.created_at DESC;
END; $function$
;
