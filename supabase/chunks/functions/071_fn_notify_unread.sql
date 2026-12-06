CREATE OR REPLACE FUNCTION public.fn_notify_unread()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COUNT(*)::INT FROM notifications
  WHERE user_id = fn_uid() AND is_read = false;
$function$
;
