CREATE OR REPLACE FUNCTION public.fn_admin_set_user_status(p_user_id bigint, p_status user_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT fn_is_admin() THEN
    RAISE EXCEPTION 'ACCESS_DENIED: สำหรับแอดมินเท่านั้น';
  END IF;
  UPDATE users SET status = p_status, updated_at = now() WHERE id = p_user_id;
END;
$function$
;
