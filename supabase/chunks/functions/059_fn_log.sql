CREATE OR REPLACE FUNCTION public.fn_log(p_action text, p_type text, p_id bigint, p_detail text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, details)
  VALUES (fn_my_user_id(), p_action, p_type, p_id, p_detail);
$function$
;
