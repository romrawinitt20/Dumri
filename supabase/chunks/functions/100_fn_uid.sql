CREATE OR REPLACE FUNCTION public.fn_uid()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT id FROM public.users WHERE auth_uid = auth.uid() LIMIT 1;
$function$
;
