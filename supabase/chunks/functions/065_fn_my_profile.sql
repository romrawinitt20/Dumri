CREATE OR REPLACE FUNCTION public.fn_my_profile()
 RETURNS TABLE(id bigint, full_name character varying, role user_role, status user_status, auth_uid uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select u.id, u.full_name, u.role, u.status, u.auth_uid
  from public.users as u
  where u.auth_uid = auth.uid()
    and auth.uid() is not null
  limit 1
$function$
;
