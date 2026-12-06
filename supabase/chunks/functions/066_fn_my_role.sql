CREATE OR REPLACE FUNCTION public.fn_my_role()
 RETURNS user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT role FROM users WHERE auth_uid = auth.uid() LIMIT 1;
$function$
;
