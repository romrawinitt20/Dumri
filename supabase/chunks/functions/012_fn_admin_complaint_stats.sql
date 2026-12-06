CREATE OR REPLACE FUNCTION public.fn_admin_complaint_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v JSONB;
BEGIN
  IF NOT fn_is_admin() THEN RAISE EXCEPTION 'ACCESS_DENIED'; END IF;
  SELECT jsonb_build_object(
    'open',        COUNT(*) FILTER (WHERE status = 'open'),
    'in_progress', COUNT(*) FILTER (WHERE status = 'in_progress'),
    'resolved',    COUNT(*) FILTER (WHERE status = 'resolved'),
    'rejected',    COUNT(*) FILTER (WHERE status = 'rejected'),
    'closed',      COUNT(*) FILTER (WHERE status = 'closed'),
    'urgent',      COUNT(*) FILTER (WHERE priority = 1 AND status IN ('open','in_progress')),
    'today',       COUNT(*) FILTER (WHERE created_at >= date_trunc('day', now())),
    'refund_total',COALESCE(SUM(refund_amount), 0)
  ) INTO v FROM complaints;
  RETURN v;
END; $function$
;
