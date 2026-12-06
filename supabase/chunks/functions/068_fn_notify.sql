CREATE OR REPLACE FUNCTION public.fn_notify(p_user_id bigint, p_type notif_type, p_title character varying, p_body text DEFAULT NULL::text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO notifications (user_id, type, title, body, data)
  VALUES (p_user_id, p_type, p_title, p_body, COALESCE(p_data,'{}'::jsonb))
  RETURNING id;
$function$
;
