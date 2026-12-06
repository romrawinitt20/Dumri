CREATE OR REPLACE FUNCTION public.fn_touch_login()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.users
  SET last_login_at = now()
  WHERE auth_uid = auth.uid()
    AND auth.uid() IS NOT NULL;
$function$
;
