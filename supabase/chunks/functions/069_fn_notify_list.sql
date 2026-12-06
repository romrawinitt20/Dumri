CREATE OR REPLACE FUNCTION public.fn_notify_list(p_limit integer DEFAULT 30)
 RETURNS TABLE(id bigint, type notif_type, title character varying, body text, data jsonb, is_read boolean, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT n.id, n.type, n.title, n.body, n.data, n.is_read, n.created_at
  FROM notifications n
  WHERE n.user_id = fn_uid()
  ORDER BY n.created_at DESC
  LIMIT LEAST(COALESCE(p_limit, 30), 100);
$function$
;
