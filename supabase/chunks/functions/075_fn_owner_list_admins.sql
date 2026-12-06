CREATE OR REPLACE FUNCTION public.fn_owner_list_admins()
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, email character varying, admin_level character varying, permissions jsonb, is_active boolean, account_status user_status, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN QUERY
  SELECT u.id,u.full_name,u.phone,u.email,ap.admin_level,ap.permissions,ap.is_active,u.status,u.created_at
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id=ap.user_id
  ORDER BY CASE WHEN ap.admin_level='owner' THEN 0 ELSE 1 END, u.id;
END;
$function$
;
