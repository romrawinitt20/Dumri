CREATE OR REPLACE FUNCTION public.fn_owner_admin_access_audit(p_limit integer DEFAULT 100)
 RETURNS TABLE(audit_id bigint, actor_id bigint, actor_name character varying, target_user_id bigint, target_name character varying, action text, old_permissions jsonb, new_permissions jsonb, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'limit must be between 1 and 500' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT a.id,a.actor_id,actor.full_name,a.target_user_id,target.full_name,
         a.action,a.old_permissions,a.new_permissions,a.created_at
  FROM public.admin_access_audit a
  JOIN public.users actor ON actor.id=a.actor_id
  JOIN public.users target ON target.id=a.target_user_id
  ORDER BY a.created_at DESC,a.id DESC
  LIMIT p_limit;
END;
$function$
;
