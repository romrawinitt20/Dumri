CREATE OR REPLACE FUNCTION public.fn_phone_exists(p_phone character varying)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM users WHERE phone = p_phone);
$function$
;
