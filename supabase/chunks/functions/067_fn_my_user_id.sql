CREATE OR REPLACE FUNCTION public.fn_my_user_id()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT id FROM users WHERE auth_uid = auth.uid() LIMIT 1;
$function$
;
